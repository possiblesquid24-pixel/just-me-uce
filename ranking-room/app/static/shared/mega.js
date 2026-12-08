// Plays Mega clips in this browser: fetch the encrypted file from Mega, decrypt it with WebCrypto (AES-CTR),
// hand the <video> a local blob URL. If anything fails, fall back to the organizer's PC (`fallbackSrc`).
"use strict";
(function () {
  const API = "https://g.api.mega.co.nz/cs";
  const cache = new Map();          // media id -> Promise<{url, via}>
  const order = [];                 // for memory clean-up (keep the most recent clips)
  const KEEP = 24;
  const stats = { mega_ok: 0, mega_fail: 0, fallback_ok: 0, fallback_fail: 0 };

  function b64(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/").replace(/,/g, "");
    return Uint8Array.from(atob(s + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
  }
  function keyParts(k32) {
    const k = new DataView(k32.buffer, k32.byteOffset, 32);
    const w = (i) => k.getUint32(i * 4);
    const aes = new DataView(new ArrayBuffer(16)), ctr = new Uint8Array(16), cv = new DataView(ctr.buffer);
    for (let i = 0; i < 4; i++) aes.setUint32(i * 4, (w(i) ^ w(i + 4)) >>> 0);
    cv.setUint32(0, w(4)); cv.setUint32(4, w(5));
    return { aes: new Uint8Array(aes.buffer), ctr };
  }
  async function api(payload, folder, tries = 5) {
    let delay = 400;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(`${API}?id=${Math.floor(Math.random() * 1e9)}${folder ? "&n=" + folder : ""}`,
          { method: "POST", body: JSON.stringify([payload]) });
        let j = await r.json();
        if (typeof j === "number") j = [j];
        const res = j[0];
        if (typeof res === "number" && res < 0) {
          if ([-3, -4, -6, -18].includes(res) && i < tries - 1) { await new Promise((ok) => setTimeout(ok, delay)); delay *= 2; continue; }
          throw new Error("Mega error " + res);
        }
        return res;
      } catch (e) {
        if (i === tries - 1) throw e;
        await new Promise((ok) => setTimeout(ok, delay)); delay *= 2;
      }
    }
  }
  async function fromMega(m, type) {
    const p = { a: "g", g: 1, ssl: 2 };
    p[m.n ? "n" : "p"] = m.h;
    const res = await api(p, m.n);
    if (!res.g) throw new Error("no download address");
    const enc = await (await fetch(res.g)).arrayBuffer();
    const { aes, ctr } = keyParts(b64(m.k));
    const key = await crypto.subtle.importKey("raw", aes, "AES-CTR", false, ["decrypt"]);
    const dec = await crypto.subtle.decrypt({ name: "AES-CTR", counter: ctr, length: 64 }, key, enc);
    return URL.createObjectURL(new Blob([dec], { type }));
  }
  function typeFor(media) {
    if (media.kind === "image") return "image/jpeg";
    return "video/mp4";
  }
  function load(media, fallbackSrc) {
    if (!media) return Promise.reject(new Error("no media"));
    const id = media.id;
    if (cache.has(id)) return cache.get(id);
    const pr = (async () => {
      if (media.mega && window.crypto && crypto.subtle && !window.__RR_FORCE_FALLBACK) {
        try {
          const url = await fromMega(media.mega, typeFor(media));
          stats.mega_ok++;
          return { url, via: "mega" };
        } catch (e) {
          stats.mega_fail++;
          console.warn("Mega load failed, using the organizer's PC", e);
        }
      }
      if (!fallbackSrc) throw new Error("clip unavailable");
      // fetch fully so a broken fallback is detected before playback starts
      const r = await fetch(fallbackSrc);
      if (!r.ok) { stats.fallback_fail++; throw new Error("clip unavailable (" + r.status + ")"); }
      const blob = await r.blob();
      stats.fallback_ok++;
      return { url: URL.createObjectURL(blob), via: "pc" };
    })();
    cache.set(id, pr);
    order.push(id);
    pr.catch(() => cache.delete(id));
    while (order.length > KEEP) {
      const old = order.shift();
      const op = cache.get(old);
      if (op && !order.includes(old)) { cache.delete(old); op.then((x) => setTimeout(() => URL.revokeObjectURL(x.url), 60000)).catch(() => {}); }
    }
    return pr;
  }
  function takeStats() { const s = { ...stats }; for (const k in stats) stats[k] = 0; return s; }
  window.MegaClip = { load, takeStats, stats };
})();
