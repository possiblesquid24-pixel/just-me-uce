"""60 participants voting at the same time across 3 competitions of odd sizes and formats,
plus security checks. Run against a running server (organizer 8770, participant 8771)."""
import json, random, threading, time, urllib.request, urllib.error, uuid
import os
ORG, PART = os.environ.get("ORG", "http://127.0.0.1:8770"), os.environ.get("PART", "http://127.0.0.1:8771")
fails = []


def call(base, path, body=None, method=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method or ("POST" if data is not None else "GET"),
                                 headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            t = r.read()
            return r.status, (json.loads(t) if t[:1] in b"{[" else t)
    except urllib.error.HTTPError as e:
        t = e.read()
        return e.code, (json.loads(t) if t[:1] in b"{[" else t)


def ok(c, msg):
    print(("PASS " if c else "FAIL ") + msg)
    if not c:
        fails.append(msg)


# ---- setup: entries (text-only) and 3 competitions
ids = []
for i in range(13):
    s, e = call(ORG, "/api/entries", {"name": f"Stress {i+1}"})
    ids.append(e["id"])
comps = []
for name, n, style in (("Stress H2H 13", 13, "h2h"), ("Stress Triple 10", 10, "triple"), ("Stress Top-2 7", 7, "rank2")):
    s, c = call(ORG, "/api/competitions", {"name": name})
    call(ORG, f"/api/competitions/{c['id']}/entries", {"entry_ids": ids[:n]}, "PUT")
    s, c = call(ORG, f"/api/competitions/{c['id']}/bracket/build", {"style": style})
    ok(not c["problems"], f"{name}: bracket valid ({style})")
    s, r = call(ORG, f"/api/competitions/{c['id']}/publish", {})
    ok(s == 200, f"{name}: published")
    comps.append(c["id"])
s, r = call(ORG, "/api/participants", {"count": 60})
ok(r["created"] == 60, "60 links created")
ps = [p for p in call(ORG, "/api/participants")[1]["participants"] if p["status"] == "invited"][-60:]
tokens = [p["link"].rsplit("/", 1)[1] for p in ps]


def play(k, tok):
    hdr = {"cf-connecting-ip": f"10.0.{k // 250}.{k % 250}"}
    P = lambda path, body=None: call(PART, f"/api/i/{tok}{path}", body, headers=hdr)
    s, me = P("/register", {"name": f"Voter {k}", "telegram": "N/A" if k % 3 else f"voter_{k}", "no_telegram": bool(k % 3), "age_ok": True, "website": ""})
    if s != 200:
        fails.append(f"register {k}: {s} {me}")
        return
    rnd = random.Random(k)
    for cid in comps:
        s, st = P(f"/c/{cid}")
        steps = 0
        while st.get("current") and steps < 40:
            steps += 1
            m = st["current"]
            ents = [e["id"] for e in m["entrants"]]
            rnd.shuffle(ents)
            body = {"match_id": m["id"], "ranking": ents[:m["advance"]], "client_id": uuid.uuid4().hex, "decided_ms": 1500}
            s, st = P(f"/c/{cid}/pick", body)
            if s != 200:
                fails.append(f"pick {k}: {s} {st}")
                return
            if rnd.random() < 0.15:                      # network retry: same client_id sent twice
                s2, st2 = P(f"/c/{cid}/pick", body)
                if s2 != 200:
                    fails.append(f"dup pick {k}: {s2}")
            if rnd.random() < 0.1:                       # change of mind
                s, st = P(f"/c/{cid}/undo", {})
        if k % 4 != 0:                                   # every 4th person leaves one unsubmitted
            s, r = P(f"/c/{cid}/submit", {})
            if s != 200:
                fails.append(f"submit {k} comp {cid}: {s} {r}")


t0 = time.time()
th = [threading.Thread(target=play, args=(k, t)) for k, t in enumerate(tokens)]
[t.start() for t in th]
[t.join() for t in th]
dt = time.time() - t0
ok(not fails, f"60 people voted at once in {dt:.1f}s, no errors" + (f" ({len(fails)}: {fails[:3]})" if fails else ""))

for cid in comps:
    s, r = call(ORG, f"/api/results/{cid}")
    sub = sum(1 for x in r["rows"] if x["state"] == "submitted")
    champs = sum(c["votes"] for c in r["champions"])
    ok(sub == 45 and champs == 45, f"comp {cid}: 45 submitted, champion votes add up ({sub}, {champs})")
    s, csv = call(ORG, f"/api/results/{cid}/csv")
    ok(s == 200 and b"Voter 1" in csv, f"comp {cid}: CSV ok ({len(csv)} bytes)")

# ---- security
s, r = call(ORG, "/api/status", headers={"cf-ray": "abc"})
ok(s == 403, "organizer API refuses requests that came through the public tunnel")
s, r = call(PART, "/api/status")
ok(s == 404, "organizer API not reachable on the participant port")
ip = {"cf-connecting-ip": "203.0.113.9"}
codes = [call(PART, f"/api/i/{'x' * 22}{i:02d}/me", headers=ip)[0] for i in range(30)]
ok(codes[0] == 404 and codes[-1] == 429, f"link guessing gets locked out (first {codes[0]}, last {codes[-1]})")
s, r = call(PART, f"/api/i/{tokens[1]}/me", headers={"cf-connecting-ip": "203.0.113.10"})
ok(s == 200, "other people unaffected by someone else's lockout")
pid = ps[1]["id"]
call(ORG, f"/api/participants/{pid}/revoke", {})
s, r = call(PART, f"/api/i/{tokens[1]}/me", headers={"cf-connecting-ip": "203.0.113.11"})
ok(s == 410, "turned-off link refused")
call(ORG, f"/api/participants/{pid}/restore", {})
s, r = call(PART, f"/api/i/{tokens[1]}/me", headers={"cf-connecting-ip": "203.0.113.11"})
ok(s == 200, "restored link works again")
s, n = call(ORG, f"/api/participants/{pid}/replace", {})
s1, _ = call(PART, f"/api/i/{tokens[1]}/me", headers={"cf-connecting-ip": "203.0.113.12"})
newtok = n["link"].rsplit("/", 1)[1]
s2, me = call(PART, f"/api/i/{newtok}/me", headers={"cf-connecting-ip": "203.0.113.12"})
ok(s1 == 404 and s2 == 200 and me.get("completed") == 3, "replaced link: old stops, new keeps progress")
s, r = call(PART, f"/api/i/{tokens[2]}/register", {"name": "Bot", "telegram": "", "no_telegram": True, "website": "http://spam"},
            headers={"cf-connecting-ip": "203.0.113.13"})
ok(s >= 400, f"honeypot blocks bots ({s})")
s, r = call(PART, f"/api/i/{tokens[3]}/register", {"name": "X", "telegram": "a b!", "no_telegram": False, "website": ""},
            headers={"cf-connecting-ip": "203.0.113.14"})
ok(s == 400, "bad Telegram username rejected with a message: " + str(r.get("detail") if isinstance(r, dict) else r)[:60])
s, r = call(ORG, f"/api/competitions/{comps[0]}/unpublish", {})
ok(s == 409, "can't unpublish after people voted")
s, r = call(ORG, f"/api/competitions/{comps[0]}/close", {})
s, r = call(PART, f"/api/i/{tokens[0]}/c/{comps[0]}/undo", {}, headers={"cf-connecting-ip": "203.0.113.15"})
ok(s == 409, "closed competition refuses changes")
print("\nALL PASS" if not fails else f"\n{len(fails)} FAILED")
