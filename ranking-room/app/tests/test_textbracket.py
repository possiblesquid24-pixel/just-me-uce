import sys; import os; sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from rr import textbracket as T, bracket as B
USER = """PLAY-IN ROUND
P1: Kate Saylor vs Ditria Rose  -> ?
P2: Holly vs Phoebe             -> ?
P3: Neveah vs Eden              -> ?
P4: Julie vs Sinthia Bee        -> ?
P5: Jenna vs Bailey             -> ?
P6: Maci H vs Skylar            -> ?
P7: Briley vs Cruel Jewel       -> ?

ROUND OF 16
M1: Raisa       vs W(P1)  -> ?
M2: Izzy        vs W(P2)  -> ?
M3: Katie A     vs W(P3)  -> ?
M4: Lexi 2      vs W(P4)  -> ?
M5: Elizabeth A vs W(P5)  -> ?
M6: BK          vs W(P6)  -> ?
M7: Bella       vs W(P7)  -> ?
M8: Joanna      vs Olivia -> ?

QUARTERFINALS
QF1: W(M1) vs W(M2) -> ?
QF2: W(M3) vs W(M4) -> ?
QF3: W(M5) vs W(M6) -> ?
QF4: W(M7) vs W(M8) -> ?

SEMIFINALS
SF1: W(QF1) vs W(QF2) -> ?
SF2: W(QF3) vs W(QF4) -> ?

FINAL: W(SF1) vs W(SF2) -> ?

CHAMPION: ?

STATS
BK: 15x thiccest champ
"""
ok = 0
def check(c, msg):
    global ok
    assert c, msg; ok += 1
p = T.parse(USER)
check(len(p["names"]) == 23, p["names"])
check([r["name"] for r in p["rounds"]] == ["Play-in Round", "Round of 16", "Quarterfinals", "Semifinals", "Final"], [r["name"] for r in p["rounds"]])
check(p["stats"] == {"BK": ["15x thiccest champ"]}, p["stats"])
ids = {n: i + 1 for i, n in enumerate(p["names"])}
b = T.to_bracket(p, lambda n: ids[n])
check(B.validate(b) == [], B.validate(b))
check(b["rounds"][1]["matches"][0]["slots"] == [{"entry": ids["Raisa"]}, {"from": "r0m0", "place": 1}], b["rounds"][1]["matches"][0])
check(b["rounds"][0]["matches"][0]["label"] == "P1", "label")
# full random plays all the way
import random
for seed in range(20):
    picks = B.random_play(b, random.Random(seed))
    check(B.champion(b, picks) is not None, "champion")
    d, t = B.progress(b, picks); check(d == t == 22, (d, t))
# round-trip through to_text
txt = T.to_text(b, lambda e: p["names"][e - 1], "Thiccest")
p2 = T.parse(txt); check(p2["title"] == "Thiccest" and p2["names"] == p["names"], txt)
# auto-built brackets round-trip too, incl. byes and triple threats
for n in range(2, 30):
    for st in ("h2h", "triple", "triple_first", "rank2"):
        bb = B.build(list(range(1, n + 1)), style=st)
        t = T.to_text(bb, lambda e: f"Person {e}")
        pp = T.parse(t)
        b2 = T.to_bracket(pp, lambda nm: int(nm.split()[1]))
        check(B.validate(b2) == [], (n, st, B.validate(b2), t))
        check(sorted(pp["names"]) == sorted(f"Person {i}" for i in range(1, n + 1)), (n, st))
# errors are friendly
def err(text, frag):
    try: T.parse(text); check(False, "no error for " + text)
    except T.BracketTextError as e:
        check(any(frag in x for x in e.problems), (frag, e.problems))
err("M1: A vs B\nM2: C vs D\nFINAL: W(M1) vs W(M9)", "no match called M9")
err("M1: A vs B\nM2: C vs D\nFINAL: W(M1) vs C", "already in the bracket")
err("M1: A vs B\nM2: C vs D\nM3: E vs F\nFINAL: W(M1) vs W(M2)", "doesn't go anywhere")
err("M1: A vs B\nM1: C vs D\nFINAL: W(M1) vs W(M1)", "used twice")
err("M1: A vs B\nM2: C vs D\nFINAL: W(M1) vs W(M2)\nSTATS\nZed: 3x", "not in the bracket")
err("hello there", "No matches")
# triple threat, BYE, labels without colon, AI-style markdown
t3 = """**Round 1**
- M1: A vs B vs C
- M2: D vs E vs BYE
## Final
F: W(M1) vs W(M2)"""
b3 = T.to_bracket(T.parse(t3), lambda n: ord(n) - 64)
check(B.validate(b3) == [], B.validate(b3))
check(b3["rounds"][0]["size"] == 3, "triple")
# top-2 advance
t4 = "M1: A vs B vs C\nM2: D vs E vs F\nSEMIS\nS1: W(M1) vs 2nd(M2)\nS2: W(M2) vs 2nd(M1)\nFINAL: W(S1) vs W(S2)"
b4 = T.to_bracket(T.parse(t4), lambda n: ord(n) - 64)
check(B.validate(b4) == [] and b4["rounds"][0]["advance"] == 2, B.validate(b4))
check(B.champion(b4, B.random_play(b4)) is not None, "rank2 champion")
print("text bracket checks passed:", ok)
