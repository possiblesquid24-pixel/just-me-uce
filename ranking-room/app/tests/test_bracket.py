import random, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from rr import bracket as B


def check_full(b, n, rng):
    assert B.validate(b) == [], B.validate(b)
    assert sorted(B.entries_in(b)) == list(range(1, n + 1))
    picks = B.random_play(b, rng)
    champ = B.champion(b, picks)
    assert champ in range(1, n + 1), (n, champ)
    assert B.next_open(b, picks) == (None, None)
    d, t = B.progress(b, picks)
    assert d == t, (n, d, t)
    return picks


def test_h2h_all_sizes():
    rng = random.Random(7)
    for n in range(2, 131):
        b = B.build(list(range(1, n + 1)))
        P = 2 ** (n - 1).bit_length()
        byes = sum(1 for _, _, m in B.matches(b) for s in m["slots"] if "bye" in s)
        assert byes == P - n, (n, byes)
        # top seeds get the byes
        r1 = b["rounds"][0]["matches"]
        bye_partners = sorted(s2["entry"] for m in r1 if any("bye" in s for s in m["slots"])
                              for s2 in m["slots"] if "entry" in s2)
        assert bye_partners == list(range(1, P - n + 1)), (n, bye_partners)
        picks = check_full(b, n, rng)
        # number of real choices = n - 1
        assert len(picks) == n - 1, (n, len(picks))


def test_seed_1_meets_seed_2_only_in_final():
    b = B.build(list(range(1, 17)))
    picks = {}
    while True:
        mid, s = B.next_open(b, picks)
        if not mid:
            break
        picks, _ = B.apply_pick(b, picks, mid, [min(s["entrants"])])   # favourites always win
    st = B.resolve(b, picks)
    final = b["rounds"][-1]["matches"][0]["id"]
    assert sorted(st[final]["entrants"]) == [1, 2]
    semis = [st[m["id"]]["entrants"] for m in b["rounds"][-2]["matches"]]
    assert sorted(map(sorted, semis)) == [[1, 4], [2, 3]]


def test_triple_threats():
    rng = random.Random(3)
    for style in ("triple", "triple_first"):
        for n in range(3, 101):
            b = B.build(list(range(1, n + 1)), style=style)
            check_full(b, n, rng)


def test_rank_top_two():
    rng = random.Random(5)
    for n in (6, 7, 9, 12, 13, 18):
        # round 1 triple threats where the top two advance, then head-to-head
        caps_needed = n
        for rest in range(1, 8):
            fm = [(3, 2)] + [(2, 1)] * rest
            try:
                cap = B._capacities(fm)[0]
            except ValueError:
                continue
            if cap >= n:
                break
        b = B.build(list(range(1, n + 1)), formats=fm)
        check_full(b, n, rng)


def test_undo_and_edit_cascade():
    b = B.build(list(range(1, 9)))
    picks = B.random_play(b, random.Random(1))
    champ = B.champion(b, picks)
    # change the first-round match that the champion won
    st = B.resolve(b, picks)
    m0 = next(m["id"] for m in b["rounds"][0]["matches"] if champ in st[m["id"]]["entrants"])
    other = next(e for e in st[m0]["entrants"] if e != champ)
    cleared = B.preview_change(b, picks, m0, [other])
    assert len(cleared) == 2          # their quarter... semi and final
    new, cl = B.apply_pick(b, picks, m0, [other])
    assert set(cl) == set(cleared)
    assert B.champion(b, new) is None
    assert B.next_open(b, new)[0] is not None
    # undo = remove last pick
    new2 = dict(picks)
    new2.pop(b["rounds"][-1]["matches"][0]["id"])
    assert B.champion(b, new2) is None


def test_validation_messages():
    b = B.build([1, 2, 3, 4])
    B.set_slot(b, "r0m0", 0, {"entry": 4})       # duplicate
    assert any("twice" in p for p in B.validate(b))
    b = B.build([1, 2, 3, 4, 5])
    B.swap_slots(b, ("r0m0", 1), ("r0m1", 0))   # manual reposition stays valid
    assert B.validate(b) == []
    check_full(b, 5, random.Random(2))


def test_odd_examples_from_brief():
    for n in (7, 13, 37, 64, 91, 94, 100):
        b = B.build(list(range(1, n + 1)))
        check_full(b, n, random.Random(n))


if __name__ == "__main__":
    import inspect
    for name, f in list(globals().items()):
        if name.startswith("test_") and inspect.isfunction(f):
            f()
            print("PASS", name)
