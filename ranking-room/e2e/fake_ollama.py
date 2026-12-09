# Stands in for Ollama on 127.0.0.1:11434: answers like a small model would (first answer has a mistake, to test the repair round).
import json, http.server
N = {"chat": 0}
BAD = "Here is your bracket:\n```\nROUND 1\nM1: Abby vs Jess -> ?\nM2: Kim vs Lou -> ?\nFINAL: W(M1) vs W(M9) -> ?\n```"
GOOD = "TITLE: Cutest\n\nROUND 1\nM1: Abby vs Jess -> ?\nM2: Kim vs Lou -> ?\n\nFINAL: W(M1) vs W(M2) -> ?\n\nCHAMPION: ?\n\nSTATS\nAbby: 3x champ"
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _j(self, d):
        b = json.dumps(d).encode(); self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        self._j({"models": [{"name": "qwen2.5:3b"}]})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        N["chat"] += 1
        last = body["messages"][-1]["content"]
        self._j({"message": {"role": "assistant", "content": GOOD if "Fix these problems" in last else BAD}})
http.server.ThreadingHTTPServer(("127.0.0.1", 11434), H).serve_forever()
