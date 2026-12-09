"""Optional local AI (Ollama on this PC) that turns a plain description into the bracket text format.
Nothing leaves the computer: only http://127.0.0.1 is ever called. The result is always shown to the organizer
to check before anything is built, and the strict text format is still the reliable path."""
import json, os, re, shutil, subprocess, sys, threading, time, urllib.request
from . import config, textbracket as T
from .config import log

URL = "http://127.0.0.1:11434"
PREFERRED = ("qwen2.5:7b", "qwen2.5:3b", "llama3.1:8b", "llama3.2:3b", "qwen2.5", "llama3.2", "llama3.1", "gemma2", "mistral", "phi3.5")
IS_WIN = sys.platform == "win32"
_st = {"proc": None, "checked": 0, "res": None}
_lock = threading.Lock()


def _tags(timeout=2):
    j = json.loads(urllib.request.urlopen(URL + "/api/tags", timeout=timeout).read())
    return [m["name"] for m in j.get("models", [])]


def _pick(models):
    for pref in PREFERRED:
        for m in models:
            if m == pref or m.startswith(pref + ":") or (":" not in pref and m.startswith(pref)):
                return m
    return models[0] if models else None


def _exes():
    out = []
    if IS_WIN:
        la = os.environ.get("LOCALAPPDATA", "")
        out += [p for p in (os.path.join(la, "Programs", "Ollama", "ollama.exe"), r"C:\Program Files\Ollama\ollama.exe") if os.path.isfile(p)]
    w = shutil.which("ollama")
    if w and w not in out:
        out.append(w)
    return out


def status(force=False, start=False):
    """dict(available, model, why). start=True also tries to start an installed Ollama that isn't running."""
    with _lock:
        if not force and _st["res"] and time.time() - _st["checked"] < 15 and (_st["res"]["available"] or not start):
            return _st["res"]
        _st["checked"] = time.time()
        res = None
        try:
            models = _tags()
            res = dict(available=bool(models), model=_pick(models),
                       why="" if models else "Ollama is running but has no model. In a command window run:  ollama pull qwen2.5:3b")
        except Exception:
            if start:
                for exe in _exes():
                    try:
                        env = dict(os.environ, OLLAMA_HOST="127.0.0.1:11434")
                        kw = {"creationflags": 0x08000000} if IS_WIN else {}
                        _st["proc"] = subprocess.Popen([exe, "serve"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
                    except Exception:
                        continue
                    for _ in range(30):
                        try:
                            models = _tags()
                            res = dict(available=bool(models), model=_pick(models), why="" if models else "Ollama has no model. Run:  ollama pull qwen2.5:3b")
                            break
                        except Exception:
                            time.sleep(0.5)
                    if res:
                        break
        if not res:
            res = dict(available=False, model=None,
                       why="Ollama isn't running on this PC. Open the Ollama app and try again — or skip the AI and type the bracket in the format shown.")
        _st["res"] = res
        return res


def stop():
    p = _st.get("proc")
    if p:
        try:
            p.kill()
        except Exception:
            pass


SYSTEM = """You convert a tournament description into a bracket written in a strict text format. Output ONLY the bracket text, nothing else, no explanations, no markdown fences.

FORMAT RULES
- Write "TITLE: <name>" as the first line ONLY if the description gives the competition a name. Otherwise leave it out.
- A round heading is a line on its own, e.g. PLAY-IN ROUND, ROUND 1, ROUND OF 16, QUARTERFINALS, SEMIFINALS.
- Each match is one line:  LABEL: Name vs Name -> ?
  A triple threat is:      LABEL: Name vs Name vs Name -> ?
- Labels are short and unique: P1, P2 for play-ins; M1, M2 for a main round; QF1 for quarterfinals; SF1 for semifinals.
- W(LABEL) means the winner of that earlier match. Every winner except the final's must be used exactly once in a later round.
- After "->" always write just "?".
- BYE means an empty spot.
- Each person's name appears exactly once, in the first round they play. Later rounds only use W(...).
- If the description does not say who meets who in a later round, pair them in order: W(first) vs W(second), W(third) vs W(fourth).
- The last line before CHAMPION is:  FINAL: W(..) vs W(..) -> ?
- End with:  CHAMPION: ?
- Only if the description gives stats or titles for people, add at the end a line STATS then one line per person:  Name: stat  (the stat belongs to the person it is said about).
- Use only the people in the description, spelled exactly as given. The examples below use made-up people: never copy them."""

EXAMPLES = [
    ("Example Cup. Play-in: Ann vs Bea and Cat vs Dee. Eve plays the winner of the first play-in and Fay plays the winner of the second one. Then the final. Fay is a 2x champ.",
     """TITLE: Example Cup

PLAY-IN ROUND
P1: Ann vs Bea -> ?
P2: Cat vs Dee -> ?

SEMIFINALS
SF1: Eve vs W(P1) -> ?
SF2: Fay vs W(P2) -> ?

FINAL: W(SF1) vs W(SF2) -> ?

CHAMPION: ?

STATS
Fay: 2x champ"""),
    ("round one is Gus vs Hal, Ivy vs Jo, Kit vs Lee and Mo vs Ned then semis and final",
     """ROUND 1
M1: Gus vs Hal -> ?
M2: Ivy vs Jo -> ?
M3: Kit vs Lee -> ?
M4: Mo vs Ned -> ?

SEMIFINALS
SF1: W(M1) vs W(M2) -> ?
SF2: W(M3) vs W(M4) -> ?

FINAL: W(SF1) vs W(SF2) -> ?

CHAMPION: ?"""),
]


def _chat(messages, timeout=240):
    st = status(start=True)
    if not st["available"]:
        raise RuntimeError(st["why"])
    body = json.dumps(dict(model=st["model"], messages=messages, stream=False, keep_alive="10m",
                           options=dict(temperature=0.1, seed=7, num_predict=1800, num_ctx=6144))).encode()
    req = urllib.request.Request(URL + "/api/chat", data=body, headers={"Content-Type": "application/json"})
    out = json.loads(urllib.request.urlopen(req, timeout=timeout).read())["message"]["content"]
    return out.strip(), st["model"]


def _strip(text):
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else ""
    if t.endswith("```"):
        t = t.rsplit("```", 1)[0]
    return t.strip()


def _norm(x):
    return " ".join(re.sub(r"[^\w ]", " ", x.lower()).split())


def review(text, description):
    """Catch the mistakes small models make, against what the organizer actually wrote.
    Returns (text, notes): a fixed-up text and plain-language notes for things to double-check."""
    notes = []
    d = _norm(description)
    try:
        p = T.parse(text)
    except T.BracketTextError:
        return text, notes
    lines = text.splitlines()
    # a title that isn't in the description was made up (or copied from an example): drop it
    if p["title"] and _norm(p["title"]) not in d:
        lines = [l for l in lines if not re.match(r"^\s*title\s*:", l, re.I)]
        notes.append(f"Removed the title “{p['title']}” (it isn't in your description).")
    # names that aren't in the description
    missing = [n for n in p["names"] if _norm(n) and _norm(n) not in d]
    if missing:
        notes.append("Check these names — they aren't in your description: " + ", ".join(missing[:8]))
    # stats given to the wrong person: give each stat to the name said just before it
    text2 = "\n".join(lines)
    for who, stats in p["stats"].items():
        for st in stats:
            pos = d.find(_norm(st)[:24])
            if pos < 0:
                notes.append(f"Check the stat “{who}: {st}” — it isn't in your description.")
                continue
            best, best_at = None, -1
            for n in p["names"]:
                k = _norm(n)
                at = d.rfind(k, 0, pos)
                if at > best_at:
                    best, best_at = n, at
            if best and _norm(best) != _norm(who):
                text2 = re.sub(r"(?im)^\s*" + re.escape(who) + r"\s*:\s*" + re.escape(st) + r"\s*$", f"{best}: {st}", text2)
                notes.append(f"Moved the stat “{st}” to {best} (that's who your description says it's about).")
    # later rounds the description didn't spell out: say how the AI paired them
    for r in p["rounds"][1:-1]:
        refs = [[s.get("from_label") for s in m["slots"]] for m in r["matches"]]
        if all(all(refs_m) for refs_m in refs) and len(refs) > 1:
            flat = [x for m in refs for x in m]
            prev = [_m["label"].upper() for rr in p["rounds"] for _m in rr["matches"] if any(_m["label"].upper() == f for f in flat)]
            if flat != prev and not any(_norm(m["label"]) in d for m in r["matches"]):
                notes.append(f"Check the {r['name']}: the AI paired " + ", ".join(" vs ".join(f"W({x})" for x in m) for m in refs) + ".")
    text2 = re.sub(r"\n\s*STATS\s*$", "", text2.strip())
    return text2, notes


def to_bracket_text(description):
    """Returns dict(text, model, problems, notes). problems = what the parser still objects to (empty = ready to build).
    notes = automatic fixes and things to double-check."""
    msgs = [dict(role="system", content=SYSTEM)]
    for q, a in EXAMPLES:
        msgs += [dict(role="user", content=q), dict(role="assistant", content=a)]
    msgs.append(dict(role="user", content=description.strip()[:6000]))
    text, model = _chat(msgs)
    text = _strip(text)
    try:
        T.parse(text)
    except T.BracketTextError as e:
        # one repair round: show the model its mistakes
        try:
            msgs += [dict(role="assistant", content=text),
                     dict(role="user", content="Fix these problems and output the whole corrected bracket only:\n- " + "\n- ".join(e.problems[:8]))]
            text = _strip(_chat(msgs)[0])
        except Exception as ex:
            log.warning("AI repair failed: %s", ex)
    text, notes = review(text, description)
    try:
        T.parse(text)
        problems = []
    except T.BracketTextError as e:
        problems = e.problems
    return dict(text=text, model=model, problems=problems, notes=notes)
