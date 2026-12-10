const { chromium } = require("playwright"); const fs = require("fs"); const crypto = require("crypto");
(async () => {
  const D = "/tmp/claude-0/s/256216216335/scratchpad/ms/";
  const enc = fs.readFileSync(D + "enc.bin"), plain = fs.readFileSync(D + "plain.bin"), key = fs.readFileSync(D + "key.txt", "utf8");
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route("https://g.api.mega.co.nz/**", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify([{ g: "https://gfs.example/dl", s: enc.length }]) }));
  await p.route("https://gfs.example/**", (r) => r.fulfill({ body: enc, headers: { "content-length": String(enc.length), "access-control-allow-origin": "*" } }));
  await p.goto("http://127.0.0.1:8771/static/p/index.html").catch(() => {});
  await p.setContent("<html><body></body></html>");
  await p.addScriptTag({ path: "/home/user/rankroom/app/static/shared/mega.js" });
  const hex = await p.evaluate(async (k) => {
    const r = await MegaClip.load({ id: 1, kind: "video", mega: { h: "abc", k, n: null } }, null);
    const buf = await (await fetch(r.url)).arrayBuffer();
    const h = await crypto.subtle.digest("SHA-256", buf);
    return [r.via, buf.byteLength, [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("")];
  }, key);
  const want = crypto.createHash("sha256").update(plain).digest("hex");
  console.log(hex[0], hex[1], hex[2] === want ? "DECRYPT OK (21 MB, 3 pieces)" : "MISMATCH");
  await b.close();
})();
