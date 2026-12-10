// Plays Mega clips in this browser: fetch the encrypted file from Mega, decrypt it with WebCrypto (AES-CTR),
// hand the <video> a local blob URL. If anything fails, fall back to the organizer's PC (`fallbackSrc`).
// Clips stored on the organizer's PC are not downloaded first: the <video> streams them (starts in a second or two).
// Mega clips must be downloaded whole before they can be decrypted, so they report progress, and clips for the next
// matchups are fetched one at a time in the background ("prefetch") without slowing down the one on screen.
"use strict";
(function () {
  const API = "https://g.api.mega.co.nz/cs";
  const cache = new Map();          // media id -> Promise<{url, via}>
  const order = [];                 // for memory clean-up (keep the most recent clips)
  const KEEP = 6;                   // phones have little memory: keep only the last few downloaded clips
  const stats = { mega_ok: 0, mega_fail: 0, fallback_ok: 0, fallback_fail: 0 };
  const prog = new Map();            // media id -> 0..1 while downloading
  const waiting = new Map();         // media id -> start function, for prefetches not started yet
  let chain = Promise.resolve();     // prefetches run one after another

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
  async function fromMega(m, type, id) {
    const p = { a: "g", g: 1, ssl: 2 };
    p[m.n ? "n" : "p"] = m.h;
    const res = await api(p, m.n);
    if (!res.g) throw new Error("no download address");
    const r = await fetch(res.g);
    if (!r.ok) throw new Error("Mega download " + r.status);
    const total = +r.headers.get("content-length") || res.s || 0;
    let enc;
    if (r.body && r.body.getReader && total) {
      const buf = new Uint8Array(total), rd = r.body.getReader();
      let got = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        if (got + value.length > buf.length) throw new Error("size mismatch");
        buf.set(value, got); got += value.length;
        prog.set(id, got / total);
      }
      enc = got === buf.length ? buf.buffer : buf.buffer.slice(0, got);   // no extra copy when complete
    } else enc = await r.arrayBuffer();
    prog.set(id, 1);
    const { aes, ctr } = keyParts(b64(m.k));
    const key = await crypto.subtle.importKey("raw", aes, "AES-CTR", false, ["decrypt"]);
    // decrypt in 8 MB pieces so a phone never holds two full copies of a long clip at once
    const parts = [], CH = 8 << 20, all = new Uint8Array(enc);
    const cv = new DataView(ctr.buffer);
    const base = cv.getUint32(12) + cv.getUint32(8) * 4294967296;
    for (let off = 0; off < all.length; off += CH) {
      const c = new Uint8Array(ctr); const n = base + off / 16; const d2 = new DataView(c.buffer);
      d2.setUint32(8, Math.floor(n / 4294967296)); d2.setUint32(12, n >>> 0);
      parts.push(await crypto.subtle.decrypt({ name: "AES-CTR", counter: c, length: 64 }, key, all.subarray(off, Math.min(all.length, off + CH))));
    }
    return URL.createObjectURL(new Blob(parts, { type }));
  }
  function typeFor(media) {
    if (media.kind === "image") return "image/jpeg";
    return "video/mp4";
  }
  function load(media, fallbackSrc, opt = {}) {
    if (!media) return Promise.reject(new Error("no media"));
    const id = media.id;
    if (!media.mega || !(window.crypto && crypto.subtle) || window.__RR_FORCE_FALLBACK) {
      // on the organizer's PC: stream it, nothing to download first
      if (!fallbackSrc) return Promise.reject(new Error("clip unavailable"));
      return Promise.resolve({ url: fallbackSrc, via: "pc", stream: true });
    }
    if (cache.has(id)) {
      if (!opt.prefetch && waiting.has(id)) waiting.get(id)();      // needed now: don't wait in the queue
      return cache.get(id);
    }
    const run = async () => {
      try {
        const url = await fromMega(media.mega, typeFor(media), id);
        stats.mega_ok++;
        return { url, via: "mega" };
      } catch (e) {
        stats.mega_fail++;
        console.warn("Mega load failed, using the organizer's PC", e);
      }
      if (!fallbackSrc) throw new Error("clip unavailable");
      stats.fallback_ok++;
      return { url: fallbackSrc, via: "pc", stream: true };
    };
    let pr;
    if (opt.prefetch) {
      pr = new Promise((resolve, reject) => {
        let started = false;
        const start = () => { if (started) return; started = true; waiting.delete(id); run().then(resolve, reject); };
        waiting.set(id, start);
        chain = chain.then(() => { start(); return pr.catch(() => {}); });
      });
    } else pr = run();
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
  const progress = (id) => prog.get(id);
  window.MegaClip = { load, takeStats, stats, progress };
})();
