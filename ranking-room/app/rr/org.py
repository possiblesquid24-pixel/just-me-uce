"""Organizer dashboard API. Listens on 127.0.0.1 only and is never on the public link."""
import hashlib, os, re, secrets, time, csv, io, json
from fastapi import FastAPI, HTTPException, Request, Body, UploadFile, File, Form
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, RedirectResponse
from fastapi.staticfiles import StaticFiles
from . import db, comp, bracket as B, library, mega, tunnel, config, textbracket as TB, ai, report
from .config import log

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
O_STATIC = os.path.join(config.STATIC, "org")
app.mount("/static", StaticFiles(directory=config.STATIC), name="static")
PART_PORT = {"port": None}


@app.middleware("http")
async def local_only(request: Request, call_next):
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        return PlainTextResponse("The organizer dashboard only opens on the organizer's own PC.", status_code=403)
    if request.headers.get("cf-connecting-ip") or request.headers.get("cf-ray"):
        return PlainTextResponse("Not available through the public link.", status_code=403)
    r = await call_next(request)
    if request.url.path.startswith("/api/"):
        r.headers["Cache-Control"] = "no-store"
    return r


@app.exception_handler(mega.MegaError)
async def mega_error(request, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.exception_handler(ValueError)
async def value_error(request, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.get("/")
def index():
    return FileResponse(os.path.join(O_STATIC, "index.html"), headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- status
@app.get("/api/status")
def status():
    s = db.active_season()
    counts = dict(entries=db.q1("SELECT COUNT(*) n FROM entries WHERE active=1")["n"],
                  media=db.q1("SELECT COUNT(*) n FROM media WHERE status='ok'")["n"],
                  competitions=db.q1("SELECT COUNT(*) n FROM competitions WHERE season_id=?", (s["id"],))["n"],
                  participants=db.q1("SELECT COUNT(*) n FROM participants WHERE season_id=? AND is_preview=0", (s["id"],))["n"],
                  registered=db.q1("SELECT COUNT(*) n FROM participants WHERE season_id=? AND is_preview=0 AND registered_at IS NOT NULL", (s["id"],))["n"],
                  submitted=db.q1("""SELECT COUNT(*) n FROM runs r JOIN participants p ON p.id=r.participant_id
                                     WHERE p.season_id=? AND p.is_preview=0 AND r.status='submitted'""", (s["id"],))["n"],
                  active_now=db.q1("SELECT COUNT(*) n FROM participants WHERE season_id=? AND is_preview=0 AND last_seen_at>?",
                                   (s["id"], time.time() - 300))["n"])
    today = time.strftime("%Y-%m-%d")
    ctr = {r["key"]: r["value"] for r in db.q("SELECT key, SUM(value) value FROM stats_counters GROUP BY key")}
    return dict(version=config.VERSION, season=s, tunnel=dict(tunnel.STATE), public_base=tunnel.public_base(), group=group_view(),
                part_port=PART_PORT["port"], counts=counts, media_stats=ctr,
                last_backup=(db.backups() or [None])[0])


@app.post("/api/tunnel/ack")
def tunnel_ack():
    """The organizer has re-sent the links after the address changed: stop warning."""
    tunnel.STATE.update(previous_url=None)
    return dict(tunnel.STATE)


@app.post("/api/tunnel/restart")
def tunnel_restart():
    tunnel.restart()
    return dict(tunnel.STATE)


# ---------------------------------------------------------------- seasons
@app.get("/api/seasons")
def seasons():
    return db.q("SELECT * FROM seasons ORDER BY id DESC")


@app.post("/api/seasons")
def new_season(body: dict = Body(...)):
    name = (body.get("name") or "").strip() or time.strftime("%Y")
    db.backup("season")
    db.x("UPDATE seasons SET status='archived', archived_at=? WHERE status='active'", (time.time(),))
    db.x("UPDATE competitions SET status='closed' WHERE status='published'")
    sid = db.x("INSERT INTO seasons(name,status,created_at,age_gate) VALUES(?,?,?,?)", (name, "active", time.time(), int(bool(body.get("age_gate")))))
    return db.q1("SELECT * FROM seasons WHERE id=?", (sid,))


@app.put("/api/seasons/{sid}")
def edit_season(sid: int, body: dict = Body(...)):
    if "name" in body:
        db.x("UPDATE seasons SET name=? WHERE id=?", (body["name"].strip()[:40], sid))
    if "age_gate" in body:
        db.x("UPDATE seasons SET age_gate=? WHERE id=?", (int(bool(body["age_gate"])), sid))
    return db.q1("SELECT * FROM seasons WHERE id=?", (sid,))


# ---------------------------------------------------------------- library
@app.get("/api/sources")
def sources():
    out = db.q("SELECT * FROM sources ORDER BY id")
    for s in out:
        s["sync_report"] = db.j(s["sync_report"])
    return out


@app.post("/api/sources")
def add_source(body: dict = Body(...)):
    sid, rep = library.add_source(body.get("url", ""), body.get("label", ""))
    return dict(id=sid, report=rep)


@app.post("/api/sources/{sid}/sync")
def sync(sid: int):
    return library.sync_source(sid)


@app.post("/api/sources/sync_all")
def sync_all():
    out = dict(files=0, new_media=0, sources=0)
    for src in db.q("SELECT id FROM sources WHERE kind='mega'"):
        r = library.sync_source(src["id"])
        out["files"] += r.get("files", 0)
        out["new_media"] += r.get("new_media", 0)
        out["sources"] += 1
    return out


@app.delete("/api/sources/{sid}")
def del_source(sid: int):
    used = db.q1("""SELECT COUNT(*) n FROM entry_media em JOIN media m ON m.id=em.media_id WHERE m.source_id=?""", (sid,))["n"]
    db.x("UPDATE media SET status='missing' WHERE source_id=?", (sid,))
    db.x("DELETE FROM sources WHERE id=?", (sid,))
    return dict(ok=True, clips_affected=used)


def entry_view(e, with_media=True):
    e = dict(e)
    e["metadata"] = db.j(e.get("metadata"), {})
    if with_media:
        e["media"] = [library.media_view(m) for m in db.q(
            "SELECT m.* FROM entry_media em JOIN media m ON m.id=em.media_id WHERE em.entry_id=? AND m.status!='deleted' ORDER BY em.sort, m.name", (e["id"],))]
    e["stats"] = {r["key"]: r["value"] for r in db.q("SELECT key,value FROM entry_stats WHERE entry_id=? AND competition_id=0", (e["id"],))}
    if e.get("parent_entry_id"):
        p = db.q1("SELECT name FROM entries WHERE id=?", (e["parent_entry_id"],))
        e["parent_name"] = p["name"] if p else None
    e["used_in"] = db.q1("SELECT COUNT(*) n FROM competition_entries WHERE entry_id=?", (e["id"],))["n"]
    e["avatar_url"] = library.avatar_url(e)
    return e


@app.post("/api/entries/{eid}/avatar")
async def set_avatar(eid: int, request: Request):
    if not db.q1("SELECT id FROM entries WHERE id=?", (eid,)):
        raise HTTPException(404, "Competitor not found")
    data = await request.body()
    if not data or len(data) > 8_000_000:
        raise HTTPException(400, "That picture couldn't be read")
    try:
        library.save_avatar(eid, data)
    except Exception:
        raise HTTPException(400, "That picture couldn't be read. Try a JPG or PNG.")
    return entry_view(db.q1("SELECT * FROM entries WHERE id=?", (eid,)), with_media=False)


@app.delete("/api/entries/{eid}/avatar")
def del_avatar(eid: int):
    e = db.q1("SELECT avatar FROM entries WHERE id=?", (eid,))
    if e:
        db.x("UPDATE entries SET avatar=NULL WHERE id=?", (eid,))
        library.remove_avatar_file(e["avatar"])
    return dict(ok=True)


@app.get("/api/entries")
def list_entries(q: str = "", inactive: int = 0):
    sql = "SELECT * FROM entries WHERE 1=1"
    args = []
    sql += " AND active=1" if not inactive else " AND active>=0"
    if q:
        sql += " AND (name LIKE ? OR description LIKE ?)"
        args += [f"%{q}%", f"%{q}%"]
    return [entry_view(e) for e in db.q(sql + " ORDER BY kind, name COLLATE NOCASE", args)]


@app.post("/api/entries")
def create_entry(body: dict = Body(...)):
    name = (body.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "Give the entry a name.")
    now = time.time()
    eid = db.x("INSERT INTO entries(kind,parent_entry_id,name,description,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
               (body.get("kind") or "subject", body.get("parent_entry_id"), name, body.get("description") or "", now, now))
    for mid in body.get("media_ids") or []:
        db.x("INSERT OR IGNORE INTO entry_media(entry_id,media_id) VALUES(?,?)", (eid, mid))
    return entry_view(db.q1("SELECT * FROM entries WHERE id=?", (eid,)))


@app.put("/api/entries/{eid}")
def edit_entry(eid: int, body: dict = Body(...)):
    if (body.get("name") or "").strip():
        old = db.q1("SELECT name FROM entries WHERE id=?", (eid,))
        new = body["name"].strip()[:80]
        body["name"] = new
        if old and old["name"] != new:
            # keep brackets written as text in step with the new name
            pat = re.compile(r"(?<![\w])" + re.escape(old["name"]) + r"(?![\w])", re.I)
            for c in db.q("""SELECT c.id, c.bracket_text FROM competitions c JOIN competition_entries ce ON ce.competition_id=c.id
                             WHERE ce.entry_id=? AND c.bracket_text IS NOT NULL""", (eid,)):
                db.x("UPDATE competitions SET bracket_text=? WHERE id=?", (pat.sub(lambda _m: new, c["bracket_text"]), c["id"]))
    for k in ("name", "description", "kind", "parent_entry_id", "thumb_media_id", "active"):
        if k in body:
            db.x(f"UPDATE entries SET {k}=?, updated_at=? WHERE id=?", (body[k], time.time(), eid))
    if "metadata" in body:
        db.x("UPDATE entries SET metadata=? WHERE id=?", (db.dumps(body["metadata"]), eid))
    if "stats" in body:
        for k, v in (body["stats"] or {}).items():
            k = str(k).strip()[:40]
            if not k:
                continue
            if v in (None, ""):
                db.x("DELETE FROM entry_stats WHERE entry_id=? AND competition_id=0 AND key=?", (eid, k))
            else:
                db.x("INSERT OR REPLACE INTO entry_stats(entry_id,competition_id,key,value) VALUES(?,0,?,?)", (eid, k, str(v)[:80]))
    return entry_view(db.q1("SELECT * FROM entries WHERE id=?", (eid,)))


@app.post("/api/entries/{eid}/media")
def attach(eid: int, body: dict = Body(...)):
    comp.link_media(eid, body.get("media_ids") or [], int(body.get("cid") or 0) or None)
    return entry_view(db.q1("SELECT * FROM entries WHERE id=?", (eid,)))


@app.delete("/api/entries/{eid}/media/{mid}")
def detach(eid: int, mid: int):
    db.x("DELETE FROM entry_media WHERE entry_id=? AND media_id=?", (eid, mid))
    return entry_view(db.q1("SELECT * FROM entries WHERE id=?", (eid,)))


@app.post("/api/media/{mid}/as_entry")
def media_as_entry(mid: int, body: dict = Body(default={})):
    """Turn one clip into its own entry (an individual play), linked to the person it belongs to."""
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    parent = db.q1("SELECT entry_id FROM entry_media em JOIN entries e ON e.id=em.entry_id WHERE em.media_id=? AND e.kind='subject' LIMIT 1", (mid,))
    name = (body.get("name") or m["description"] or os.path.splitext(m["name"])[0]).strip()
    return create_entry({"name": name, "kind": "play", "parent_entry_id": parent["entry_id"] if parent else None, "media_ids": [mid]})


@app.get("/api/media")
def list_media(unassigned: int = 0):
    sql = "SELECT * FROM media WHERE status='ok'"
    if unassigned:
        sql += " AND id NOT IN (SELECT em.media_id FROM entry_media em JOIN entries e ON e.id=em.entry_id WHERE e.active>=0)"
    links = {}
    for r in db.q("SELECT em.media_id, em.entry_id FROM entry_media em JOIN entries e ON e.id=em.entry_id WHERE e.active>=0"):
        links.setdefault(r["media_id"], []).append(r["entry_id"])
    out = []
    for m in db.q(sql + " ORDER BY name COLLATE NOCASE"):
        v = library.media_view(m)
        v["entries"] = links.get(m["id"], [])
        out.append(v)
    return out


@app.get("/api/media/{mid:int}")
def one_media(mid: int):
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        raise HTTPException(404)
    return library.media_view(m)


@app.get("/api/media/needs_thumbs")
def needs_thumbs():
    return [library.media_view(m) for m in db.q("SELECT * FROM media WHERE status='ok' AND kind='video' AND thumb IS NULL AND (playable IS NULL OR playable=1) LIMIT 200")]


@app.post("/api/media/{mid}/thumb")
async def upload_thumb(mid: int, request: Request, w: int = 0, h: int = 0, duration: float = 0):
    data = await request.body()
    if not data:
        raise HTTPException(400)
    library.save_thumb(mid, data, dict(w=w or None, h=h or None, duration=duration or None))
    return dict(ok=True)


@app.post("/api/media/{mid}/unplayable")
def unplayable(mid: int, body: dict = Body(default={})):
    db.x("UPDATE media SET playable=0, updated_at=? WHERE id=?", (time.time(), mid))
    return dict(ok=True)


@app.post("/api/upload")
async def upload(files: list[UploadFile] = File(...), entry_id: int = Form(0)):
    out, errors = [], []
    for f in files:
        try:
            data = await f.read()
            if len(data) > 60 * 1024 * 1024:
                raise ValueError(f"{f.filename}: larger than 60 MB")
            out.append(library.add_local_file(f.filename, data, entry_id or None))
        except Exception as e:
            errors.append(str(e))
    return dict(media_ids=out, errors=errors)


@app.post("/api/upload_one")
async def upload_one(request: Request, name: str, entry_id: int = 0, cid: int = 0):
    """One file, streamed straight to disk (no size limit, no memory spike). The browser shows the progress."""
    tmp = os.path.join(config.UPLOADS, f".part-{secrets.token_hex(6)}")
    h = hashlib.sha1()
    size = 0
    try:
        with open(tmp, "wb") as f:
            async for chunk in request.stream():
                f.write(chunk)
                h.update(chunk)
                size += len(chunk)
        if not size:
            raise HTTPException(400, f"{name}: the file is empty")
        mid = library.add_local_path(name, tmp, h.hexdigest()[:16], size, entry_id or None, cid or None)
        return dict(media_id=mid, size=size)
    except ValueError as e:
        raise HTTPException(400, str(e))
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


@app.get("/api/media/{mid}/usage")
def media_usage(mid: int):
    return library.media_usage(mid)


@app.delete("/api/media/{mid}")
def delete_media(mid: int):
    library.delete_media(mid)
    return dict(ok=True)


@app.delete("/api/entries/{eid}")
def delete_entry(eid: int):
    live = db.q("""SELECT c.name FROM competition_entries ce JOIN competitions c ON c.id=ce.competition_id
                   WHERE ce.entry_id=? AND c.status!='draft'""", (eid,))
    if live:
        raise HTTPException(409, "This entry is in a published competition (" + ", ".join(r["name"] for r in live) +
                            "). Delete that competition first, or use “Hide from library”.")
    drafts = [r["competition_id"] for r in db.q("SELECT competition_id FROM competition_entries WHERE entry_id=?", (eid,))]
    e = db.q1("SELECT * FROM entries WHERE id=?", (eid,))
    db.x("DELETE FROM competition_entries WHERE entry_id=?", (eid,))
    db.x("DELETE FROM entry_stats WHERE entry_id=?", (eid,))
    db.x("UPDATE entries SET parent_entry_id=NULL WHERE parent_entry_id=?", (eid,))
    if e and e["source_folder"]:
        # a Mega folder: keep a hidden marker so “Refresh from Mega” doesn't bring it back
        db.x("DELETE FROM entry_media WHERE entry_id=?", (eid,))
        db.x("UPDATE entries SET active=-1, updated_at=? WHERE id=?", (time.time(), eid))
    else:
        db.x("DELETE FROM entry_media WHERE entry_id=?", (eid,))
        db.x("DELETE FROM entries WHERE id=?", (eid,))
        library.remove_avatar_file(e["avatar"] if e else None)
    for cid in drafts:
        comp.rebuild_bracket(cid)
    return dict(ok=True, drafts_updated=len(drafts))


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
    p = os.path.join(config.THUMBS, m["thumb"]) if m and m["thumb"] else None
    if not p or not os.path.isfile(p):
        raise HTTPException(404)
    return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


@app.get("/v/{mid}")
def video(mid: int, request: Request):
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        raise HTTPException(404)
    ext = os.path.splitext(m["name"] or "")[1].lower()
    mt = "video/webm" if ext == ".webm" else "video/mp4"
    if m["kind"] == "image":
        mt = "image/jpeg"
    path = m["local_path"]
    if not path and m["mega_key"]:
        cached = os.path.join(config.CACHE, "mega", f"{m['mega_handle']}.bin")
        if os.path.isfile(cached) and os.path.getsize(cached) > 0:
            path = cached
        else:
            from .part import _mega_stream
            return _mega_stream(m, request, mt)
    if not path:
        raise HTTPException(404)
    return FileResponse(path, media_type=mt)


# ---------------------------------------------------------------- competitions
def comp_view(cid):
    c = comp.get(cid)
    if not c:
        raise HTTPException(404)
    ents = []
    for e in comp.entries(cid):
        ev = entry_view(e)
        ev["fixed_media_id"] = e["fixed_media_id"]
        ev["allowed_media"] = db.j(e["allowed_media"])
        ev["comp_stats"] = {r["key"]: r["value"] for r in db.q("SELECT key,value FROM entry_stats WHERE entry_id=? AND competition_id=?", (e["id"], cid))}
        ev["notes"] = ev["comp_stats"].pop("__notes", "")
        ents.append(ev)
    c["entries"] = ents
    c["problems"] = comp.problems(cid)
    c["match_media"] = db.q("SELECT match_id, entry_id, media_id FROM match_media WHERE competition_id=?", (cid,))
    c["runs"] = db.q1("""SELECT COUNT(*) n, SUM(r.status='submitted') submitted FROM runs r JOIN participants p ON p.id=r.participant_id
                         WHERE r.competition_id=? AND p.is_preview=0 AND EXISTS(SELECT 1 FROM picks WHERE run_id=r.id)""", (cid,))
    return c


def _editable(cid):
    c = comp.get(cid)
    if not c:
        raise HTTPException(404)
    if c["status"] != "draft":
        raise HTTPException(409, "This competition is published. Unpublish it (only possible before anyone votes) or duplicate it to change it.")
    return c


@app.get("/api/competitions")
def competitions(season_id: int = 0):
    sid = season_id or db.active_season()["id"]
    out = []
    for c in db.q("SELECT * FROM competitions WHERE season_id=? ORDER BY sort, id DESC", (sid,)):
        c["bracket"] = db.j(c["bracket"])
        n = len(B.entries_in(c["bracket"])) if c["bracket"] else db.q1("SELECT COUNT(*) n FROM competition_entries WHERE competition_id=?", (c["id"],))["n"]
        runs = db.q1("""SELECT COUNT(*) started, SUM(r.status='submitted') submitted FROM runs r JOIN participants p ON p.id=r.participant_id
                        WHERE r.competition_id=? AND p.is_preview=0 AND EXISTS(SELECT 1 FROM picks WHERE run_id=r.id)""", (c["id"],))
        out.append(dict(id=c["id"], name=c["name"], description=c["description"], status=c["status"], entries=n,
                        started=runs["started"] or 0, submitted=runs["submitted"] or 0, updated_at=c["updated_at"],
                        published_at=c["published_at"], problems=len(comp.problems(c["id"])) if c["status"] == "draft" else 0))
    return out


@app.post("/api/competitions")
def create_competition(body: dict = Body(...)):
    now = time.time()
    cid = db.x("INSERT INTO competitions(season_id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
               (db.active_season()["id"], (body.get("name") or "New competition").strip()[:80], body.get("description") or "", "draft", now, now))
    return comp_view(cid)


@app.get("/api/competitions/{cid}")
def get_competition(cid: int):
    return comp_view(cid)


@app.put("/api/competitions/{cid}")
def edit_competition(cid: int, body: dict = Body(...)):
    c = comp.get(cid)
    always = ("name", "description", "closes_at", "sort")
    for k in ("name", "description", "media_mode", "random_scope", "show_stats", "require_watch_s", "allow_edit_after_submit", "closes_at", "sort"):
        if k in body:
            if c["status"] != "draft" and k not in always and k != "show_stats":
                continue
            db.x(f"UPDATE competitions SET {k}=?, updated_at=? WHERE id=?", (body[k], time.time(), cid))
    if "stat_keys" in body:
        db.x("UPDATE competitions SET stat_keys=?, updated_at=? WHERE id=?", (db.dumps(body["stat_keys"]), time.time(), cid))
    return comp_view(cid)


@app.put("/api/competitions/{cid}/entries")
def set_comp_entries(cid: int, body: dict = Body(...)):
    _editable(cid)
    ids = [int(i) for i in body.get("entry_ids") or []]
    comp.set_entries(cid, ids)
    if body.get("rebuild", True):
        comp.rebuild_bracket(cid)
    return comp_view(cid)


@app.put("/api/competitions/{cid}/entry/{eid}")
def comp_entry(cid: int, eid: int, body: dict = Body(...)):
    _editable(cid)
    if "fixed_media_id" in body:
        db.x("UPDATE competition_entries SET fixed_media_id=? WHERE competition_id=? AND entry_id=?", (body["fixed_media_id"] or None, cid, eid))
    if "allowed_media" in body:
        db.x("UPDATE competition_entries SET allowed_media=? WHERE competition_id=? AND entry_id=?",
             (db.dumps(body["allowed_media"]) if body["allowed_media"] else None, cid, eid))
    if "stats" in body:
        for k, v in (body["stats"] or {}).items():
            if v in (None, ""):
                db.x("DELETE FROM entry_stats WHERE entry_id=? AND competition_id=? AND key=?", (eid, cid, k))
            else:
                db.x("INSERT OR REPLACE INTO entry_stats(entry_id,competition_id,key,value) VALUES(?,?,?,?)", (eid, cid, k, str(v)[:80]))
    return comp_view(cid)


@app.post("/api/competitions/{cid}/bracket/build")
def build_bracket(cid: int, body: dict = Body(default={})):
    _editable(cid)
    order = body.get("order")
    if order == "shuffle":
        import random
        ids = [e["id"] for e in comp.entries(cid)]
        random.shuffle(ids)
        comp.set_entries(cid, ids)
    elif isinstance(order, list):
        comp.set_entries(cid, [int(i) for i in order])
    fm = body.get("formats")
    db.x("UPDATE competitions SET bracket_text=NULL WHERE id=?", (cid,))
    comp.rebuild_bracket(cid, style=body.get("style"), formats=[tuple(x) for x in fm] if fm else None)
    return comp_view(cid)


@app.put("/api/competitions/{cid}/bracket")
def put_bracket(cid: int, body: dict = Body(...)):
    _editable(cid)
    comp.save_bracket(cid, body["bracket"])
    db.x("UPDATE competitions SET bracket_text=NULL WHERE id=?", (cid,))
    return comp_view(cid)


# ---------------------------------------------------------------- bracket from text (and optional local AI)
@app.get("/api/bracket_text/template")
def bracket_template():
    return dict(template=TB.TEMPLATE, example=TB.EXAMPLE_PLAYIN)


def _find_entry(name):
    return db.q1("SELECT id FROM entries WHERE active=1 AND name=? COLLATE NOCASE ORDER BY kind='subject' DESC, id LIMIT 1", (name.strip(),))


def _names_from_list(text):
    out, seen = [], set()
    for line in (text or "").splitlines():
        for part in re.split(r"[,;\t]", line):
            n = re.sub(r"^\s*(?:\d+[.)]|[-*•#]+)\s*", "", part).strip()
            if n and n.upper() not in seen and not re.match(r"^(title|name)\s*:", n, re.I):
                seen.add(n.upper())
                out.append(n)
    return out


def _set_notes(cid, eid, lines):
    text = "\n".join(l.strip() for l in lines if l and l.strip())[:600]
    if text:
        db.x("INSERT OR REPLACE INTO entry_stats(entry_id,competition_id,key,value) VALUES(?,?,'__notes',?)", (eid, cid, text))
    else:
        db.x("DELETE FROM entry_stats WHERE entry_id=? AND competition_id=? AND key='__notes'", (eid, cid))


@app.get("/api/competitions/{cid}/bracket/text")
def get_bracket_text(cid: int):
    c = comp.get(cid)
    if not c:
        raise HTTPException(404)
    if c.get("bracket_text"):
        return dict(text=c["bracket_text"], made="text")
    if c["bracket"]:
        names = {e["id"]: e["name"] for e in db.q("SELECT id,name FROM entries")}
        return dict(text=TB.to_text(c["bracket"], lambda i: names.get(i, f"#{i}")), made="auto")
    return dict(text="", made=None)


@app.post("/api/competitions/{cid}/bracket/text")
def bracket_from_text(cid: int, body: dict = Body(...)):
    """{text, style?, check?}. A bracket written out (with "vs") is built exactly as written. A plain list of names
    is built automatically in the chosen style. check=true only reports what would happen."""
    text = body.get("text") or ""
    check = bool(body.get("check"))
    if not check:
        _editable(cid)
    if TB.looks_like_bracket(text):
        try:
            parsed = TB.parse(text)
        except TB.BracketTextError as e:
            if check:
                return dict(ok=False, problems=e.problems)
            raise HTTPException(422, "Fix the bracket first: " + " · ".join(e.problems[:4]))
        names, kind = parsed["names"], "text"
    else:
        names, kind, parsed = _names_from_list(text), "list", None
        if len(names) < 2:
            msg = "Write at least 2 names (one per line), or a bracket like  M1: Name vs Name"
            if check:
                return dict(ok=False, problems=[msg])
            raise HTTPException(422, msg)
    existing = {n: _find_entry(n) for n in names}
    summary = dict(ok=True, kind=kind, names=names, new=[n for n in names if not existing[n]],
                   existing=[n for n in names if existing[n]], title=parsed["title"] if parsed else None,
                   rounds=[dict(name=r["name"], matches=len(r["matches"]), size=r["size"]) for r in parsed["rounds"]] if parsed else None)
    if check:
        return summary
    now = time.time()
    ids = {}
    for n in names:
        ids[TB._key(n)] = existing[n]["id"] if existing[n] else db.x(
            "INSERT INTO entries(kind,name,description,active,created_at,updated_at) VALUES('subject',?,'',1,?,?)", (n.strip()[:80], now, now))
    comp.set_entries(cid, [ids[TB._key(n)] for n in names])
    if parsed:
        b = TB.to_bracket(parsed, lambda n: ids[TB._key(n)])
        db.x("UPDATE competitions SET bracket=?, bracket_style='custom', bracket_text=?, updated_at=? WHERE id=?", (db.dumps(b), text, now, cid))
        if parsed["title"]:
            db.x("UPDATE competitions SET name=? WHERE id=?", (parsed["title"][:80], cid))
        for who, lines in parsed["stats"].items():
            _set_notes(cid, ids[TB._key(who)], lines)
    else:
        db.x("UPDATE competitions SET bracket_text=NULL WHERE id=?", (cid,))
        comp.rebuild_bracket(cid, style=body.get("style") if body.get("style") in ("h2h", "triple", "triple_first", "rank2") else "h2h")
    db.event("bracket_from_text", None, competition=cid, how=kind, n=len(names))
    out = comp_view(cid)
    out["summary"] = summary
    return out


@app.get("/api/ai/status")
def ai_status(start: int = 0):
    return ai.status(force=bool(start), start=bool(start))


@app.post("/api/ai/bracket")
def ai_bracket(body: dict = Body(...)):
    desc = (body.get("text") or "").strip()
    if len(desc) < 5:
        raise HTTPException(400, "Describe the bracket first.")
    try:
        return ai.to_bracket_text(desc)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        log.warning("AI bracket failed: %s", e)
        raise HTTPException(503, "The AI didn't answer in time. Try a shorter description, or type the bracket in the format shown.")


@app.put("/api/competitions/{cid}/entry/{eid}/notes")
def comp_entry_notes(cid: int, eid: int, body: dict = Body(...)):
    """Free-text lines shown under the competitor's name in this competition, e.g. "15x Thiccest champ"."""
    if not db.q1("SELECT 1 FROM competition_entries WHERE competition_id=? AND entry_id=?", (cid, eid)):
        raise HTTPException(404, "Not in this competition")
    _set_notes(cid, eid, (body.get("notes") or "").splitlines())
    return dict(ok=True)


@app.put("/api/competitions/{cid}/match_media")
def set_match_media(cid: int, body: dict = Body(...)):
    _editable(cid)
    if body.get("media_id"):
        db.x("INSERT OR REPLACE INTO match_media(competition_id,match_id,entry_id,media_id) VALUES(?,?,?,?)",
             (cid, body["match_id"], body["entry_id"], body["media_id"]))
    else:
        db.x("DELETE FROM match_media WHERE competition_id=? AND match_id=? AND entry_id=?", (cid, body["match_id"], body["entry_id"]))
    return comp_view(cid)


@app.post("/api/competitions/{cid}/publish")
def publish(cid: int):
    probs = comp.publish(cid)
    if probs:
        raise HTTPException(400, "Can't publish yet: " + " ".join(probs))
    return comp_view(cid)


@app.post("/api/competitions/{cid}/unpublish")
def unpublish(cid: int):
    v = comp_view(cid)
    if v["runs"]["n"]:
        raise HTTPException(409, f"{v['runs']['n']} people have already voted, so it can't go back to draft. Close it, or duplicate it.")
    db.x("UPDATE competitions SET status='draft', updated_at=? WHERE id=?", (time.time(), cid))
    return comp_view(cid)


@app.post("/api/competitions/{cid}/close")
def close(cid: int):
    db.x("UPDATE competitions SET status='closed', updated_at=? WHERE id=?", (time.time(), cid))
    db.backup("close")
    return comp_view(cid)


@app.post("/api/competitions/{cid}/reopen")
def reopen(cid: int):
    db.x("UPDATE competitions SET status='published', updated_at=? WHERE id=? AND status='closed'", (time.time(), cid))
    return comp_view(cid)


@app.post("/api/competitions/{cid}/duplicate")
def duplicate(cid: int):
    c = comp.get(cid)
    now = time.time()
    nid = db.x("""INSERT INTO competitions(season_id,name,description,status,media_mode,random_scope,show_stats,stat_keys,bracket,
                  bracket_style,require_watch_s,allow_edit_after_submit,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
               (db.active_season()["id"], c["name"] + " (copy)", c["description"], "draft", c["media_mode"], c["random_scope"],
                c["show_stats"], db.dumps(c["stat_keys"]), db.dumps(c["bracket"]) if c["bracket"] else None, c["bracket_style"],
                c["require_watch_s"], c["allow_edit_after_submit"], now, now))
    db.x("UPDATE competitions SET bracket_text=? WHERE id=?", (c.get("bracket_text"), nid))
    for r in db.q("SELECT * FROM competition_entries WHERE competition_id=?", (cid,)):
        db.x("INSERT INTO competition_entries(competition_id,entry_id,seed_no,fixed_media_id,allowed_media) VALUES(?,?,?,?,?)",
             (nid, r["entry_id"], r["seed_no"], r["fixed_media_id"], r["allowed_media"]))
    for r in db.q("SELECT * FROM match_media WHERE competition_id=?", (cid,)):
        db.x("INSERT INTO match_media VALUES(?,?,?,?)", (nid, r["match_id"], r["entry_id"], r["media_id"]))
    for r in db.q("SELECT * FROM entry_stats WHERE competition_id=?", (cid,)):
        db.x("INSERT INTO entry_stats VALUES(?,?,?,?)", (r["entry_id"], nid, r["key"], r["value"]))
    return comp_view(nid)


@app.delete("/api/competitions/{cid}")
def delete_competition(cid: int):
    c = comp.get(cid)
    if not c:
        raise HTTPException(404)
    if c["status"] != "draft":
        db.backup("before-delete")
    db.x("DELETE FROM picks WHERE run_id IN (SELECT id FROM runs WHERE competition_id=?)", (cid,))
    db.x("DELETE FROM runs WHERE competition_id=?", (cid,))
    for t in ("competition_entries", "match_media", "media_choice"):
        db.x(f"DELETE FROM {t} WHERE competition_id=?", (cid,))
    db.x("DELETE FROM entry_stats WHERE competition_id=?", (cid,))
    db.x("DELETE FROM competitions WHERE id=?", (cid,))
    return dict(ok=True)


@app.post("/api/competitions/{cid}/preview")
def preview(cid: int):
    """A private test participant: plays the real thing (drafts included); never counted in results."""
    s = db.active_season()
    p = db.q1("SELECT * FROM participants WHERE season_id=? AND is_preview=1", (s["id"],))
    if not p:
        tok = secrets.token_urlsafe(16)
        db.x("""INSERT INTO participants(season_id,label,name,telegram,token,status,is_preview,created_at,registered_at)
                VALUES(?,?,?,?,?,?,?,?,?)""", (s["id"], "Preview", "Organizer (preview)", "N/A", tok, "active", 1, time.time(), time.time()))
        p = db.q1("SELECT * FROM participants WHERE season_id=? AND is_preview=1", (s["id"],))
    run = db.q1("SELECT id FROM runs WHERE participant_id=? AND competition_id=?", (p["id"], cid))
    if run:
        db.x("DELETE FROM picks WHERE run_id=?", (run["id"],))
        db.x("DELETE FROM runs WHERE id=?", (run["id"],))
    db.x("DELETE FROM media_choice WHERE competition_id=? AND scope_key LIKE ?", (cid, f"p:{p['id']}:%"))
    return dict(url=f"http://127.0.0.1:{PART_PORT['port']}/i/{p['token']}#c={cid}")


# ---------------------------------------------------------------- participants & invitations
# ---------------------------------------------------------------- the group link (one link for everyone)
def group_view():
    from .part import group_code
    base = tunnel.public_base()
    url = f"{base}/join/{group_code()}" if base else None
    tpl = db.setting("group_template") or ("🏆 The BCD Official Ranking Room is open!\n"
                                          "Vote here: {link}\n"
                                          "Type your name, then pick your favourites. This link works today only, so vote soon!")
    return dict(url=url, open=db.setting("group_open", "1") == "1", message=tpl.replace("{link}", url or "(public link not ready yet)"),
                joined=db.q1("SELECT COUNT(*) n FROM participants WHERE label='group link' AND season_id=?", (db.active_season()["id"],))["n"])


@app.get("/api/group")
def get_group():
    return group_view()


@app.post("/api/group")
def set_group(body: dict = Body(...)):
    if "open" in body:
        db.set_setting("group_open", "1" if body["open"] else "0")
    if body.get("rotate"):
        db.set_setting("group_code", "")
    if "template" in body:
        db.set_setting("group_template", (body["template"] or "")[:600])
    return group_view()


def invite_url(p):
    base = tunnel.public_base()
    return f"{base}/i/{p['token']}" if base else None


def invite_text(p, url):
    tpl = db.setting("invite_template") or ("Hi {name}! 🏆 You're invited to the BCD Official Ranking Room.\n"
                                           "Open your personal link (it's only for you, please don't share it):\n{link}")
    return tpl.replace("{name}", p["name"] or p["label"] or "there").replace("{link}", url or "(public link not ready yet)")


def participant_view(p, comps):
    out = dict(id=p["id"], label=p["label"], name=p["name"], telegram=p["telegram"], status=p["status"],
               registered=bool(p["registered_at"]), last_seen_at=p["last_seen_at"], expires_at=p["expires_at"],
               created_at=p["created_at"], token_hint=p["token"][:4] + "…")
    url = invite_url(p)
    out["link"] = url
    out["message"] = invite_text(p, url)
    prog = []
    done_all = 0
    for c in comps:
        run = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (p["id"], c["id"]))
        sm = comp.run_summary(c, run) if c["bracket"] else dict(done=0, total=1, status="not_started")
        st = "submitted" if run and run["status"] == "submitted" else ("in_progress" if sm["done"] else "not_started")
        done_all += st == "submitted"
        prog.append(dict(competition_id=c["id"], state=st, done=sm["done"], total=sm["total"]))
    out["progress"] = prog
    out["completed"] = done_all
    return out


def season_comps(published_only=True):
    s = db.active_season()
    rows = db.q("SELECT * FROM competitions WHERE season_id=?" + (" AND status IN ('published','closed')" if published_only else "") +
                " ORDER BY sort, id", (s["id"],))
    for c in rows:
        c["bracket"] = db.j(c["bracket"])
    return rows


@app.get("/api/participants")
def participants():
    s = db.active_season()
    comps = season_comps()
    ps = db.q("SELECT * FROM participants WHERE season_id=? AND is_preview=0 ORDER BY id", (s["id"],))
    return dict(competitions=[dict(id=c["id"], name=c["name"]) for c in comps], participants=[participant_view(p, comps) for p in ps],
                public_base=tunnel.public_base(), tunnel=tunnel.STATE["state"])


@app.post("/api/participants")
def add_participants(body: dict = Body(...)):
    """Paste names (one per line, optionally 'Name, @telegram'), or ask for N blank links."""
    s = db.active_season()
    made = []
    lines = [l.strip() for l in (body.get("lines") or "").splitlines() if l.strip()]
    for _ in range(min(int(body.get("count") or 0), 500)):
        lines.append("")
    for l in lines[:1000]:
        name, tg = l, None
        m = re.match(r"^(.*?)[,;\t ]+@?([A-Za-z0-9_]{3,32})$", l) if ("," in l or "@" in l or "\t" in l) else None
        if m:
            name, tg = m.group(1).strip(), "@" + m.group(2)
        tok = secrets.token_urlsafe(16)
        pid = db.x("INSERT INTO participants(season_id,label,name,telegram,token,status,created_at) VALUES(?,?,?,?,?,?,?)",
                   (s["id"], name or None, None, tg, tok, "invited", time.time()))
        made.append(pid)
    return dict(created=len(made))


@app.put("/api/participants/{pid}")
def edit_participant(pid: int, body: dict = Body(...)):
    for k in ("label", "name", "telegram", "expires_at"):
        if k in body:
            db.x(f"UPDATE participants SET {k}=? WHERE id=?", (body[k] or None, pid))
    return dict(ok=True)


@app.post("/api/participants/{pid}/revoke")
def revoke(pid: int):
    db.x("UPDATE participants SET status='revoked' WHERE id=?", (pid,))
    return dict(ok=True)


@app.post("/api/participants/{pid}/restore")
def restore(pid: int):
    db.x("UPDATE participants SET status=CASE WHEN registered_at IS NULL THEN 'invited' ELSE 'active' END WHERE id=?", (pid,))
    return dict(ok=True)


@app.post("/api/participants/{pid}/replace")
def replace(pid: int):
    """New link for the same person (old link stops working at once; their progress is kept)."""
    db.x("UPDATE participants SET token=?, status=CASE WHEN registered_at IS NULL THEN 'invited' ELSE 'active' END WHERE id=?",
         (secrets.token_urlsafe(16), pid))
    p = db.q1("SELECT * FROM participants WHERE id=?", (pid,))
    return participant_view(p, season_comps())


@app.delete("/api/participants/{pid}")
def delete_participant(pid: int):
    """Removes the person, their name, Telegram and every pick."""
    for r in db.q("SELECT id FROM runs WHERE participant_id=?", (pid,)):
        db.x("DELETE FROM picks WHERE run_id=?", (r["id"],))
    db.x("DELETE FROM runs WHERE participant_id=?", (pid,))
    db.x("DELETE FROM media_choice WHERE scope_key LIKE ?", (f"p:{pid}:%",))
    db.x("DELETE FROM events WHERE participant_id=?", (pid,))
    db.x("DELETE FROM participants WHERE id=?", (pid,))
    return dict(ok=True)


# ---------------------------------------------------------------- results (live)
def _names(ids):
    if not ids:
        return {}
    qs = ",".join("?" * len(ids))
    return {r["id"]: r["name"] for r in db.q(f"SELECT id,name FROM entries WHERE id IN ({qs})", list(ids))}


@app.get("/api/results/{cid}")
def results(cid: int):
    c = comp.get(cid)
    rows = []
    champs = {}
    for p in db.q("SELECT * FROM participants WHERE season_id=? AND is_preview=0 ORDER BY id", (c["season_id"],)):
        run = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (p["id"], cid))
        sm = comp.run_summary(c, run) if c["bracket"] else dict(done=0, total=1, champion=None)
        st = "submitted" if run and run["status"] == "submitted" else ("in_progress" if sm["done"] else "not_started")
        if st == "submitted" and sm["champion"]:
            champs[sm["champion"]] = champs.get(sm["champion"], 0) + 1
        rows.append(dict(participant_id=p["id"], name=p["name"] or p["label"] or "(not registered)", telegram=p["telegram"] or "",
                         state=st, done=sm["done"], total=sm["total"], champion=sm.get("champion"),
                         submitted_at=run["submitted_at"] if run else None, updated_at=run["updated_at"] if run else None))
    names = _names(set(champs) | {r["champion"] for r in rows if r["champion"]})
    for r in rows:
        r["champion_name"] = names.get(r["champion"]) if r["state"] == "submitted" else None
    # round-1 head-to-head percentages (same matchups for everyone)
    r1 = []
    if c["bracket"]:
        allp = db.q("""SELECT pk.match_id, pk.ranking FROM picks pk JOIN runs r ON r.id=pk.run_id JOIN participants p ON p.id=r.participant_id
                       WHERE r.competition_id=? AND p.is_preview=0 AND pk.superseded_at IS NULL""", (cid,))
        tally = {}
        for x in allp:
            rk = db.j(x["ranking"], [])
            if rk:
                tally.setdefault(x["match_id"], {}).setdefault(rk[0], 0)
                tally[x["match_id"]][rk[0]] += 1
        for m in c["bracket"]["rounds"][0]["matches"]:
            ents = [s["entry"] for s in m["slots"] if "entry" in s]
            if len(ents) < 2:
                continue
            t = tally.get(m["id"], {})
            n = sum(t.values())
            nm = _names(ents)
            r1.append(dict(match_id=m["id"], total=n, entries=[dict(id=e, name=nm.get(e), votes=t.get(e, 0),
                                                                     pct=round(100 * t.get(e, 0) / n) if n else 0) for e in ents]))
    cd = sorted(([dict(name=names.get(k), votes=v) for k, v in champs.items()]), key=lambda x: -x["votes"])
    sub = sum(1 for r in rows if r["state"] == "submitted")
    return dict(competition=dict(id=c["id"], name=c["name"], status=c["status"]), rows=rows, champions=cd, round1=r1,
                submitted=sub, total=len(rows), completion=round(100 * sub / len(rows)) if rows else 0)


@app.get("/api/results/{cid}/participant/{pid}")
def participant_bracket(cid: int, pid: int):
    c = comp.get(cid)
    run = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (pid, cid))
    picks = comp.active_picks(run["id"]) if run else {}
    st = B.resolve(c["bracket"], picks)
    ids = set()
    for v in st.values():
        ids |= set(v["entrants"])
    nm = _names(ids)
    rounds = []
    for rd in c["bracket"]["rounds"]:
        ms = []
        for m in rd["matches"]:
            s = st[m["id"]]
            if s["state"] == "auto" and len(s["entrants"]) <= rd["advance"]:
                continue
            ms.append(dict(id=m["id"], state=s["state"], entrants=[nm.get(e) for e in s["entrants"]], winners=[nm.get(e) for e in s["ranking"]]))
        rounds.append(dict(name=rd["name"], matches=ms))
    hist = db.q("SELECT match_id, ranking, created_at, superseded_at, superseded_why FROM picks WHERE run_id=? ORDER BY seq", (run["id"],)) if run else []
    p = db.q1("SELECT name, label, telegram FROM participants WHERE id=?", (pid,))
    return dict(participant=p, rounds=rounds, history_count=len(hist), changes=sum(1 for h in hist if h["superseded_at"]),
                champion=nm.get(B.champion(c["bracket"], picks)), status=run["status"] if run else "not_started",
                submitted_at=run["submitted_at"] if run else None)


@app.get("/api/media/problems")
def media_problems():
    """Clips that failed or were slow on voters' phones (last 3 days), plus clips whose format is known to cause trouble."""
    used = db.q("""SELECT DISTINCT m.*, e.name AS who FROM competition_entries ce JOIN competitions c ON c.id=ce.competition_id
                   JOIN entry_media em ON em.entry_id=ce.entry_id JOIN media m ON m.id=em.media_id JOIN entries e ON e.id=ce.entry_id
                   WHERE c.status IN ('draft','published') AND m.status!='deleted' AND m.kind='video'""")
    byid = {}
    for m in used:
        byid.setdefault(m["id"], dict(m=m, who=set()))["who"].add(m["who"])
    reports = {}
    for ev in db.q("SELECT detail, participant_id FROM events WHERE kind='clip_problem' AND at>?", (time.time() - 3 * 86400,)):
        d = db.j(ev["detail"], {}) or {}
        r = reports.setdefault(d.get("media"), dict(decode=0, load=0, slow=0, devices={}, people=set()))
        r[d.get("what")] = r.get(d.get("what"), 0) + 1
        r["people"].add(ev["participant_id"])
        r["devices"][d.get("device") or "?"] = r["devices"].get(d.get("device") or "?", 0) + 1
    out = []
    for mid in set(byid) | set(k for k in reports if k):
        x = byid.get(mid)
        m = x["m"] if x else db.q1("SELECT * FROM media WHERE id=?", (mid,))
        if not m:
            continue
        rep = reports.get(mid)
        issues = []
        if m["codec"] in ("HEVC", "ProRes"):
            issues.append(m["codec"])
        if m["playable"] == 0:
            issues.append("unplayable")
        if (m["size_bytes"] or 0) > 300_000_000:
            issues.append("huge")
        if not issues and not rep:
            continue
        who = sorted(x["who"]) if x else [r["name"] for r in db.q("SELECT e.name FROM entry_media em JOIN entries e ON e.id=em.entry_id WHERE em.media_id=?", (mid,))]
        out.append(dict(media=library.media_view(m), who=who, issues=issues,
                        reports=dict(decode=rep["decode"], load=rep["load"], slow=rep["slow"], people=len(rep["people"]),
                                     devices=rep["devices"]) if rep else None))
    out.sort(key=lambda r: -((r["reports"] or {}).get("people", 0) * 10 + len(r["issues"])))
    unchecked = [mid for mid, x in byid.items() if not x["m"]["codec"]]
    return dict(items=out, unchecked=unchecked, checked=len(byid) - len(unchecked), total=len(byid))


@app.post("/api/media/{mid}/check")
def media_check(mid: int):
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        raise HTTPException(404)
    try:
        return dict(codec=library.check_media(m))
    except Exception as e:
        log.warning("check failed for %s: %s", mid, e)
        return dict(codec=None, error="Couldn't read this clip right now")


@app.get("/api/report")
def report_all(cid: int = 0):
    return PlainTextResponse(report.full_text(cid or None))


@app.get("/api/activity")
def activity(since: float = 0):
    """Recent voter activity for the organizer's notifications: people joining, starting and submitting."""
    rows = db.q("""SELECT e.id, e.at, e.kind, e.detail, p.name, p.label FROM events e LEFT JOIN participants p ON p.id=e.participant_id
                   WHERE e.kind IN ('joined_group','registered','started','submitted') AND e.at>? AND (p.is_preview IS NULL OR p.is_preview=0)
                   ORDER BY e.id DESC LIMIT 50""", (since,))
    names = {r["id"]: r["name"] for r in db.q("SELECT id,name FROM competitions")}
    out = []
    for r in rows:
        d = db.j(r["detail"], {}) or {}
        who = r["name"] or r["label"] or "Someone"
        cn = names.get(d.get("competition"), "")
        text = {"joined_group": f"{who} joined with today's link", "registered": f"{who} opened their link",
                "started": f"{who} started voting in {cn}", "submitted": f"{who} finished {cn} ✓"}[r["kind"]]
        out.append(dict(id=r["id"], at=r["at"], kind=r["kind"], text=text))
    return dict(now=time.time(), items=out)


@app.get("/api/results/{cid}/csv")
def results_csv(cid: int):
    c = comp.get(cid)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Participant", "Telegram", "Competition", "Status", "Round", "Match", "Entrants", "Pick", "Champion", "Submitted"])
    for p in db.q("SELECT * FROM participants WHERE season_id=? AND is_preview=0 ORDER BY id", (c["season_id"],)):
        run = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (p["id"], cid))
        picks = comp.active_picks(run["id"]) if run else {}
        st = B.resolve(c["bracket"], picks)
        champ = B.champion(c["bracket"], picks)
        ids = set()
        for v in st.values():
            ids |= set(v["entrants"])
        nm = _names(ids)
        status = run["status"] if run else "not started"
        sub = time.strftime("%Y-%m-%d %H:%M", time.localtime(run["submitted_at"])) if run and run["submitted_at"] else ""
        wrote = False
        for rd in c["bracket"]["rounds"]:
            for m in rd["matches"]:
                s = st[m["id"]]
                if s["state"] != "decided":
                    continue
                w.writerow([p["name"] or p["label"] or "", p["telegram"] or "", c["name"], status, rd["name"], m["id"],
                            " vs ".join(nm.get(e, "?") for e in s["entrants"]), " > ".join(nm.get(e, "?") for e in s["ranking"]),
                            nm.get(champ, ""), sub])
                wrote = True
        if not wrote:
            w.writerow([p["name"] or p["label"] or "", p["telegram"] or "", c["name"], status, "", "", "", "", "", ""])
    fn = re.sub(r"[^A-Za-z0-9]+", "_", c["name"]).strip("_") or "results"
    return Response(("﻿" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{fn}.csv"'})


# ---------------------------------------------------------------- settings & backups
SETTING_KEYS = ("invite_template", "backup_copy_dir", "tunnel_protocol", "mega_mode")


@app.get("/api/settings")
def get_settings():
    return {k: db.setting(k) or "" for k in SETTING_KEYS}


@app.put("/api/settings")
def put_settings(body: dict = Body(...)):
    for k in SETTING_KEYS:
        if k in body:
            v = (body[k] or "").strip()
            if k == "backup_copy_dir" and v and not os.path.isdir(v):
                raise HTTPException(400, "That folder does not exist.")
            db.set_setting(k, v)
    return get_settings()


@app.post("/api/backup")
def backup_now():
    return dict(file=os.path.basename(db.backup("manual")))


@app.get("/api/backups")
def list_backups():
    return db.backups()


@app.post("/api/open_folder")
def open_folder(body: dict = Body(...)):
    target = {"backups": config.BACKUPS, "logs": config.LOGS, "data": config.DATA}.get(body.get("which"), config.DATA)
    if config.IS_WIN:
        os.startfile(target)  # noqa
    return dict(path=target)
