"""Results as one plain-text document: everything that has happened so far, ready to paste.
Per competition: champion picks, round-by-round vote counts (who won each match across everyone's brackets),
and each person's picks round by round."""
import re, time
from . import db, comp
from . import bracket as B

LINE = "═" * 44


def _when(ts):
    if not ts:
        return ""
    t = time.localtime(ts)
    return time.strftime("%d %b, ", t).lstrip("0") + time.strftime("%I:%M %p", t).lstrip("0")


def _names():
    return {r["id"]: r["name"] for r in db.q("SELECT id,name FROM entries")}


def _label(m, i):
    lb = (m.get("label") or "").strip()
    return lb if lb and not re.fullmatch(r"[Rr]\d+[Mm]\d+", lb) else f"#{i + 1}"


def _person(p):
    n = p["name"] or p["label"] or "(no name)"
    tg = (p["telegram"] or "").strip()
    return n + (f" ({tg})" if tg and tg.upper() not in ("N/A", "NA", "NONE", "-") else "")


def competition_text(c, nm=None, people=None):
    nm = nm or _names()
    b = c["bracket"]
    if not b:
        return f"{LINE}\n🏆 {c['name'].upper()}\n{LINE}\n(no bracket yet)\n"
    if people is None:
        people = db.q("SELECT * FROM participants WHERE season_id=? AND is_preview=0 ORDER BY id", (c["season_id"],))
    rows = []   # (participant, run, state per match, champion)
    for p in people:
        run = db.q1("SELECT * FROM runs WHERE participant_id=? AND competition_id=?", (p["id"], c["id"]))
        if not run:
            continue
        picks = comp.active_picks(run["id"])
        if not picks:
            continue
        rows.append((p, run, B.resolve(b, picks), B.champion(b, picks), picks))
    sub = [r for r in rows if r[1]["status"] == "submitted"]
    prog = [r for r in rows if r[1]["status"] != "submitted"]
    status = {"published": "LIVE", "closed": "CLOSED"}.get(c["status"], c["status"].upper())
    out = [LINE, f"🏆 {c['name'].upper()}  ·  {status}", LINE,
           f"{len(sub)} submitted · {len(prog)} still voting"]

    # champion picks (submitted brackets only)
    champs = {}
    for r in sub:
        if r[3]:
            champs[r[3]] = champs.get(r[3], 0) + 1
    if champs:
        out += ["", "CHAMPION PICKS (submitted brackets)"]
        for i, (e, n) in enumerate(sorted(champs.items(), key=lambda x: -x[1])):
            out.append(f"  {i + 1}. {nm.get(e, '?')} — {n} ({round(100 * n / len(sub))}%)")

    # round by round: who won each match across everyone's brackets
    out += ["", "ROUND BY ROUND — everyone's votes"]
    for ri, rd in enumerate(b["rounds"]):
        lines = []
        for mi, m in enumerate(rd["matches"]):
            tally, seen = {}, set()
            for r in rows:
                s = r[2].get(m["id"])
                if not s or s["state"] != "decided":
                    continue
                seen.update(s["entrants"])
                for w in s["ranking"][:rd["advance"]]:
                    tally[w] = tally.get(w, 0) + 1
            if not tally:
                continue
            votes = sum(1 for r in rows if r[2].get(m["id"], {}).get("state") == "decided")
            order = sorted(seen, key=lambda e: -tally.get(e, 0))
            top = tally.get(order[0], 0)
            leaders = [e for e in order if tally.get(e, 0) == top]
            if rd["advance"] > 1:
                lead = ", ".join(nm.get(e, "?") for e in order[:rd["advance"]])
            else:
                lead = nm.get(leaders[0], "?") if len(leaders) == 1 else "tie: " + " / ".join(nm.get(e, "?") for e in leaders)
            line = f"  {_label(m, mi)}: " + " · ".join(f"{nm.get(e, '?')} {tally.get(e, 0)}" for e in order)
            lines.append(f"{line}  → {lead}  ({votes} vote{'s' if votes != 1 else ''})")
        if lines:
            out.append(rd["name"].upper())
            out += lines
    if not rows:
        out.append("  (no votes yet)")
    else:
        out.append("  Later rounds count everyone who reached that match; matchups can differ person to person.")

    # each person, round by round
    if rows:
        out += ["", "EACH PERSON'S PICKS"]
        for p, run, st, ch, picks in sorted(rows, key=lambda r: (r[1]["status"] != "submitted", (r[0]["name"] or r[0]["label"] or "").lower())):
            if run["status"] == "submitted":
                head = f"• {_person(p)} — ✓ submitted {_when(run['submitted_at'])} — Champion: {nm.get(ch, '—')}"
            else:
                done, total = B.progress(b, picks)
                head = f"• {_person(p)} — still voting ({done}/{total})"
            out.append(head)
            for rd in b["rounds"]:
                got = []
                for mi, m in enumerate(rd["matches"]):
                    s = st.get(m["id"])
                    if s and s["state"] == "decided":
                        lb = _label(m, mi)
                        who = ' & '.join(nm.get(e, '?') for e in s['ranking'][:rd['advance']])
                        got.append(who if lb.upper() == rd["name"].upper() else f"{lb} {who}")
                if got:
                    out.append(f"    {rd['name']}: " + ", ".join(got))
    waiting = [p for p in (people or []) if p["id"] not in {r[0]["id"] for r in rows}]
    if waiting:
        out += ["", "NOT STARTED YET: " + ", ".join(_person(p) for p in waiting)]
    return "\n".join(out) + "\n"


def full_text(cid=None):
    season = db.active_season()
    comps = db.q("SELECT id FROM competitions WHERE season_id=? AND status IN ('published','closed') ORDER BY id", (season["id"],))
    if cid:
        comps = [x for x in comps if x["id"] == cid] or [dict(id=cid)]
    nm = _names()
    people = db.q("SELECT * FROM participants WHERE season_id=? AND is_preview=0 ORDER BY id", (season["id"],))
    voted = db.q1("""SELECT COUNT(DISTINCT r.participant_id) n FROM runs r JOIN picks pk ON pk.run_id=r.id
                     JOIN participants p ON p.id=r.participant_id WHERE p.season_id=? AND p.is_preview=0 AND pk.superseded_at IS NULL""",
                  (season["id"],))["n"]
    head = [f"BCD OFFICIAL RANKING ROOM — RESULTS SO FAR",
            f"Season {season['name']} · as of {_when(time.time())}",
            f"{len(comps)} competition{'s' if len(comps) != 1 else ''} · {voted} {'person has' if voted == 1 else 'people have'} voted", ""]
    body = [competition_text(comp.get(x["id"]), nm, people) for x in comps]
    if not body:
        body = ["No published competitions yet."]
    return "\n".join(head) + "\n".join(body)
