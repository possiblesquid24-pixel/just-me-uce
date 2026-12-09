"""Bracket from plain text, written the way people already write brackets:

    TITLE: Prettiest 2026            (optional)

    PLAY-IN ROUND
    P1: Kate Saylor vs Ditria Rose  -> ?
    P2: Holly vs Phoebe             -> ?

    ROUND OF 16
    M1: Raisa vs W(P1)              -> ?
    M2: Izzy vs W(P2)               -> ?

    FINAL: W(M1) vs W(M2)           -> ?
    CHAMPION: ?

    STATS                            (optional)
    Raisa: 15x Prettiest champ

Rules
  * A line with no ":" and no "vs" is a round heading.
  * "LABEL: A vs B" is a match. "A vs B vs C" is a triple threat. The label (P1, M1, QF1...) is how later rounds refer to it.
  * W(P1) = the winner of P1. 2nd(P1) = the runner-up of P1 (only for matches where the top 2 go through).
  * BYE = an empty spot.
  * "-> ..." at the end of a line is ignored (that is where results get written).
  * "FINAL: ..." on its own makes the Final round. "CHAMPION:" lines are ignored.
  * Anything else is a competitor's name, spelled the same way everywhere.
"""
import re

TEMPLATE = """TITLE: My competition

ROUND 1
M1: Name A vs Name B   -> ?
M2: Name C vs Name D   -> ?
M3: Name E vs Name F   -> ?
M4: Name G vs Name H   -> ?

SEMIFINALS
SF1: W(M1) vs W(M2)    -> ?
SF2: W(M3) vs W(M4)    -> ?

FINAL: W(SF1) vs W(SF2) -> ?

CHAMPION: ?

STATS
Name A: 3x champion
"""

EXAMPLE_PLAYIN = """PLAY-IN ROUND
P1: Name A vs Name B   -> ?
P2: Name C vs Name D   -> ?

QUARTERFINALS
QF1: Name E vs W(P1)   -> ?
QF2: Name F vs W(P2)   -> ?
QF3: Name G vs Name H  -> ?
QF4: Name I vs Name J  -> ?

SEMIFINALS
SF1: W(QF1) vs W(QF2)  -> ?
SF2: W(QF3) vs W(QF4)  -> ?

FINAL: W(SF1) vs W(SF2) -> ?
"""

_VS = re.compile(r"\s+(?:vs\.?|v\.?|versus)\s+", re.I)
_WIN = re.compile(r"^(?:w|winner|winner\s+of)\s*[\(\[]\s*([^\)\]]+?)\s*[\)\]]$|^winner\s+of\s+(\S+)$", re.I)
_RU = re.compile(r"^(?:2nd|second|ru|runner[- ]?up|l2)\s*(?:of\s*)?[\(\[]\s*([^\)\]]+?)\s*[\)\]]$", re.I)
_FINAL_WORDS = {"FINAL", "FINALS", "GRAND FINAL", "CHAMPIONSHIP", "THE FINAL"}
_IGNORE_LABELS = {"CHAMPION", "WINNER", "CHAMP", "CHAMPIONS"}
_STATS_HEAD = {"STATS", "STATISTICS", "NOTES", "STATS / NOTES", "STATS:", "NOTES:"}


class BracketTextError(ValueError):
    def __init__(self, problems):
        self.problems = problems
        super().__init__("; ".join(problems[:3]))


def _clean(line):
    line = line.strip().strip("`").strip()
    line = re.sub(r"^(?:#+|[-*•]+)\s*", "", line).replace("**", "").replace("__", "").strip()
    line = re.sub(r"\s*(?:->|=>|→)\s*.*$", "", line)          # results column
    line = re.sub(r"\s+", " ", line).strip()
    return line


def _nice(s):
    if not s.isupper():
        return s
    return " ".join(w if w in ("of", "the", "and") else w[:1].upper() + w[1:] for w in s.lower().split(" "))


def _key(s):
    return re.sub(r"\s+", " ", s.strip()).upper()


def _slot_token(tok):
    t = tok.strip().strip(",;")
    if not t:
        return None
    if t.upper() in ("BYE", "(BYE)", "-", "—", "TBD BYE"):
        return {"bye": True}
    m = _WIN.match(t)
    if m:
        return {"from_label": _key(m.group(1) or m.group(2)), "place": 1}
    m = _RU.match(t)
    if m:
        return {"from_label": _key(m.group(1)), "place": 2}
    return {"name": t}


def looks_like_bracket(text):
    return bool(_VS.search(text or ""))


def parse(text):
    """Text -> dict(title, rounds=[{name, matches=[{label, slots:[...]}]}], names=[...in order], stats={name: [lines]}).
    Raises BracketTextError with line-numbered problems."""
    probs = []
    title = None
    rounds = []
    stats = {}
    cur = None
    in_stats = False
    for n, raw in enumerate((text or "").splitlines(), start=1):
        if raw.strip().startswith("//"):
            continue
        line = _clean(raw)
        if not line:
            continue
        up = line.upper().rstrip(":").strip()
        # title
        m = re.match(r"^(?:title|name|competition)\s*:\s*(.+)$", line, re.I)
        if m and not _VS.search(line):
            title = m.group(1).strip()
            continue
        if up in _STATS_HEAD or up.startswith("STATS") and ":" not in line and not _VS.search(line):
            in_stats = True
            continue
        if in_stats:
            if ":" in line:
                who, what = line.split(":", 1)
                if who.strip() and what.strip() in ("", "?", "-", "none", "None", "n/a"):
                    continue                                    # "Abby:" with nothing after it
                if who.strip() and what.strip():
                    stats.setdefault(who.strip(), []).append(what.strip())
                    continue
            if " - " in line:
                who, what = line.split(" - ", 1)
                stats.setdefault(who.strip(), []).append(what.strip())
                continue
            probs.append(f"Line {n}: in STATS, write it as  Name: what to show  (got “{line}”).")
            continue
        label, body = None, line
        if ":" in line:
            a, b = line.split(":", 1)
            if not _VS.search(a):                      # "M1: A vs B"
                label, body = a.strip(), b.strip()
        if label is not None and _key(label) in _IGNORE_LABELS:
            continue
        if not _VS.search(body):
            if label is not None:
                if not body or body in ("?", "TBD"):
                    # "FINAL:" with nothing after it, or "SEMIFINALS:" used as a heading
                    rounds.append(dict(name=_nice(label), matches=[], line=n))
                    cur = rounds[-1]
                    continue
                probs.append(f"Line {n}: “{raw.strip()}” has no “vs”. A match looks like  M1: Name vs Name")
                continue
            # a heading
            name = line.rstrip(":").strip()
            rounds.append(dict(name=_nice(name), matches=[], line=n))
            cur = rounds[-1]
            continue
        parts = _VS.split(body)
        if len(parts) > 3:
            probs.append(f"Line {n}: a match can have 2 or 3 competitors, this one has {len(parts)}.")
            continue
        slots = [_slot_token(p) for p in parts]
        if any(s is None for s in slots):
            probs.append(f"Line {n}: one side of “vs” is empty.")
            continue
        if label and _key(label) in _FINAL_WORDS and (cur is None or cur["matches"] or _key(cur["name"]) not in _FINAL_WORDS):
            rounds.append(dict(name="Final", matches=[], line=n))
            cur = rounds[-1]
        if cur is None:
            rounds.append(dict(name="Round 1", matches=[], line=n))
            cur = rounds[-1]
        cur["matches"].append(dict(label=label, slots=slots, line=n))
    rounds = [r for r in rounds if r["matches"]]
    if not rounds:
        raise BracketTextError(probs or ["No matches found. A match looks like  M1: Name vs Name"])
    # labels
    seen_labels = {}
    for ri, r in enumerate(rounds):
        for mi, m in enumerate(r["matches"]):
            if not m["label"]:
                m["label"] = f"R{ri + 1}M{mi + 1}"
            k = _key(m["label"])
            if k in seen_labels:
                probs.append(f"Line {m['line']}: the label {m['label']} is used twice (also line {seen_labels[k][2]['line']}).")
            seen_labels[k] = (ri, mi, m)
    # references and names
    names, name_line = [], {}
    used_refs = {}
    advance_needed = {}
    for ri, r in enumerate(rounds):
        for m in r["matches"]:
            for s in m["slots"]:
                if "name" in s:
                    k = _key(s["name"])
                    if k in name_line:
                        probs.append(f"Line {m['line']}: {s['name']} is already in the bracket (line {name_line[k]}). Use W(label) for a winner.")
                    else:
                        name_line[k] = m["line"]
                        names.append(s["name"])
                elif "from_label" in s:
                    src = seen_labels.get(s["from_label"])
                    if not src:
                        probs.append(f"Line {m['line']}: there is no match called {s['from_label']}.")
                        continue
                    if src[0] >= ri:
                        probs.append(f"Line {m['line']}: {s['from_label']} must be in an earlier round.")
                        continue
                    key = (s["from_label"], s["place"])
                    if key in used_refs:
                        probs.append(f"Line {m['line']}: the {'winner' if s['place'] == 1 else 'runner-up'} of {s['from_label']} is already used on line {used_refs[key]}.")
                    used_refs[key] = m["line"]
                    advance_needed[src[0]] = max(advance_needed.get(src[0], 1), s["place"])
    # every winner must go somewhere, except the final
    if len(rounds[-1]["matches"]) != 1:
        probs.append(f"The last round ({rounds[-1]['name']}) must have exactly one match: the final.")
    for ri, r in enumerate(rounds[:-1]):
        adv = advance_needed.get(ri, 1)
        for m in r["matches"]:
            real = [s for s in m["slots"] if "bye" not in s]
            if len(real) <= adv:
                continue
            for p in range(1, adv + 1):
                if (_key(m["label"]), p) not in used_refs:
                    probs.append(f"Line {m['line']}: the {'winner' if p == 1 else 'runner-up'} of {m['label']} doesn't go anywhere. Add W({m['label']}) to a later match.")
    if len(names) < 2:
        probs.append("Add at least 2 competitors.")
    for who in stats:
        if _key(who) not in name_line:
            probs.append(f"STATS: {who} is not in the bracket (check the spelling).")
    if probs:
        raise BracketTextError(probs)
    for ri, r in enumerate(rounds):
        r["advance"] = advance_needed.get(ri, 1)
        r["size"] = max(len(m["slots"]) for m in r["matches"])
    return dict(title=title, rounds=rounds, names=names, stats=stats)


def to_bracket(parsed, entry_id_for):
    """parsed -> engine bracket JSON. entry_id_for(name) -> entry id."""
    label_to_id = {}
    for ri, r in enumerate(parsed["rounds"]):
        for mi, m in enumerate(r["matches"]):
            label_to_id[_key(m["label"])] = f"r{ri}m{mi}"
    out = []
    for ri, r in enumerate(parsed["rounds"]):
        rd = dict(name=r["name"], size=r["size"], advance=r["advance"], rule="pick_one" if r["advance"] == 1 else "rank", matches=[])
        for mi, m in enumerate(r["matches"]):
            slots = []
            for s in m["slots"]:
                if "bye" in s:
                    slots.append({"bye": True})
                elif "name" in s:
                    slots.append({"entry": entry_id_for(s["name"])})
                else:
                    slots.append({"from": label_to_id[s["from_label"]], "place": s["place"]})
            while len(slots) < r["size"]:
                slots.append({"bye": True})
            rd["matches"].append(dict(id=f"r{ri}m{mi}", label=m["label"], slots=slots))
        out.append(rd)
    return dict(rounds=out)


def to_text(b, name_of, title=None):
    """Engine bracket -> the same text format (so auto-built brackets can be edited as text too)."""
    lines = [f"TITLE: {title}", ""] if title else []
    labels = {}
    for ri, r in enumerate(b["rounds"]):
        for mi, m in enumerate(r["matches"]):
            labels[m["id"]] = m.get("label") or (("F" if ri == len(b["rounds"]) - 1 else f"R{ri + 1}M{mi + 1}"))
    for ri, r in enumerate(b["rounds"]):
        last = ri == len(b["rounds"]) - 1
        if not last:
            lines.append(r["name"].upper())
        for m in r["matches"]:
            sides = []
            for s in m["slots"]:
                if s is None or "bye" in s:
                    sides.append("BYE")
                elif "entry" in s:
                    sides.append(name_of(s["entry"]))
                else:
                    sides.append(("W" if s.get("place", 1) == 1 else "2nd") + f"({labels[s['from']]})")
            lab = "FINAL" if last else labels[m["id"]]
            lines.append(f"{lab}: {' vs '.join(sides)} -> ?")
        lines.append("")
    lines.append("CHAMPION: ?")
    return "\n".join(lines)
