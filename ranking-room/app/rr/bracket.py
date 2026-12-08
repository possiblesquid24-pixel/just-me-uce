"""Bracket engine: any number of entries, byes, 2- or 3-entry matches, manual edits, per-participant play.

A bracket is plain JSON:
  {"rounds": [{"name": "Round 1", "size": 2, "advance": 1, "rule": "pick_one",
               "matches": [{"id": "r0m0", "slots": [SLOT, SLOT]}]}]}
SLOT is one of
  {"entry": 17}                      an entry from the library
  {"from": "r0m3", "place": 1}       the 1st (or 2nd) place of an earlier match
  {"bye": true}                      empty
Places of a match feed later slots; each place feeds at most one slot.

Play for one participant = their picks: {match_id: {"ranking": [entry, ...], "entrants": [entry, ...]}}.
"ranking" holds the entries that advance, best first (length = advance). "entrants" is what the match looked like when
the pick was made, so a changed earlier pick can find and clear later picks that are no longer valid.
"""
import math, random

ROUND_NAMES = {1: "Final", 2: "Semifinals", 3: "Quarterfinals"}


def _round_name(idx, total, size):
    left = total - idx
    if size == 2 and left in ROUND_NAMES:
        return ROUND_NAMES[left]
    if left == 1:
        return "Final"
    return f"Round {idx + 1}"


def plan_rounds(n, formats=None):
    """Choose round formats for n entries. formats: optional list per round of (size, advance), from round 1.
    Default: head-to-head all the way. Returns list of (size, advance) and the round-1 capacity."""
    if n < 2:
        raise ValueError("A bracket needs at least 2 entries")
    if formats:
        for size, adv in formats:
            if adv >= size:
                raise ValueError("A match must send fewer entries forward than it holds")
        return list(formats)                 # capacity is checked in build()
    k = math.ceil(math.log2(n))
    return [(2, 1)] * k


def auto_formats(n, style="h2h"):
    """style: h2h (all 1v1), triple (all triple threats, pick one), triple_first (triple threats in round 1, then 1v1)."""
    if style == "triple":
        return [(3, 1)] * max(1, math.ceil(math.log(n, 3) - 1e-9))
    if style == "triple_first":
        # round 1 triple threats, the rest head-to-head; choose rest so capacity >= n with fewest byes
        best = None
        for rest in range(0, 12):
            cap = 3 * 2 ** rest
            if cap >= n:
                best = rest
                break
        return [(3, 1)] + [(2, 1)] * best
    if style == "rank2":
        # round 1 triple threats where the top two go through, then head-to-head
        rest = 1
        while 3 * 2 ** (rest - 1) < n:
            rest += 1
        return [(3, 2)] + [(2, 1)] * rest
    return plan_rounds(n)


def _capacities(formats):
    """Slots per round, computed backwards from a single champion."""
    caps = [0] * len(formats)
    out_slots = 1
    for r in range(len(formats) - 1, -1, -1):
        size, adv = formats[r]
        if out_slots % adv:
            raise ValueError(f"Round {r + 1}: {out_slots} places to fill is not a multiple of {adv} advancing")
        matches = out_slots // adv
        caps[r] = matches * size
        out_slots = caps[r]
    return caps


def seed_order(formats):
    """Seeds (1 = strongest) for every round-1 slot, in slot order. Strong seeds meet the weakest seeds/byes."""
    rounds = len(formats)
    # start with the final's slots
    size, adv = formats[-1]
    order = list(range(1, size + 1))  # seeds in the final's slots
    for r in range(rounds - 2, -1, -1):
        size, adv = formats[r]
        # each group of `adv` consecutive slots in `order` is fed by one match of round r
        groups = [order[i:i + adv] for i in range(0, len(order), adv)]
        L = len(order)
        T = len(groups) * size
        new = list(range(T, L, -1))         # weakest first
        extra = [[] for _ in groups]
        by_strength = sorted(range(len(groups)), key=lambda g: min(groups[g]))
        i = 0
        while new:
            g = by_strength[i % len(groups)]
            extra[g].append(new.pop(0))
            i += 1
        order = [s for g, grp in enumerate(groups) for s in grp + sorted(extra[g])]
    return order


def build(entry_ids, formats=None, style="h2h", rule_for_rank="pick_one"):
    """Automatic bracket for the entries, in seed order (first = top seed). Byes go to the top seeds."""
    n = len(entry_ids)
    formats = formats or auto_formats(n, style)
    caps = _capacities(formats)
    if caps[0] < n:
        raise ValueError(f"This structure holds {caps[0]} entries but there are {n}. Add a round.")
    order = seed_order(formats)
    rounds = []
    for r, (size, adv) in enumerate(formats):
        nm = caps[r] // size
        rounds.append(dict(name=_round_name(r, len(formats), size), size=size, advance=adv,
                           rule="pick_one" if adv == 1 else "rank", matches=[]))
        for m in range(nm):
            mid = f"r{r}m{m}"
            if r == 0:
                slots = []
                for s in order[m * size:(m + 1) * size]:
                    slots.append({"entry": entry_ids[s - 1]} if s <= n else {"bye": True})
            else:
                slots = [None] * size
            rounds[r]["matches"].append(dict(id=mid, slots=slots))
    # wire places into the next round: match j of round r feeds slots j*adv .. j*adv+adv-1 of round r+1
    for r in range(len(formats) - 1):
        size_next = formats[r + 1][0]
        adv = formats[r][1]
        flat = []
        for j, m in enumerate(rounds[r]["matches"]):
            for p in range(adv):
                flat.append({"from": m["id"], "place": p + 1})
        for k, src in enumerate(flat):
            rounds[r + 1]["matches"][k // size_next]["slots"][k % size_next] = src
    b = dict(rounds=rounds)
    _collapse_double_byes(b)
    return b


def _collapse_double_byes(b):
    """A match with no entries at all is impossible to play: replace slots it feeds with byes and drop nothing else."""
    changed = True
    while changed:
        changed = False
        for r, rd in enumerate(b["rounds"][:-1]):
            for m in rd["matches"]:
                if all("bye" in s for s in m["slots"]):
                    for rd2 in b["rounds"][r + 1:]:
                        for m2 in rd2["matches"]:
                            for i, s in enumerate(m2["slots"]):
                                if s.get("from") == m["id"]:
                                    m2["slots"][i] = {"bye": True}
                                    changed = True
                    m["slots"] = [{"bye": True} for _ in m["slots"]]


# ------------------------------------------------------------------ inspection
def matches(b):
    for r, rd in enumerate(b["rounds"]):
        for m in rd["matches"]:
            yield r, rd, m


def match_index(b):
    return {m["id"]: (r, rd, m) for r, rd, m in matches(b)}


def entries_in(b):
    out = []
    for _, _, m in matches(b):
        out += [s["entry"] for s in m["slots"] if "entry" in s]
    return out


def validate(b):
    """List of plain-language problems. Empty list = bracket can be published."""
    probs = []
    idx = match_index(b)
    used_places = {}
    if not b.get("rounds"):
        return ["The bracket is empty."]
    last = b["rounds"][-1]
    if len(last["matches"]) != 1:
        probs.append("The last round must have exactly one match (the final).")
    if last["matches"] and last["matches"][0] and b["rounds"][-1]["advance"] != 1:
        probs.append("The final must have a single winner.")
    seen = {}
    for r, rd, m in matches(b):
        if len(m["slots"]) not in (2, 3):
            probs.append(f"{m['id']}: a match needs 2 or 3 places.")
        if rd["advance"] >= len(m["slots"]):
            probs.append(f"{rd['name']}: more entries advance than play.")
        for s in m["slots"]:
            if s is None:
                probs.append(f"{m['id']}: an empty place (use a bye instead).")
            elif "entry" in s:
                if s["entry"] in seen:
                    probs.append(f"Entry {s['entry']} appears twice ({seen[s['entry']]} and {m['id']}).")
                seen[s["entry"]] = m["id"]
            elif "from" in s:
                src = idx.get(s["from"])
                if not src:
                    probs.append(f"{m['id']}: comes from a match that does not exist ({s['from']}).")
                    continue
                if src[0] >= r:
                    probs.append(f"{m['id']}: comes from a match in the same or a later round.")
                key = (s["from"], s.get("place", 1))
                if key in used_places:
                    probs.append(f"The winner of {s['from']} goes to two places.")
                used_places[key] = m["id"]
                if s.get("place", 1) > idx[s["from"]][1]["advance"]:
                    probs.append(f"{m['id']}: place {s.get('place')} of {s['from']} does not advance.")
    # every advancing place of every non-final match must go somewhere
    for r, rd, m in matches(b):
        if r == len(b["rounds"]) - 1:
            continue
        for p in range(1, rd["advance"] + 1):
            if (m["id"], p) not in used_places and not all("bye" in s for s in m["slots"]):
                probs.append(f"The {'winner' if p == 1 else 'runner-up'} of {m['id']} does not go anywhere.")
    if len(seen) < 2:
        probs.append("Add at least 2 entries.")
    return probs


# ------------------------------------------------------------------ play
def resolve(b, picks):
    """State of every match for one participant.
    Returns {match_id: dict(entrants=[...], state='auto'|'open'|'waiting'|'decided', ranking=[...])}"""
    st = {}
    for r, rd, m in matches(b):
        ent, waiting = [], False
        for s in m["slots"]:
            if s is None or "bye" in s:
                continue
            if "entry" in s:
                ent.append(s["entry"])
                continue
            src = st.get(s["from"])
            if not src or src["state"] in ("waiting", "open"):
                waiting = True
                continue
            pl = s.get("place", 1)
            if len(src["ranking"]) >= pl:
                ent.append(src["ranking"][pl - 1])
        adv = rd["advance"]
        if waiting:
            st[m["id"]] = dict(entrants=ent, state="waiting", ranking=[])
        elif len(ent) <= adv:
            st[m["id"]] = dict(entrants=ent, state="auto", ranking=list(ent))     # bye: walks through
        else:
            p = picks.get(m["id"])
            if p and sorted(p["entrants"]) == sorted(ent) and len(p["ranking"]) >= adv and set(p["ranking"]) <= set(ent):
                st[m["id"]] = dict(entrants=ent, state="decided", ranking=list(p["ranking"][:adv]))
            else:
                st[m["id"]] = dict(entrants=ent, state="open", ranking=[])
    return st


def next_open(b, picks):
    st = resolve(b, picks)
    for _, _, m in matches(b):
        if st[m["id"]]["state"] == "open":
            return m["id"], st[m["id"]]
    return None, None


def champion(b, picks):
    st = resolve(b, picks)
    final = b["rounds"][-1]["matches"][0]["id"]
    s = st[final]
    return s["ranking"][0] if s["state"] in ("decided", "auto") and s["ranking"] else None


def progress(b, picks):
    """(decided, total playable) — playable counts only matches that need a choice for this participant so far,
    estimated for later rounds from the bracket shape."""
    st = resolve(b, picks)
    decided = sum(1 for v in st.values() if v["state"] == "decided")
    total = 0
    for r, rd, m in matches(b):
        v = st[m["id"]]
        if v["state"] == "auto":
            continue
        if v["state"] == "waiting":
            # will it need a pick? count real slots that can still be filled
            filled = sum(1 for s in m["slots"] if s and "bye" not in s)
            if filled <= rd["advance"]:
                continue
        total += 1
    return decided, total


def stale_picks(b, picks):
    """Picks that no longer match the bracket after an earlier change (to be cleared)."""
    st = resolve(b, picks)
    return [mid for mid, p in picks.items() if mid in st and st[mid]["state"] != "decided"]


def apply_pick(b, picks, match_id, ranking):
    """Record a pick and clear later picks it invalidates. Returns (new_picks, cleared_match_ids)."""
    st = resolve(b, picks)
    s = st.get(match_id)
    if not s:
        raise ValueError("Unknown match")
    if s["state"] in ("waiting", "auto"):
        raise ValueError("This match is not ready")
    adv = match_index(b)[match_id][1]["advance"]
    if len(ranking) < adv or not set(ranking) <= set(s["entrants"]) or len(set(ranking)) != len(ranking):
        raise ValueError("Pick does not match the entries in this match")
    new = dict(picks)
    new[match_id] = dict(ranking=list(ranking[:adv]), entrants=list(s["entrants"]))
    cleared = []
    while True:
        bad = [m for m in stale_picks(b, new) if m != match_id]
        if not bad:
            break
        for m in bad:
            new.pop(m)
            cleared.append(m)
    return new, cleared


def preview_change(b, picks, match_id, ranking):
    """How many later picks a change would clear (for the 'this changes 3 later matchups' warning)."""
    _, cleared = apply_pick(b, picks, match_id, ranking)
    return cleared


# ------------------------------------------------------------------ manual edits
def set_slot(b, match_id, slot_idx, slot):
    _, _, m = match_index(b)[match_id]
    m["slots"][slot_idx] = slot
    return b


def swap_slots(b, a, b2):
    """a and b2 are (match_id, slot_idx)."""
    idx = match_index(b)
    ma, mb = idx[a[0]][2], idx[b2[0]][2]
    ma["slots"][a[1]], mb["slots"][b2[1]] = mb["slots"][b2[1]], ma["slots"][a[1]]
    return b


def reseed(b, entry_ids):
    """Rebuild with a new seed order, keeping the round formats."""
    fm = [(rd["size"], rd["advance"]) for rd in b["rounds"]]
    return build(entry_ids, formats=fm)


def random_play(b, rng=None):
    """A random full play-through (testing, previews)."""
    rng = rng or random.Random(1)
    picks = {}
    for _ in range(10000):
        mid, s = next_open(b, picks)
        if not mid:
            break
        adv = match_index(b)[mid][1]["advance"]
        ranking = rng.sample(s["entrants"], adv)
        picks, _ = apply_pick(b, picks, mid, ranking)
    return picks
