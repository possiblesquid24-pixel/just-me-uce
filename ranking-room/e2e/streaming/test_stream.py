import os, sys, threading, http.server, re, time, subprocess, json, urllib.request
os.environ["RR_ROOT"] = "/tmp/claude-0/s/256216216335/scratchpad/ms/root"
sys.path.insert(0, "/home/user/rankroom/app")
from rr import db, mega
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
db.init()
plain = open("/home/user/work/rrtest/clips/big_tall.mp4", "rb").read()
k32 = os.urandom(32); aes, iv = mega.file_key_parts(k32)
enc = Cipher(algorithms.AES(aes), modes.CTR(iv)).encryptor().update(plain)
hits = []
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        m = re.match(r"/f/(\d+)-(\d+)$", self.path); a, b = (int(m.group(1)), int(m.group(2))) if m else (0, len(enc) - 1)
        hits.append((a, b)); body = enc[a:b + 1]
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 8799), H).serve_forever, daemon=True).start()
urllib.request.install_opener(urllib.request.build_opener(urllib.request.ProxyHandler({})))
mega._urls["H1"] = ("http://127.0.0.1:8799/f", len(enc), time.time() + 1e9)
now = time.time()
mid = db.x("INSERT INTO media(source_id,kind,mega_handle,mega_key,name,size_bytes,status,created_at,updated_at) VALUES(0,'video','H1',?,'long.mp4',?,'ok',?,?)", (mega.b64e(k32), len(plain), now, now))
from rr.org import app
import uvicorn
threading.Thread(target=uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8790, log_level="warning")).run, daemon=True).start()
time.sleep(1.5)
ok = True
for rng, exp in [("bytes=0-999", plain[:1000]), ("bytes=1000000-", plain[1000000:]), ("bytes=-500", plain[-500:]), (None, plain)]:
    req = urllib.request.Request(f"http://127.0.0.1:8790/v/{mid}", headers={"Range": rng} if rng else {})
    r = urllib.request.urlopen(req); body = r.read()
    good = body == exp and r.status == (206 if rng else 200)
    ok &= good; print(rng, r.status, r.headers.get("content-range"), "OK" if good else "BAD")
print("nothing stored on the PC:", not os.path.exists(os.path.join(os.environ["RR_ROOT"], "data", "cache", "mega")) or not os.listdir(os.path.join(os.environ["RR_ROOT"], "data", "cache", "mega")))
# real browser playback through uvicorn
hits.clear()
js = """const { chromium } = require('playwright'); (async () => { const b = await chromium.launch(); const p = await b.newPage();
await p.goto('http://127.0.0.1:8790/v/%d'.replace('/v/%d','/static/org/index.html')).catch(()=>{});
const r = await p.evaluate(async () => { const v = document.createElement('video'); v.muted = true; v.src = '/v/%d'; document.body.appendChild(v);
  const t0 = performance.now(); await v.play(); await new Promise(ok => setTimeout(ok, 1500));
  return { started_ms: Math.round(performance.now() - t0), t: v.currentTime, dur: v.duration, w: v.videoWidth, h: v.videoHeight, err: v.error && v.error.code }; });
console.log(JSON.stringify(r)); await b.close(); })();""" % (mid, mid, mid)
open("/tmp/claude-0/s/256216216335/scratchpad/ms/play.js", "w").write(js)
out = subprocess.run(["node", "/tmp/claude-0/s/256216216335/scratchpad/ms/play.js"], capture_output=True, text=True, cwd="/home/user/work/rrtest")
print("browser:", out.stdout.strip(), out.stderr.strip()[-300:])
r = json.loads(out.stdout.strip())
fetched = sum(b - a + 1 for a, b in hits)
print(f"file {len(plain)/1e6:.1f} MB, fetched from 'Mega' so far {fetched/1e6:.1f} MB in {len(hits)} range requests")
ok &= r["t"] > 0.5 and not r["err"]
print("ALL OK" if ok else "FAIL")
