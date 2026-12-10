"""Competitions, media selection and participant runs (the rules; the web layer is in org.py / part.py)."""
import hashlib, json, random, time
from . import db, bracket as B
from .config import log


# ---------------------------------------------------------------- competitions
def get(cid):
    c = db.q1("SELECT * FROM competitions WHERE id=?", (cid,))
    if c:
        c["bracket"] = db.j(c["bracket"])
        c["stat_keys"] = db.j(c["stat_keys"], [])
    return c


def entries(cid):
    return db.q("""SELECT e.*, ce.seed_no, ce.fixed_media_id, ce.allowed_media FROM competition_entries ce
                   JOIN entries e ON e.id=ce.entry_id WHERE ce.competition_id=? ORDER BY ce.seed_no, e.name""", (cid,))


def set_entries(cid, entry_ids):
    def f(c):
        old = {r["entry_id"]: dict(r) for r in c.execute("SELECT * FROM competition_entries WHERE competition_id=?", (cid,))}
        c.execute("DELETE FROM competition_entries WHERE competition_id=?", (cid,))
        for i, e in enumerate(entry_ids):
            o = old.get(e, {})
            c.execute("INSERT INTO competition_entries(competition_id,entry_id,seed_no,fixed_media_id,allowed_media) VALUES(?,?,?,?,?)",
                      (cid, e, i + 1, o.get("fixed_media_id"), o.get("allowed_media")))
    db.tx(f)


def rebuild_bracket(cid, style=None, formats=None):
    c = get(cid)
    if (style or c["bracket_style"]) == "custom":
        return c["bracket"]                  # made from text or by hand: never rebuilt behind the organizer's back
    ids = [e["id"] for e in entries(cid)]
    style = style or c["bracket_style"] or "h2h"
    if len(ids) < 2:
        db.x("UPDATE competitions SET bracket=NULL, bracket_style=?, updated_at=? WHERE id=?", (style, time.time(), cid))
        return None
    b = B.build(ids, formats=formats, style=style if style in ("h2h", "triple", "triple_first", "rank2") else "h2h")
    db.x("UPDATE competitions SET bracket=?, bracket_style=?, updated_at=? WHERE id=?", (db.dumps(b), style, time.time(), cid))
    return b


def save_bracket(cid, b):
    db.x("UPDATE competitions SET bracket=?, updated_at=? WHERE id=?", (db.dumps(b), time.time(), cid))


def problems(cid):
    """Everything that blocks publishing, in plain words."""
    c = get(cid)
    out = []
    if not (c["name"] or "").strip():
        out.append("Give the competition a name.")
    ents = entries(cid)
    if len(ents) < 2:
        out.append("Add at least 2 entries.")
    if not c["bracket"]:
        out.append("Build the bracket.")
    else:
        out += B.validate(c["bracket"])
        ids = {e["id"] for e in ents}
        inb = set(B.entries_in(c["bracket"]))
        missing = ids - inb
        if missing:
            names = [e["name"] for e in ents if e["id"] in missing]
            out.append("Not placed in the bracket: " + ", ".join(names[:6]) + ("…" if len(names) > 6 else ""))
        extra = inb - ids
        if extra:
            out.append("The bracket has entries that were removed from this competition. Rebuild or fix it.")
    return out


def publish(cid):
    p = problems(cid)
    if p:
        return p
    c = get(cid)
    db.x("UPDATE competitions SET status='published', published_at=?, seed=COALESCE(seed,?), updated_at=? WHERE id=?",
         (time.time(), hashlib.sha1(str(random.random()).encode()).hexdigest()[:12], time.time(), cid))
    db.backup("publish")
    return []


# ---------------------------------------------------------------- media selection
def link_media(entry_id, media_ids, cid=None):
    """Give an entry more videos WITHOUT changing what other competitions use.
    Competitions that used "all her videos" are pinned to the videos she had before, so new videos never leak into
    a competition they weren't meant for. In competition `cid` (where the organizer is adding them) only the new videos
    are used, plus any she was already picked to use there."""
    media_ids = [int(m) for m in media_ids if m]
    if not media_ids:
        return
    prior = [r["media_id"] for r in db.q("""SELECT em.media_id FROM entry_media em JOIN media m ON m.id=em.media_id
                                            WHERE em.entry_id=? AND m.status!='deleted'""", (entry_id,))]
    new = [m for m in media_ids if m not in prior]
    for row in db.q("SELECT competition_id, allowed_media FROM competition_entries WHERE entry_id=?", (entry_id,)):
        al = db.j(row["allowed_media"], None) or None
        if cid and row["competition_id"] == cid:
            al = (al or []) + [m for m in media_ids if m not in (al or [])]
        elif al is None and prior and new:
            al = list(prior)
        else:
            continue
        db.x("UPDATE competition_entries SET allowed_media=? WHERE competition_id=? AND entry_id=?", (db.dumps(al), row["competition_id"], entry_id))
    for m in new:
        db.x("INSERT OR IGNORE INTO entry_media(entry_id,media_id,sort) VALUES(?,?,?)", (entry_id, m, 0))


def entry_media(entry_id):
    return db.q("""SELECT m.* FROM entry_media em JOIN media m ON m.id=em.media_id
                   WHERE em.entry_id=? AND m.status='ok' ORDER BY em.sort, m.name""", (entry_id,))


def choose_media(c, match_id, entry_id, participant_id):
    """The clip (or image) shown for this entry in this match. Stable: once chosen it is stored and reused."""
    cid = c["id"]
    r = db.q1("SELECT media_id FROM match_media WHERE competition_id=? AND match_id=? AND entry_id=?", (cid, match_id, entry_id))
    if r and r["media_id"]:
        return r["media_id"]
    ce = db.q1("SELECT fixed_media_id, allowed_media FROM competition_entries WHERE competition_id=? AND entry_id=?", (cid, entry_id)) or {}
    if ce.get("fixed_media_id"):
        return ce["fixed_media_id"]
    pool = [m["id"] for m in entry_media(entry_id)]
    allowed = db.j(ce.get("allowed_media"), None)
    if allowed:
        pool = [m for m in pool if m in set(allowed)] or pool
    if not pool:
        return None
    if c["media_mode"] == "fixed":
        return pool[0]
    scope = c["random_scope"] or "matchup"
    key = "all" if scope == "competition" else f"m:{match_id}" if scope == "matchup" else f"p:{participant_id}:m:{match_id}"
    r = db.q1("SELECT media_id FROM media_choice WHERE competition_id=? AND scope_key=? AND entry_id=?", (cid, key, entry_id))
    if r and r["media_id"] in pool:
        return r["media_id"]
    seed = f"{c.get('seed') or cid}|{key}|{entry_id}"
    pick = pool[int(hashlib.sha256(seed.encode()).hexdigest(), 16) % len(pool)]
    db.x("INSERT OR REPLACE INTO media_choice(competition_id,scope_key,entry_id,media_id) VALUES(?,?,?,?)", (cid, key, entry_id, pick))
    return pick


def media_public(mid):
    """What a participant's browser needs to show a clip."""
    if not mid:
        return None
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        return None
    d = dict(id=m["id"], kind=m["kind"], w=m["width"], h=m["height"], thumb=f"/t/{m['id']}.jpg" if m["thumb"] else None)
    if m["mega_handle"] and m["mega_key"]:
        # 1.4: big Mega clips stream through the PC (start in seconds, nothing stored); small ones the phone
        # downloads straight from Mega. Setting "mega_mode": auto | pc | phone.
        mode = db.setting("mega_mode") or "auto"
        big = (m["size_bytes"] or 0) > int(db.setting("mega_stream_mb") or 15) * 1_000_000
        if mode == "phone" or (mode == "auto" and not big):
            d["mega"] = dict(h=m["mega_handle"], k=m["mega_key"], n=m["mega_folder"])
    d["src"] = f"/v/{m['id']}"     # served by the PC (local file, or the Mega fallback)
    return d


# ---------------------------------------------------------------- runs (one participant, one competition)
def run_for(pid, cid, create=True):
    r = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (pid, cid))
    if not r and create:
        now = time.time()
        try:
            db.x("INSERT INTO runs(participant_id,competition_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
                 (pid, cid, "in_progress", now, now))
        except Exception:
            pass
        r = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (pid, cid))
    return r


def active_picks(run_id):
    rows = db.q("SELECT * FROM picks WHERE run_id=? AND superseded_at IS NULL ORDER BY seq", (run_id,))
    return {r["match_id"]: dict(ranking=db.j(r["ranking"], []), entrants=db.j(r["entrants"], []), seq=r["seq"]) for r in rows}


def run_summary(c, run):
    b = c["bracket"]
    picks = active_picks(run["id"]) if run else {}
    done, total = B.progress(b, picks)
    champ = B.champion(b, picks)
    return dict(done=done, total=max(total, 1), champion=champ, status=run["status"] if run else "not_started",
                submitted_at=run["submitted_at"] if run else None, updated_at=run["updated_at"] if run else None)


def record_pick(c, run, match_id, ranking, client_id=None, decided_ms=None):
    """Save a pick (idempotent by client_id). Later picks it invalidates are marked superseded, never deleted."""
    b = c["bracket"]

    def f(cx):
        if client_id:
            dup = cx.execute("SELECT id FROM picks WHERE run_id=? AND client_id=?", (run["id"], client_id)).fetchone()
            if dup:
                return []
        rows = cx.execute("SELECT * FROM picks WHERE run_id=? AND superseded_at IS NULL", (run["id"],)).fetchall()
        picks = {r["match_id"]: dict(ranking=json.loads(r["ranking"]), entrants=json.loads(r["entrants"])) for r in rows}
        new, cleared = B.apply_pick(b, picks, match_id, ranking)
        now = time.time()
        cx.execute("UPDATE picks SET superseded_at=?, superseded_why='changed' WHERE run_id=? AND match_id=? AND superseded_at IS NULL",
                   (now, run["id"], match_id))
        for m in cleared:
            cx.execute("UPDATE picks SET superseded_at=?, superseded_why='earlier pick changed' WHERE run_id=? AND match_id=? AND superseded_at IS NULL",
                       (now, run["id"], m))
        seq = (cx.execute("SELECT COALESCE(MAX(seq),0) FROM picks WHERE run_id=?", (run["id"],)).fetchone()[0] or 0) + 1
        cx.execute("INSERT INTO picks(run_id,match_id,seq,ranking,entrants,client_id,decided_ms,created_at) VALUES(?,?,?,?,?,?,?,?)",
                   (run["id"], match_id, seq, json.dumps(new[match_id]["ranking"]), json.dumps(new[match_id]["entrants"]),
                    client_id, decided_ms, now))
        champ = B.champion(b, new)
        cx.execute("UPDATE runs SET updated_at=?, champion_entry_id=?, status='in_progress' WHERE id=?",
                   (now, champ, run["id"]))
        return cleared
    return db.tx(f)


def undo(c, run):
    """Remove the most recent pick (and anything that depended on it). Returns the match id to show again."""
    def f(cx):
        r = cx.execute("SELECT * FROM picks WHERE run_id=? AND superseded_at IS NULL ORDER BY seq DESC LIMIT 1", (run["id"],)).fetchone()
        if not r:
            return None
        now = time.time()
        cx.execute("UPDATE picks SET superseded_at=?, superseded_why='undo' WHERE id=?", (now, r["id"]))
        rows = cx.execute("SELECT * FROM picks WHERE run_id=? AND superseded_at IS NULL", (run["id"],)).fetchall()
        picks = {x["match_id"]: dict(ranking=json.loads(x["ranking"]), entrants=json.loads(x["entrants"])) for x in rows}
        for m in B.stale_picks(c["bracket"], picks):
            cx.execute("UPDATE picks SET superseded_at=?, superseded_why='undo' WHERE run_id=? AND match_id=? AND superseded_at IS NULL",
                       (now, run["id"], m))
        cx.execute("UPDATE runs SET updated_at=?, champion_entry_id=NULL WHERE id=?", (now, run["id"]))
        return r["match_id"]
    return db.tx(f)


def submit(c, run):
    picks = active_picks(run["id"])
    champ = B.champion(c["bracket"], picks)
    if not champ:
        return "Finish every matchup first."
    db.x("UPDATE runs SET status='submitted', submitted_at=?, champion_entry_id=?, updated_at=? WHERE id=?",
         (time.time(), champ, time.time(), run["id"]))
    return None
