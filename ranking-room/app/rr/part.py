"""Participant site: the only thing reachable through the public link. Every request carries the person's own
invitation code and can only read or change that person's data."""
import os, re, time, threading, collections, secrets
from fastapi import FastAPI, HTTPException, Request, Body
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from . import db, comp, bracket as B, config, mega, library
from .config import log

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
P_STATIC = os.path.join(config.STATIC, "p")
app.mount("/p", StaticFiles(directory=P_STATIC), name="p")
app.mount("/shared", StaticFiles(directory=os.path.join(config.STATIC, "shared")), name="shared")
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")

# ---------------------------------------------------------------- rate limiting
_hits = collections.defaultdict(collections.deque)
_bad = collections.defaultdict(collections.deque)
_lock = threading.Lock()


def client_ip(req: Request):
    return req.headers.get("cf-connecting-ip") or (req.client.host if req.client else "?")


def limit(key, n, per):
    now = time.time()
    with _lock:
        d = _hits[key]
        while d and d[0] < now - per:
            d.popleft()
        if len(d) >= n:
            raise HTTPException(429, "Too many requests. Wait a moment and try again.")
        d.append(now)


def participant(req: Request, token: str):
    ip = client_ip(req)
    with _lock:
        bad = _bad[ip]
        while bad and bad[0] < time.time() - 600:
            bad.popleft()
        if len(bad) >= 25:
            raise HTTPException(429, "Too many wrong links from this connection. Try again in 10 minutes.")
    limit("t:" + token, 240, 60)
    limit("ip:" + ip, 600, 60)
    p = db.q1("SELECT * FROM participants WHERE token=?", (token,)) if TOKEN_RE.match(token or "") else None
    if not p:
        with _lock:
            _bad[ip].append(time.time())
        db.event("bad_link", None, ip=ip)
        raise HTTPException(404, "This invitation link is not valid. Ask the organizer for your link.")
    if p["status"] == "revoked":
        raise HTTPException(410, "This invitation was turned off by the organizer.")
    if p["expires_at"] and p["expires_at"] < time.time():
        raise HTTPException(410, "This invitation has expired. Ask the organizer for a new one.")
    if not p["last_seen_at"] or time.time() - p["last_seen_at"] > 60:
        db.x("UPDATE participants SET last_seen_at=? WHERE id=?", (time.time(), p["id"]))
    return p


def no_store(data):
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@app.middleware("http")
async def security_headers(request, call_next):
    r = await call_next(request)
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    r.headers["X-Frame-Options"] = "DENY"
    r.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        r.headers["Cache-Control"] = "no-store"          # never let a phone remember an old answer (e.g. "link closed")
    return r


# ---------------------------------------------------------------- pages
@app.get("/", response_class=HTMLResponse)
def root():
    return HTMLResponse("<!doctype html><meta name=viewport content='width=device-width'><title>BCD Official Ranking Room</title>"
                        "<body style='background:#0b0b10;color:#ddd;font-family:system-ui;display:grid;place-items:center;height:90vh;text-align:center'>"
                        "<div><h2>BCD Official Ranking Room</h2><p>Open your personal invitation link to take part.</p></div>")


@app.get("/i/{token}")
def page(token: str):
    return FileResponse(os.path.join(P_STATIC, "index.html"), headers={"Cache-Control": "no-store"})


@app.get("/api/ping")
def ping():
    return {"app": "rr-participant", "version": config.VERSION}


def visible_competitions(p):
    if p["is_preview"]:
        return db.q("SELECT * FROM competitions WHERE season_id=? ORDER BY sort, id", (p["season_id"],))
    return db.q("SELECT * FROM competitions WHERE season_id=? AND status IN ('published','closed') ORDER BY sort, published_at, id",
                (p["season_id"],))


def comp_for(p, cid):
    c = comp.get(cid)
    if not c or c["season_id"] != p["season_id"] or not c["bracket"]:
        raise HTTPException(404, "Competition not found")
    if c["status"] == "draft" and not p["is_preview"]:
        raise HTTPException(404, "Competition not found")
    return c


@app.get("/api/i/{token}/me")
def me(token: str, request: Request):
    p = participant(request, token)
    s = db.q1("SELECT * FROM seasons WHERE id=?", (p["season_id"],))
    comps = []
    for c in visible_competitions(p):
        c["bracket"] = db.j(c["bracket"])
        if not c["bracket"]:
            continue
        run = comp.run_for(p["id"], c["id"], create=False)
        sm = comp.run_summary(c, run)
        if run and run["status"] == "submitted":
            state = "submitted"
        elif run and sm["done"] > 0:
            state = "in_progress"
        else:
            state = "not_started"
        n_entries = len(B.entries_in(c["bracket"]))
        comps.append(dict(id=c["id"], name=c["name"], description=c["description"] or "", status=c["status"], state=state,
                          done=sm["done"], total=sm["total"], entries=n_entries, closes_at=c["closes_at"],
                          thumb=_comp_thumb(c)))
    done = sum(1 for c in comps if c["state"] == "submitted")
    return no_store(dict(registered=bool(p["registered_at"]), name=p["name"] or p["label"] or "", telegram=p["telegram"] or "",
                         age_gate=bool(s and s["age_gate"]), season=s["name"] if s else "", preview=bool(p["is_preview"]),
                         competitions=comps, completed=done, total=len(comps)))


def _comp_thumb(c):
    ids = B.entries_in(c["bracket"])[:1]
    for e in ids:
        a = db.q1("SELECT id, avatar FROM entries WHERE id=?", (e,))
        if a and a["avatar"]:
            return library.avatar_url(a)
        m = db.q1("""SELECT m.id FROM entries e LEFT JOIN entry_media em ON em.entry_id=e.id LEFT JOIN media m ON m.id=COALESCE(e.thumb_media_id, em.media_id)
                     WHERE e.id=? AND m.thumb IS NOT NULL LIMIT 1""", (e,))
        if m:
            return f"/t/{m['id']}.jpg"
    return None


def _clean_registration(body, season_id):
    """(name, telegram) from the welcome form, or a plain-language error."""
    if body.get("website"):                     # hidden field: only bots fill it
        raise HTTPException(400, "Could not register")
    name = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:60]
    tg = str(body.get("telegram") or "").strip()[:40]
    if body.get("no_telegram") or tg.upper() in ("N/A", "NA", "NONE", "-"):
        tg = "N/A"
    elif tg:
        tg = "@" + tg.lstrip("@").strip()
        if not re.match(r"^@[A-Za-z0-9_]{3,32}$", tg):
            raise HTTPException(400, "That Telegram username doesn't look right. Use letters, numbers and _ only, or tick 'I don't have Telegram'.")
    if len(name) < 2:
        raise HTTPException(400, "Please enter your name.")
    if not tg:
        raise HTTPException(400, "Enter your Telegram username, or tick 'I don't have Telegram'.")
    s = db.q1("SELECT age_gate FROM seasons WHERE id=?", (season_id,)) or {}
    if s.get("age_gate") and not body.get("age_ok"):
        raise HTTPException(400, "Please confirm you are 18 or older.")
    return name, tg


@app.post("/api/i/{token}/register")
def register(token: str, request: Request, body: dict = Body(...)):
    p = participant(request, token)
    limit("reg:" + client_ip(request), 20, 600)
    if body.get("website"):
        db.event("bot_honeypot", p["id"])
    name, tg = _clean_registration(body, p["season_id"])
    db.x("UPDATE participants SET name=?, telegram=?, status='active', registered_at=COALESCE(registered_at,?), age_ok_at=? WHERE id=?",
         (name, tg, time.time(), time.time() if body.get("age_ok") else None, p["id"]))
    db.event("registered", p["id"])
    return me(token, request)


# ---------------------------------------------------------------- the group link: one link for everyone
def group_code():
    c = db.setting("group_code")
    if not c:
        c = secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")
        db.set_setting("group_code", c)
    return c


def _group_ok(request, code):
    ip = client_ip(request)
    with _lock:
        bad = _bad[ip]
        while bad and bad[0] < time.time() - 600:
            bad.popleft()
        if len(bad) >= 25:
            raise HTTPException(429, "Too many wrong links from this connection. Try again in 10 minutes.")
    if not code or code != group_code():
        with _lock:
            _bad[ip].append(time.time())
        raise HTTPException(404, "This link has expired. Ask the organizer for today's link.")
    if db.setting("group_open", "1") != "1":
        raise HTTPException(410, "The organizer has closed this link to new people. If you already joined, open the link on the phone you used before.")


@app.get("/join/{code}")
def join_page(code: str):
    return FileResponse(os.path.join(P_STATIC, "index.html"), headers={"Cache-Control": "no-store"})


@app.get("/api/join/{code}")
def join_info(code: str, request: Request):
    _group_ok(request, code)
    s = db.active_season()
    return no_store(dict(ok=True, age_gate=bool(s.get("age_gate")),
                         live=db.q1("SELECT COUNT(*) n FROM competitions WHERE season_id=? AND status='published'", (s["id"],))["n"]))


@app.post("/api/join/{code}")
def join(code: str, request: Request, body: dict = Body(...)):
    """Someone opened the group link and typed their name: they get their own private place (saved on their phone)."""
    _group_ok(request, code)
    ip = client_ip(request)
    limit("join:" + ip, 30, 600)
    limit("join:all", 400, 600)
    s = db.active_season()
    if db.q1("SELECT COUNT(*) n FROM participants WHERE season_id=?", (s["id"],))["n"] >= 5000:
        raise HTTPException(429, "This room is full. Ask the organizer.")
    if body.get("website"):
        db.event("bot_honeypot", None, ip=ip)
    name, tg = _clean_registration(body, s["id"])
    tok = secrets.token_urlsafe(16)
    now = time.time()
    pid = db.x("""INSERT INTO participants(season_id,label,name,telegram,token,status,created_at,registered_at,age_ok_at)
                  VALUES(?,?,?,?,?,'active',?,?,?)""", (s["id"], "group link", name, tg, tok, now, now, now if body.get("age_ok") else None))
    db.event("joined_group", pid)
    return no_store(dict(token=tok))


def _entry_public(c, eid, cache):
    if eid in cache:
        return cache[eid]
    e = db.q1("SELECT id,name,description,thumb_media_id,kind,avatar FROM entries WHERE id=?", (eid,)) or dict(id=eid, name="?", description="", avatar=None)
    stats = []
    if c["show_stats"] and c["stat_keys"]:
        vals = {r["key"]: r["value"] for r in db.q("SELECT key,value FROM entry_stats WHERE entry_id=? AND competition_id=0", (eid,))}
        vals.update({r["key"]: r["value"] for r in db.q("SELECT key,value FROM entry_stats WHERE entry_id=? AND competition_id=?", (eid, c["id"]))})
        for k in c["stat_keys"]:
            if k.get("shown", True) and vals.get(k["key"]) not in (None, ""):
                stats.append(dict(label=k.get("label") or k["key"], value=vals[k["key"]]))
    n = db.q1("SELECT value FROM entry_stats WHERE entry_id=? AND competition_id=? AND key='__notes'", (eid, c["id"]))
    notes = [l.strip() for l in (n["value"] if n else "").splitlines() if l.strip()][:4]
    thumb = None
    tm = db.q1("""SELECT m.id FROM media m WHERE m.thumb IS NOT NULL AND m.id IN
                  (SELECT COALESCE(?, 0) UNION SELECT media_id FROM entry_media WHERE entry_id=?) LIMIT 1""", (e.get("thumb_media_id"), eid))
    if tm:
        thumb = f"/t/{tm['id']}.jpg"
    avatar = library.avatar_url(e) if e.get("avatar") else None
    cache[eid] = dict(id=eid, name=e["name"], description=e.get("description") or "", stats=stats, notes=notes,
                      thumb=avatar or thumb, avatar=avatar)
    return cache[eid]


def state(p, c, run, focus=None):
    b = c["bracket"]
    picks = comp.active_picks(run["id"]) if run else {}
    st = B.resolve(b, picks)
    idx = B.match_index(b)
    order = [m["id"] for _, _, m in B.matches(b)]
    open_ids = [m for m in order if st[m]["state"] == "open"]
    cur = focus if focus in st and st[focus]["state"] in ("open", "decided") else (open_ids[0] if open_ids else None)
    upcoming = [m for m in open_ids if m != cur][:3]
    cache = {}

    def mview(mid):
        r, rd, m = idx[mid]
        s = st[mid]
        ents = []
        for e in s["entrants"]:
            ent = dict(_entry_public(c, e, cache))
            ent["media"] = comp.media_public(comp.choose_media(c, mid, e, p["id"]))
            ents.append(ent)
        return dict(id=mid, label=m.get("label"), round=rd["name"], round_idx=r, size=len(m["slots"]), advance=rd["advance"], rule=rd["rule"],
                    entrants=ents, picked=s["ranking"] if s["state"] == "decided" else [])
    done, total = B.progress(b, picks)
    rounds = []
    for r, rd in enumerate(b["rounds"]):
        ms = []
        for m in rd["matches"]:
            s = st[m["id"]]
            if s["state"] == "auto" and len(s["entrants"]) <= rd["advance"]:
                continue
            ms.append(dict(id=m["id"], state=s["state"], entrants=s["entrants"], ranking=s["ranking"]))
        rounds.append(dict(name=rd["name"], matches=ms))
    names = {}
    for rd in rounds:
        for m in rd["matches"]:
            for e in m["entrants"]:
                names[e] = _entry_public(c, e, cache)["name"]
    champ = B.champion(b, picks)
    last = db.q1("SELECT match_id FROM picks WHERE run_id=? AND superseded_at IS NULL ORDER BY seq DESC LIMIT 1", (run["id"],)) if run else None
    return dict(competition=dict(id=c["id"], name=c["name"], description=c["description"] or "", status=c["status"],
                                 require_watch_s=c["require_watch_s"] or 0, allow_edit_after_submit=bool(c["allow_edit_after_submit"])),
                run=dict(status=run["status"] if run else "not_started", submitted_at=run["submitted_at"] if run else None),
                done=done, total=max(total, 1), current=mview(cur) if cur else None,
                upcoming=[mview(m) for m in upcoming], rounds=rounds, names=names,
                champion=_entry_public(c, champ, cache) if champ else None, can_undo=bool(last),
                locked=bool(run and run["status"] == "submitted" and not c["allow_edit_after_submit"]) or c["status"] == "closed")


@app.get("/api/i/{token}/c/{cid}")
def get_state(token: str, cid: int, request: Request, focus: str = None):
    p = participant(request, token)
    c = comp_for(p, cid)
    run = comp.run_for(p["id"], cid, create=c["status"] != "closed")
    return no_store(state(p, c, run, focus))


def _writable(p, c, run):
    if c["status"] == "closed":
        raise HTTPException(409, "This competition is closed. Your picks are saved.")
    if run["status"] == "submitted" and not c["allow_edit_after_submit"]:
        raise HTTPException(409, "You already submitted this competition.")


@app.post("/api/i/{token}/c/{cid}/pick")
def pick(token: str, cid: int, request: Request, body: dict = Body(...)):
    p = participant(request, token)
    limit("pick:" + token, 90, 60)
    c = comp_for(p, cid)
    run = comp.run_for(p["id"], cid)
    _writable(p, c, run)
    ranking = [int(x) for x in body.get("ranking") or []]
    first = not comp.active_picks(run["id"])
    try:
        cleared = comp.record_pick(c, run, str(body.get("match_id")), ranking, body.get("client_id"), body.get("decided_ms"))
    except ValueError as e:
        raise HTTPException(409, str(e))
    if first and not p["is_preview"]:
        db.event("started", p["id"], competition=cid)
    if body.get("decided_ms") is not None and int(body.get("decided_ms") or 0) < 400:
        db.event("fast_pick", p["id"], competition=cid, match=body.get("match_id"), ms=body.get("decided_ms"))
    out = state(p, c, comp.run_for(p["id"], cid))
    out["cleared"] = cleared
    return no_store(out)


@app.post("/api/i/{token}/c/{cid}/preview_change")
def preview_change(token: str, cid: int, request: Request, body: dict = Body(...)):
    p = participant(request, token)
    c = comp_for(p, cid)
    run = comp.run_for(p["id"], cid)
    picks = comp.active_picks(run["id"])
    try:
        cleared = B.preview_change(c["bracket"], picks, str(body.get("match_id")), [int(x) for x in body.get("ranking") or []])
    except ValueError as e:
        raise HTTPException(409, str(e))
    return dict(cleared=len(cleared))


@app.post("/api/i/{token}/c/{cid}/undo")
def undo(token: str, cid: int, request: Request):
    p = participant(request, token)
    c = comp_for(p, cid)
    run = comp.run_for(p["id"], cid)
    _writable(p, c, run)
    mid = comp.undo(c, run)
    return no_store(state(p, c, comp.run_for(p["id"], cid), mid))


@app.post("/api/i/{token}/c/{cid}/submit")
def submit(token: str, cid: int, request: Request):
    p = participant(request, token)
    c = comp_for(p, cid)
    run = comp.run_for(p["id"], cid)
    _writable(p, c, run)
    err = comp.submit(c, run)
    if err:
        raise HTTPException(409, err)
    db.event("submitted", p["id"], competition=cid)
    return no_store(state(p, c, comp.run_for(p["id"], cid)))


# ---------------------------------------------------------------- media

@app.get("/a/{eid}.jpg")
def avatar_file(eid: int):
    e = db.q1("SELECT avatar FROM entries WHERE id=?", (eid,))
    p = os.path.join(config.THUMBS, e["avatar"]) if e and e["avatar"] else None
    if not p or not os.path.isfile(p):
        raise HTTPException(404)
    return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=604800"})


@app.get("/t/{mid}.jpg")
def thumb(mid: int):
    m = db.q1("SELECT thumb FROM media WHERE id=?", (mid,))
    if not m or not m["thumb"] or not os.path.isfile(os.path.join(config.THUMBS, m["thumb"])):
        raise HTTPException(404)
    return FileResponse(os.path.join(config.THUMBS, m["thumb"]), media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=86400"})


_fallback_locks = collections.defaultdict(threading.Lock)


@app.get("/v/{mid}")
def video(mid: int, request: Request, t: str = ""):
    """Local files, and the PC fallback for Mega clips that a browser could not fetch itself."""
    participant(request, t)
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        raise HTTPException(404)
    path = m["local_path"]
    ext = os.path.splitext(m["name"] or "")[1].lower()
    mt = {"image": "image/jpeg"}.get(m["kind"]) or ("video/webm" if ext == ".webm" else "video/mp4")
    if not path and m["mega_handle"]:
        cached = os.path.join(config.CACHE, "mega", f"{m['mega_handle']}.bin")
        if os.path.isfile(cached) and os.path.getsize(cached) > 0:
            path = cached
        else:
            return _mega_stream(m, request, mt)
    if m["kind"] == "image":
        mt = {".png": "image/png", ".webp": "image/webp", ".gif": "image/gif"}.get(ext, "image/jpeg")
    db.count("local_served")
    return FileResponse(path, media_type=mt, headers={"Cache-Control": "private, max-age=86400"})


def _mega_stream(m, request, mt):
    """Stream a Mega clip through this PC: only the bytes the phone asks for, decrypted on the fly, nothing saved."""
    try:
        total = m["size_bytes"] or mega.size_of(m["mega_handle"], m["mega_folder"])
    except Exception as e:
        log.warning("mega stream failed for %s: %s", m["id"], e)
        raise HTTPException(502, "This clip could not be loaded from Mega right now.")
    if not total:
        raise HTTPException(502, "This clip could not be loaded from Mega right now.")
    rng = request.headers.get("range") or ""
    mm = re.match(r"bytes=(\d*)-(\d*)", rng.strip())
    start, end, status = 0, total - 1, 200
    if mm and (mm.group(1) or mm.group(2)):
        if mm.group(1):
            start = int(mm.group(1))
            end = min(int(mm.group(2)), total - 1) if mm.group(2) else total - 1
        else:                                   # bytes=-N: the last N bytes
            start = max(0, total - int(mm.group(2)))
        status = 206
        if start >= total or start > end:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{total}"})
    gen = mega.stream_range(m["mega_handle"], m["mega_key"], m["mega_folder"], start, end)
    try:
        first = next(gen)                       # fail now (clean error) rather than mid-response
    except StopIteration:
        first = b""
    except Exception as e:
        log.warning("mega stream failed for %s: %s", m["id"], e)
        raise HTTPException(502, "This clip could not be loaded from Mega right now.")

    def body():
        yield first
        yield from gen
    db.count("mega_streamed")
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(end - start + 1), "Cache-Control": "private, max-age=3600"}
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{total}"
    return StreamingResponse(body(), status_code=status, media_type=mt, headers=headers)


def _device(ua):
    ua = ua or ""
    dev = "iPhone" if "iPhone" in ua else "iPad" if "iPad" in ua else "Android" if "Android" in ua else \
          "Windows PC" if "Windows" in ua else "Mac" if "Macintosh" in ua else "other"
    br = "Samsung Internet" if "SamsungBrowser" in ua else "Edge" if "Edg/" in ua else "Firefox" if ("Firefox" in ua or "FxiOS" in ua) else \
         "Chrome" if ("Chrome" in ua or "CriOS" in ua) else "Safari" if "Safari" in ua else "browser"
    return f"{dev} · {br}"


@app.post("/api/i/{token}/clip_problem")
def clip_problem(token: str, request: Request, body: dict = Body(...)):
    """A clip failed or was very slow on this phone: tell the organizer which clip and on what kind of phone."""
    p = participant(request, token)
    limit("clip:" + token, 30, 600)
    what = str(body.get("what") or "")[:20]
    if what not in ("decode", "load", "slow"):
        return {"ok": False}
    try:
        mid = int(body.get("media_id"))
    except (TypeError, ValueError):
        return {"ok": False}
    if not p["is_preview"]:
        db.event("clip_problem", p["id"], media=mid, what=what, code=str(body.get("code") or "")[:40],
                 device=_device(request.headers.get("user-agent")))
    return {"ok": True}


@app.post("/api/i/{token}/telemetry")
def telemetry(token: str, request: Request, body: dict = Body(...)):
    """Counts only (no personal data): how clips were loaded, so the organizer can see if Mega works for people."""
    participant(request, token)
    for k in ("mega_ok", "mega_fail", "fallback_ok", "fallback_fail"):
        n = int(body.get(k) or 0)
        if 0 < n < 1000:
            db.count(k, n)
    return {"ok": True}
