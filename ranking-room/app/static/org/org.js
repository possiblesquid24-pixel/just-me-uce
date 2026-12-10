"use strict";
// BCD Official Ranking Room — organizer dashboard.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { page: "home", status: null, comp: null, tab: "basics", entries: [], sel: null, lib: null };
const ini = (n) => (n || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const ago = (t) => { if (!t) return "—"; const s = Date.now() / 1000 - t; return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t * 1000).toLocaleDateString(); };

async function api(path, opt = {}) {
  const o = { method: opt.method || "GET", headers: {} };
  if (opt.form) o.body = opt.form;
  else if (opt.raw) { o.body = opt.raw; o.headers["Content-Type"] = "application/octet-stream"; }
  else if (opt.body !== undefined) { o.body = JSON.stringify(opt.body); o.headers["Content-Type"] = "application/json"; }
  const r = await fetch(path, o);
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.detail) || r.statusText);
  return data;
}
function toast(msg, ms = 2200) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), ms); }
async function guard(fn) { try { return await fn(); } catch (e) { toast(e.message, 4500); } }
async function copy(text, what = "Copied") {
  try { await navigator.clipboard.writeText(text); }
  catch (e) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  toast(what);
}
function modal(html, wide) { $("#mbox").innerHTML = html; $("#mbox").style.width = wide ? "min(1100px,96vw)" : ""; $("#modal").classList.remove("hidden"); }
function closeModal() { $("#modal").classList.add("hidden"); $$("#mbox video").forEach((v) => v.pause()); }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
function confirmBox(title, text, ok = "OK", danger) {
  return new Promise((res) => {
    modal(`<h2>${esc(title)}</h2><p class="note">${esc(text)}</p><div class="foot"><button class="ghost" id="cb0">Cancel</button><button class="${danger ? "danger" : "primary"}" id="cb1">${esc(ok)}</button></div>`);
    $("#cb0").onclick = () => { closeModal(); res(false); };
    $("#cb1").onclick = () => { closeModal(); res(true); };
  });
}

// ------------------------------------------------------------------ navigation & status
function go(p) { location.hash = p; }
window.addEventListener("hashchange", route);
function route() {
  const h = location.hash.slice(1) || "home";
  const [page, arg] = h.split("/");
  S.page = page;
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.p === page || ((page === "comp" || page === "competitions") && a.dataset.p === "home")));
  const fn = { home, library, competitions: home, comp: () => compEditor(+arg), participants, results: () => results(+arg || 0), settings }[page] || home;
  fn();
}
$$("#nav a").forEach((a) => (a.onclick = () => go(a.dataset.p)));

async function poll() {
  try { S.status = await api("/api/status"); } catch (e) { return; }
  const t = S.status.tunnel;
  const label = { online: "Public link is ON", starting: "Starting public link…", reconnecting: "Reconnecting…", error: "Public link problem", off: "Public link is OFF" }[t.state] || t.state;
  $("#linkbox").innerHTML = `<div class="st"><span class="dot ${t.state}"></span>${label}</div>
    ${t.url ? `<code>${esc(t.url)}</code>` : t.error ? `<div class="note" style="color:var(--bad);margin-bottom:8px">${esc(t.error)}</div>` : `<div class="note" style="margin-bottom:8px">Participants can't connect until this is on.</div>`}
    <div class="row"><button class="small ghost" id="lbr">Restart link</button></div>`;
  $("#lbr").onclick = () => guard(async () => { await api("/api/tunnel/restart", { method: "POST" }); toast("Restarting the public link…"); setTimeout(poll, 1500); });
  if (S.page === "home" && $("#herostate")) home(true);
}
setInterval(poll, 5000);

// ------------------------------------------------------------------ vote notifications
const ACT = { since: 0, unseen: 0, items: [] };
const notifyMode = () => localStorage.getItem("rr_notify") || "all";      // all | finished | off
async function pollActivity() {
  let a;
  try { a = await api(`/api/activity?since=${ACT.since || 0}`); } catch (e) { return; }
  const fresh = ACT.since ? a.items.filter((x) => !ACT.items.some((y) => y.id === x.id)) : [];
  if (!ACT.since) ACT.items = a.items.slice(0, 30);
  else ACT.items = [...fresh, ...ACT.items].slice(0, 30);
  ACT.since = ACT.since || Math.max(0, a.now - 6 * 3600);
  if (!fresh.length) return;
  const mode = notifyMode();
  const shown = fresh.filter((x) => mode === "all" || (mode === "finished" && x.kind === "submitted"));
  if (!shown.length) { renderActivity(); return; }
  const text = shown.length === 1 ? shown[0].text : `${shown.length} new: ` + shown.slice(0, 3).map((x) => x.text).join(" · ");
  toast("🔔 " + text, 5000);
  if (document.hidden || !document.hasFocus()) { ACT.unseen += shown.length; document.title = `(${ACT.unseen}) Ranking Room`; }
  if ("Notification" in window && Notification.permission === "granted") {
    try { new Notification("Ranking Room", { body: text, tag: "rr-" + shown[0].id, silent: false }); } catch (e) {}
  }
  if (localStorage.getItem("rr_chime") !== "off") chime();
  renderActivity();
}
function chime() {
  try {
    const ctx = chime.ctx || (chime.ctx = new (window.AudioContext || window.webkitAudioContext)());
    [880, 1320].forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.12; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25); o.start(t); o.stop(t + 0.3); });
  } catch (e) {}
}
function renderActivity() {
  const el = $("#activity");
  if (!el) return;
  const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago"; };
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  el.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Latest activity</h2>
      <div class="row">${perm === "default" ? `<button class="small primary" id="nperm">🔔 Turn on Windows notifications</button>` : perm === "denied" ? `<span class="sub">Windows notifications are blocked for this window</span>` : perm === "granted" ? `<span class="sub">🔔 Windows notifications on</span>` : ""}
      <select id="nmode" style="width:auto"><option value="all">Tell me: everything</option><option value="finished">Tell me: only when someone finishes</option><option value="off">Tell me: nothing</option></select></div></div>
    ${ACT.items.length ? `<div class="acts">${ACT.items.slice(0, 8).map((x) => `<div class="act ${x.kind}"><span>${esc(x.text)}</span><span class="sub">${ago(x.at)}</span></div>`).join("")}</div>` : `<div class="sub" style="margin-top:8px">Nothing yet today. When people join, start or finish, it shows here and pops up on your PC.</div>`}`;
  $("#nmode").value = notifyMode();
  $("#nmode").onchange = () => { localStorage.setItem("rr_notify", $("#nmode").value); toast("Saved"); };
  if ($("#nperm")) $("#nperm").onclick = async () => { try { await Notification.requestPermission(); } catch (e) {} renderActivity();
    if (Notification.permission === "granted") new Notification("Ranking Room", { body: "Notifications are on. You'll see one when someone votes." }); };
}
window.addEventListener("focus", () => { ACT.unseen = 0; document.title = "Ranking Room · Organizer"; });
pollActivity(); setInterval(pollActivity, 6000);

// ------------------------------------------------------------------ thumbnails (made in this browser from each clip)
const THUMBS = { running: false, done: 0, total: 0 };
async function makeThumbs() {
  if (THUMBS.running) return;
  THUMBS.running = true;
  try {
    const list = await api("/api/media/needs_thumbs");
    THUMBS.total = list.length; THUMBS.done = 0;
    for (const m of list) {
      paintThumbProgress();
      if (UP.verifying.has(m.id)) { THUMBS.done++; continue; }
      try {
        const { url } = await MegaClip.load(m, `/v/${m.id}`);
        const blob = await frameOf(url);
        await api(`/api/media/${m.id}/thumb?w=${blob.w}&h=${blob.h}&duration=${blob.d}`, { method: "POST", raw: blob.blob });
      } catch (e) {
        console.warn("thumbnail failed", m.name, e);
        if (String(e).includes("decode")) await api(`/api/media/${m.id}/unplayable`, { method: "POST", body: {} }).catch(() => {});
      }
      THUMBS.done++;
    }
  } finally { THUMBS.running = false; paintThumbProgress(); }
  if (THUMBS.total && S.page === "library") library();
}
function frameOf(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    const to = setTimeout(() => reject(new Error("timeout")), 20000);
    v.onerror = () => { clearTimeout(to); reject(new Error("decode: this clip doesn't play in browsers")); };
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3); };
    v.onseeked = () => {
      const w = v.videoWidth, h = v.videoHeight, k = Math.min(1, 480 / Math.max(w, h));
      const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      c.toBlob((b) => { clearTimeout(to); resolve({ blob: b, w, h, d: Math.round((v.duration || 0) * 10) / 10 }); }, "image/jpeg", 0.82);
    };
  });
}
function paintThumbProgress() {
  const el = $("#thumbprog");
  if (!el) return;
  el.innerHTML = THUMBS.running ? `<span class="spin"></span> Making thumbnails ${THUMBS.done}/${THUMBS.total}…` : "";
}

// ------------------------------------------------------------------ HOME
async function home(soft) {
  if (!S.status) await poll();
  const st = S.status, c = st.counts, t = st.tunnel;
  const comps = soft && S._homeComps ? S._homeComps : await api("/api/competitions");
  S._homeComps = comps;
  const live = comps.filter((x) => x.status === "published").length;
  $("#main").innerHTML = `
    <div class="head"><div><h1>Your competitions</h1><div class="sub">Season ${esc(st.season.name)}</div></div>
      <button class="primary big" id="newc">+ New competition</button></div>
    <div class="linkbar" id="herostate"><span class="dot ${t.state}"></span>
      <div class="grow">${t.url && st.group && st.group.url ? `<b>Today's link for everyone:</b> <code>${esc(st.group.url)}</code>${t.previous_url && c.participants ? ` <span style="color:var(--warn)">· new address since last time — send today's link</span>` : ""}`
        : `<b>${t.state === "error" ? "The public link has a problem" : "Starting your public link…"}</b> <span class="sub">${esc(t.error || "takes 5–20 seconds; your PC needs internet")}</span>`}</div>
      ${st.group && st.group.url ? `<button class="small primary" id="cp">Copy message + link</button>` : ""}<button class="small ghost" onclick="go('participants')">Invite people</button></div>
    ${comps.length ? `<div class="grid g3" style="margin-top:18px">${comps.map(compCard).join("")}</div>
      <div class="statline">${c.participants} invited · ${c.registered} joined · ${live} live · ${c.submitted} brackets submitted${c.active_now ? ` · <b style="color:var(--ok)">${c.active_now} voting now</b>` : ""}
        ${live || comps.some((x) => x.status === "closed") ? ` · <a href="#" id="hrep">📋 Copy all results so far</a>` : ""}</div>
      <div id="hprob"></div>
      <div class="panel" id="activity" style="margin-top:14px"></div>`
      : `<div class="welcome"><h2>Make your first competition</h2>
        <ol><li><b>Name it</b></li><li><b>Write the bracket</b> — paste it like <code>M1: Abby vs Jess</code>, or just list the names</li>
        <li><b>Add each competitor's videos</b> — one at a time, with stats</li><li><b>Publish</b> and send people their links</li></ol>
        <button class="primary big" id="newc2">+ New competition</button></div>`}`;
  if ($("#cp")) $("#cp").onclick = () => copy(st.group.message, "Message + link copied — paste it anywhere");
  if ($("#hrep")) $("#hrep").onclick = (ev) => { ev.preventDefault(); copyReport(0); };
  if ($("#hprob")) api("/api/media/problems").then((d) => {
    const bad = d.items.filter((x) => x.reports || x.issues.length);
    if (!bad.length || !$("#hprob")) return;
    $("#hprob").innerHTML = `<div class="banner" style="margin-top:14px;cursor:pointer" onclick="go('library')">⚠ ${bad.length} video${bad.length === 1 ? "" : "s"} may not play for everyone (${esc(bad.slice(0, 4).map((x) => x.who[0] || x.media.name).join(", "))}${bad.length > 4 ? "…" : ""}). <u>See which and how to fix →</u></div>`;
  }).catch(() => {});
  renderActivity();
  $("#newc").onclick = newComp;
  if ($("#newc2")) $("#newc2").onclick = newComp;
}
function compCard(x) {
  const p = x.started ? Math.round((100 * x.submitted) / Math.max(1, x.started)) : 0;
  return `<div class="panel ccard" style="cursor:pointer" onclick="go('comp/${x.id}')"><div class="row"><b class="grow">${esc(x.name)}</b>
    <span class="pill ${x.status}">${x.status === "published" ? "LIVE" : x.status.toUpperCase()}</span>
    <button class="small ghost xdel" title="Delete competition" onclick="event.stopPropagation();deleteComp(${x.id})">🗑</button></div>
    <div class="sub" style="margin:6px 0 10px">${x.entries} competitors · ${x.started} voting · ${x.submitted} submitted</div>
    <div class="mini"><i style="width:${p}%"></i></div></div>`;
}
async function deleteComp(cid) {
  const c = await api(`/api/competitions/${cid}`);
  const voted = c.runs.n || 0;
  const text = voted ? `${voted} ${voted === 1 ? "person has" : "people have"} voted in it. Their votes for this competition are deleted too (a backup is saved first, just in case). Your videos and competitors are not affected.`
    : "This can't be undone. Your videos and competitors are not affected.";
  if (!(await confirmBox(`Delete “${c.name}”?`, text, "Delete competition", true))) return;
  await guard(async () => { await api(`/api/competitions/${cid}`, { method: "DELETE" }); toast("Competition deleted"); if (S.page === "comp") go("competitions"); else route(); });
}
async function newComp() {
  modal(`<h2>New competition</h2><p class="sub" style="margin-top:0">What's it called? You can change it later.</p>
    <input id="nc-name" placeholder="e.g. Prettiest 2026" maxlength="80">
    <div class="foot"><button class="ghost" onclick="closeModal()">Cancel</button><button class="primary" id="nc-go">Next: the bracket →</button></div>`);
  $("#nc-name").focus();
  const go2 = () => guard(async () => {
    const c = await api("/api/competitions", { method: "POST", body: { name: $("#nc-name").value.trim() || "New competition" } });
    closeModal(); S.tab = "bracket"; go(`comp/${c.id}`);
  });
  $("#nc-go").onclick = go2;
  $("#nc-name").onkeydown = (e) => { if (e.key === "Enter") go2(); };
}

// ------------------------------------------------------------------ LIBRARY
function refresh() { if (S.page === "comp" && S.comp) compEditor(S.comp.id, true); else if (S.page === "library") library(); else route(); }
// ------------------------------------------------------------------ profile pictures
// Pick a competitor's picture: from a moment in one of their videos (the app suggests the clearest frames), or
// upload one. Then drag/zoom to frame the face, optional "enhance", saved as a square picture.
function avatarPicker(e, onSaved) {
  const vids = (e.media || []).filter((m) => m.kind === "video" && m.playable !== 0);
  const ov = document.createElement("div"); ov.className = "avov"; document.body.appendChild(ov);
  const close = () => { ov.querySelectorAll("video").forEach((v) => { v.pause(); v.removeAttribute("src"); }); ov.remove(); };
  const st = { img: null, zoom: 1, x: 0, y: 0, enhance: true };
  ov.innerHTML = `<div class="avbox"><div class="row"><h2 class="grow" style="margin:0">Profile picture · ${esc(e.name)}</h2><button class="small ghost" id="avx">✕</button></div>
    <div class="avcols"><div class="avleft">
      <div class="seg2" style="margin:10px 0"><button data-av="v" class="on">From their videos</button><button data-av="u">Upload a picture</button></div>
      <div id="avsrc"></div></div>
      <div class="avright"><div class="sub" style="margin-bottom:6px">Drag to move · slider to zoom</div>
        <canvas id="avc" width="320" height="320"></canvas>
        <input type="range" id="avz" min="1" max="4" step="0.01" value="1">
        <label class="opt" style="margin:6px 0"><input type="checkbox" id="ave" checked><div><b>Enhance</b><span>A little brighter, sharper and more colourful</span></div></label>
        <div class="row"><span class="grow"></span>${e.avatar_url ? `<button class="ghost small" id="avdel">Remove picture</button>` : ""}<button class="primary" id="avsave" disabled>Save picture</button></div></div></div></div>`;
  const cv = ov.querySelector("#avc"), cx = cv.getContext("2d");
  const draw = (target = cv, size = 320) => {
    const c = target.getContext("2d");
    c.fillStyle = "#111"; c.fillRect(0, 0, size, size);
    if (!st.img) return;
    const iw = st.img.width || st.img.videoWidth, ih = st.img.height || st.img.videoHeight;
    const base = size / Math.min(iw, ih), k = base * st.zoom;
    c.filter = st.enhance ? "contrast(1.08) saturate(1.15) brightness(1.04)" : "none";
    c.drawImage(st.img, size / 2 - (iw * k) / 2 + st.x * size, size / 2 - (ih * k) / 2 + st.y * size, iw * k, ih * k);
    c.filter = "none";
    if (st.enhance && size > 320) sharpen(c, size);
    if (target === cv) {   // round guide: how it looks as a profile picture
      c.save(); c.fillStyle = "rgba(0,0,0,.45)"; c.beginPath(); c.rect(0, 0, size, size); c.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2, true); c.fill("evenodd"); c.restore();
    }
  };
  const setImg = (img) => { st.img = img; st.zoom = 1; st.x = 0; st.y = 0; ov.querySelector("#avz").value = 1; ov.querySelector("#avsave").disabled = false; draw(); };
  // drag + zoom
  let drag = null;
  cv.onpointerdown = (ev) => { drag = { x: ev.clientX, y: ev.clientY, sx: st.x, sy: st.y }; cv.setPointerCapture(ev.pointerId); };
  cv.onpointermove = (ev) => { if (!drag) return; st.x = drag.sx + (ev.clientX - drag.x) / 320; st.y = drag.sy + (ev.clientY - drag.y) / 320; draw(); };
  cv.onpointerup = () => (drag = null);
  cv.onwheel = (ev) => { ev.preventDefault(); st.zoom = Math.min(4, Math.max(1, st.zoom * (ev.deltaY < 0 ? 1.08 : 0.93))); ov.querySelector("#avz").value = st.zoom; draw(); };
  ov.querySelector("#avz").oninput = (ev) => { st.zoom = +ev.target.value; draw(); };
  ov.querySelector("#ave").onchange = (ev) => { st.enhance = ev.target.checked; draw(); };
  ov.querySelector("#avx").onclick = close;
  ov.onclick = (ev) => { if (ev.target === ov) close(); };
  if (ov.querySelector("#avdel")) ov.querySelector("#avdel").onclick = () => guard(async () => { await api(`/api/entries/${e.id}/avatar`, { method: "DELETE" }); close(); toast("Picture removed"); onSaved && onSaved(); });
  ov.querySelector("#avsave").onclick = () => guard(async () => {
    const out = document.createElement("canvas"); out.width = out.height = 640; draw(out, 640);
    const blob = await new Promise((ok) => out.toBlob(ok, "image/jpeg", 0.9));
    const res = await api(`/api/entries/${e.id}/avatar`, { method: "POST", raw: blob });
    close(); toast("Profile picture saved ✓"); onSaved && onSaved(res);
  });
  const showVideos = () => {
    const src = ov.querySelector("#avsrc");
    if (!vids.length) { src.innerHTML = `<div class="sub">No videos yet. Upload a picture instead.</div>`; return; }
    src.innerHTML = `${vids.length > 1 ? `<select id="avv">${vids.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select>` : ""}
      <div class="sub" id="avst" style="margin:8px 0">Finding the clearest moments…</div><div class="avframes" id="avf"></div>
      <h3>OR PICK ANY MOMENT</h3><video id="avvid" muted playsinline preload="auto" style="width:100%;max-height:220px;background:#000;border-radius:10px"></video>
      <div class="row"><input type="range" id="avt" min="0" max="1000" value="0" style="flex:1"><button class="small" id="avuse">Use this moment</button></div>`;
    const load = async (m) => {
      ov.querySelector("#avf").innerHTML = ""; ov.querySelector("#avst").textContent = "Finding the clearest moments…";
      const { url } = await MegaClip.load(m, `/v/${m.id}`);
      const v = ov.querySelector("#avvid"); v.src = url;
      await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error("This video doesn't play here")); });
      ov.querySelector("#avt").oninput = (ev) => { v.currentTime = (ev.target.value / 1000) * v.duration; };
      ov.querySelector("#avuse").onclick = () => { const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0); setImg(c); };
      const frames = await bestFrames(url, 6, (n, t) => { const el = ov.querySelector("#avst"); if (el) el.textContent = `Finding the clearest moments… ${n}/${t}`; });
      if (!ov.isConnected || !ov.querySelector("#avf")) return;
      ov.querySelector("#avst").textContent = frames.length ? "The clearest moments. Click one, then frame the face on the right." : "Couldn't read frames from this video.";
      ov.querySelector("#avf").innerHTML = "";
      frames.forEach((f, k) => { f.canvas.className = "avfr"; f.canvas.onclick = () => { ov.querySelectorAll(".avfr").forEach((x) => x.classList.remove("on")); f.canvas.classList.add("on"); setImg(f.canvas); if (f.face) { st.zoom = f.face.zoom; st.x = f.face.x; st.y = f.face.y; ov.querySelector("#avz").value = st.zoom; draw(); } };
        ov.querySelector("#avf").appendChild(f.canvas); if (k === 0) f.canvas.click(); });
    };
    const sel = ov.querySelector("#avv");
    const fail = (x) => { const el = ov.querySelector("#avst"); if (el) el.textContent = x.message; };
    if (sel) sel.onchange = () => load(vids.find((m) => m.id === +sel.value)).catch(fail);
    load(vids[0]).catch(fail);
  };
  const showUpload = () => {
    ov.querySelector("#avsrc").innerHTML = `<div class="drop" id="avdrop">Drop a picture here, or <a id="avpick">choose one</a><input type="file" id="avfile" accept="image/*" class="hidden"></div>`;
    const take = (f) => { if (!f) return; const img = new Image(); img.onload = () => setImg(img); img.onerror = () => toast("That picture couldn't be read"); img.src = URL.createObjectURL(f); };
    ov.querySelector("#avpick").onclick = () => ov.querySelector("#avfile").click();
    ov.querySelector("#avfile").onchange = (ev) => take(ev.target.files[0]);
    const d = ov.querySelector("#avdrop");
    d.ondragover = (ev) => { ev.preventDefault(); d.classList.add("over"); };
    d.ondragleave = () => d.classList.remove("over");
    d.ondrop = (ev) => { ev.preventDefault(); d.classList.remove("over"); take(ev.dataTransfer.files[0]); };
  };
  ov.querySelectorAll("[data-av]").forEach((b) => (b.onclick = () => { ov.querySelectorAll("[data-av]").forEach((x) => x.classList.toggle("on", x === b)); b.dataset.av === "v" ? showVideos() : showUpload(); }));
  vids.length ? showVideos() : (ov.querySelectorAll("[data-av]")[1].click());
  draw();
}
// Sample a video at many moments and keep the sharpest, well-lit ones (and, where this browser can, ones with a face).
async function bestFrames(url, keep, onProgress) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error("This video doesn't play here")); setTimeout(() => no(new Error("This video took too long to load")), 30000); });
  const d = v.duration || 1, N = Math.min(18, Math.max(6, Math.round(d)));
  const fd = "FaceDetector" in window ? new FaceDetector({ fastMode: true, maxDetectedFaces: 1 }) : null;
  const out = [];
  for (let k = 0; k < N; k++) {
    const t = d * (0.04 + (0.92 * k) / Math.max(1, N - 1));
    await new Promise((ok) => { const to = setTimeout(ok, 4000); v.onseeked = () => { clearTimeout(to); ok(); }; v.currentTime = t; });
    const w = v.videoWidth, h = v.videoHeight; if (!w) continue;
    const c = document.createElement("canvas"); const kk = Math.min(1, 720 / Math.max(w, h)); c.width = Math.round(w * kk); c.height = Math.round(h * kk);
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    const q = frameQuality(c);
    let face = null;
    if (fd) { try { const f = (await fd.detect(c))[0]; if (f) { const b = f.boundingBox, side = Math.min(c.width, c.height);
      face = { zoom: Math.min(4, Math.max(1, side / (b.width * 2.2))), x: (c.width / 2 - (b.x + b.width / 2)) / side * Math.min(4, Math.max(1, side / (b.width * 2.2))), y: (c.height / 2 - (b.y + b.height / 2)) / side * Math.min(4, Math.max(1, side / (b.width * 2.2))) }; } } catch (x) {} }
    out.push({ canvas: c, score: q + (face ? 1e6 : 0), face });
    onProgress && onProgress(k + 1, N);
  }
  v.removeAttribute("src"); v.load();
  out.sort((a, b) => b.score - a.score);
  // spread the picks out: don't keep near-identical neighbours
  return out.slice(0, keep);
}
function frameQuality(c) {
  // sharpness = variance of a Laplacian on a small grey copy; penalise frames that are too dark or blown out
  const s = 160, k = s / Math.max(c.width, c.height), w = Math.max(8, Math.round(c.width * k)), h = Math.max(8, Math.round(c.height * k));
  const t = document.createElement("canvas"); t.width = w; t.height = h; const x = t.getContext("2d"); x.drawImage(c, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  let mean = 0;
  for (let i = 0; i < w * h; i++) { g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; mean += g[i]; }
  mean /= w * h;
  let sum = 0, sq = 0, n = 0;
  for (let yy = 1; yy < h - 1; yy++) for (let xx = 1; xx < w - 1; xx++) {
    const i = yy * w + xx, L = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    sum += L; sq += L * L; n++;
  }
  const varL = sq / n - (sum / n) ** 2;
  const light = mean < 45 ? mean / 45 : mean > 215 ? (255 - mean) / 40 : 1;
  return varL * Math.max(0.05, light);
}
function sharpen(c, size) {
  const img = c.getImageData(0, 0, size, size), d = img.data, src = new Uint8ClampedArray(d), w = size, a = 0.35;
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < w - 1; x++) for (let ch = 0; ch < 3; ch++) {
    const i = (y * w + x) * 4 + ch;
    d[i] = src[i] + a * (4 * src[i] - src[i - 4] - src[i + 4] - src[i - w * 4] - src[i + w * 4]);
  }
  c.putImageData(img, 0, 0);
}

// ------------------------------------------------------------------ video problems (formats phones can't play, reports from phones)
const ISSUE = {
  HEVC: ["Filmed in HEVC (iPhone “High Efficiency”)", "Many Android phones and some computers can't play it. Fix: re-save it as H.264 — e.g. export it again from CapCut / InShot / Photos, or on the iPhone set Settings → Camera → Formats → “Most Compatible” for future videos. Then replace it."],
  ProRes: ["ProRes video", "Phones can't play ProRes. Export it again as MP4 (H.264)."],
  unplayable: ["Didn't play in this PC's browser", "Export it again as MP4 (H.264)."],
  huge: ["Very large file (over 300 MB)", "Long waits on phones. Trim it, or export it smaller (1080p is plenty)."],
};
async function renderProblems(run) {
  const el = $("#vprob");
  if (!el) return;
  const d = await api("/api/media/problems");
  const items = d.items;
  el.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">${items.length ? `⚠ ${items.length} video${items.length === 1 ? "" : "s"} may not play for everyone` : "Video check"}</h2>
      <button class="small ${d.unchecked.length ? "primary" : "ghost"}" id="vchk">${d.unchecked.length ? `🩺 Check ${d.unchecked.length} video${d.unchecked.length === 1 ? "" : "s"} for phone problems` : "🩺 Check again"}</button></div>
    <div class="sub" style="margin:6px 0 10px">${d.checked} of ${d.total} videos in your competitions checked. Voters' phones also report here when a video won't play or loads very slowly.</div>
    ${items.map((x) => `<div class="li prob" style="margin-bottom:6px;align-items:flex-start">${x.media.thumb ? `<img src="${x.media.thumb}" alt="">` : `<div class="ph">!</div>`}
      <div class="grow"><b>${esc(x.who.join(", ") || "—")} · ${esc(x.media.name)}</b>
        <span>${x.media.mega ? "on Mega" : "saved on this PC"}${x.media.size ? ` · ${Math.round(x.media.size / 1e6)} MB` : ""}${x.media.codec ? ` · ${esc(x.media.codec)}` : ""}</span>
        ${x.reports ? `<div class="sub" style="color:var(--warn)">${x.reports.people} voter${x.reports.people === 1 ? "" : "s"}: ${[x.reports.decode && `${x.reports.decode}× wouldn't play`, x.reports.load && `${x.reports.load}× couldn't load`, x.reports.slow && `${x.reports.slow}× very slow`].filter(Boolean).join(", ")} · ${Object.entries(x.reports.devices).map(([k, n]) => `${esc(k)} (${n})`).join(", ")}</div>` : ""}
        ${x.issues.map((k) => `<div class="sub"><b>${ISSUE[k][0]}.</b> ${ISSUE[k][1]}</div>`).join("")}
        ${!x.issues.length && x.reports && x.reports.decode ? `<div class="sub">Most likely the phone can't play this video's format. Export it again as MP4 (H.264) and replace it.</div>` : ""}
        ${!x.issues.length && x.reports && !x.reports.decode ? `<div class="sub">Slow or failed loading. Long videos: keep the app's “Long Mega videos stream through this PC” setting on (Settings), or trim the video.</div>` : ""}
      </div><button class="small ghost" data-pv="${x.media.id}">Preview</button></div>`).join("")}`;
  $("#vchk").onclick = () => checkVideos(d.unchecked.length ? d.unchecked : null);
  $$("[data-pv]", el).forEach((b) => (b.onclick = () => { const m = (S.mediaAll || []).find((y) => y.id === +b.dataset.pv); if (m) clipModal(m); }));
}
async function checkVideos(ids) {
  if (!ids) { const d = await api("/api/media/problems"); ids = d.items.map((x) => x.media.id).concat(d.unchecked); const all = await api("/api/media"); ids = all.filter((m) => m.kind === "video").map((m) => m.id); }
  const bt = $("#vchk"); let n = 0;
  for (const id of ids) {
    n++; if (bt) { bt.disabled = true; bt.innerHTML = `<span class="spin"></span> Checking ${n}/${ids.length}…`; }
    await api(`/api/media/${id}/check`, { method: "POST", body: {} }).catch(() => {});
  }
  toast(`Checked ${ids.length} video${ids.length === 1 ? "" : "s"}`);
  renderProblems();
}

async function library() {
  const [sources, entries, media] = await Promise.all([api("/api/sources"), api("/api/entries"), api("/api/media")]);
  S.entriesAll = entries; S.mediaAll = media;
  const lt = S.libTab || "entries";
  const loose = media.filter((m) => !m.entries || !m.entries.length);
  $("#main").innerHTML = `
    <div class="head"><div><h1>Video library</h1><div class="sub">Every video and competitor, ready to use in any competition.</div></div>
      <div class="row"><span id="thumbprog" class="sub"></span><button class="primary" id="addv">+ Add videos</button></div></div>
    <div class="two">
      <div class="panel"><h2>Upload from this PC</h2>
        <div class="drop" id="drop">Drop videos or pictures here, or <a id="pick">choose files</a><input type="file" id="files" multiple accept="video/mp4,video/quicktime,video/webm,image/*" class="hidden"></div>
        <div class="note" style="margin-top:8px">The app keeps its own copy, so you can delete the original from your PC afterwards.</div></div>
      <div class="panel"><h2>Mega folders</h2>
        <div id="srcs">${sources.filter((s) => s.kind === "mega").map((s) => `<div class="li" style="margin-bottom:6px"><div class="grow"><b>${esc(s.label || "Mega link")}</b>
          <span>${s.sync_report ? `${s.sync_report.files} videos${s.sync_report.missing ? ` · ${s.sync_report.missing} missing` : ""}` : ""} · checked ${ago(s.last_sync_at)}</span></div>
          <button class="small ghost" data-sync="${s.id}">Refresh from Mega</button><button class="small ghost" data-delsrc="${s.id}">Remove</button></div>`).join("") || `<div class="sub" style="margin-bottom:8px">No Mega folders yet.</div>`}</div>
        <button class="small ghost" id="addmega" style="margin-top:6px">+ Add a Mega folder</button></div>
    </div>
    <div class="panel" id="vprob" style="margin-top:16px"></div>
    <div class="row" style="margin:22px 0 12px">
      <div class="seg2"><button data-lt="entries" class="${lt === "entries" ? "on" : ""}">Competitors (${entries.length})</button><button data-lt="videos" class="${lt === "videos" ? "on" : ""}">All videos (${media.length})</button></div>
      <input id="lq" placeholder="Search" style="max-width:280px">
      ${lt === "videos" ? `<select id="vf" style="max-width:220px">${[["all", "All videos"], ["loose", "Not used by a competitor"], ["mega", "On Mega"], ["pc", "Saved on this PC"]].map(([k, l]) => `<option value="${k}" ${S.vf === k ? "selected" : ""}>${l}</option>`).join("")}</select>` : ""}
      <span class="grow"></span>
      ${lt === "entries" ? `<button class="ghost" id="newe">+ New competitor</button>` : ""}
      <button class="ghost" id="selmode">${S.selMode ? "Done selecting" : "Select"}</button></div>
    ${S.selMode ? `<div class="banner" id="selbar2"><span class="grow">Click to select. <b id="seln">0</b> selected.</span>
      ${lt === "videos" ? `<button class="ghost" id="bulkown">Make each a competitor</button>` : ""}<button class="danger" id="bulkdel">Delete selected</button></div>` : ""}
    ${lt === "entries" ? `<div class="cards" id="ecards">${entries.map(entryCard).join("") || `<div class="empty">No competitors yet. Click “+ Add videos”, or add a Mega folder.</div>`}</div>` :
      `<div class="clips" id="vgrid">${media.map((m) => clipHTML(m, { badge: m.local ? "PC" : m.mega ? "MEGA" : "" })).join("") || `<div class="empty">No videos yet. Click “+ Add videos”.</div>`}</div>`}`;
  paintThumbProgress();
  $("#addv").onclick = () => addVideos({});
  $("#addmega").onclick = () => addVideos({ tab: "mega" });
  renderProblems();
  $$("[data-lt]").forEach((b) => (b.onclick = () => { S.libTab = b.dataset.lt; S.selMode = false; library(); }));
  $$("[data-sync]").forEach((b) => (b.onclick = () => guard(async () => { b.innerHTML = `<span class="spin"></span>`; const r = await api(`/api/sources/${b.dataset.sync}/sync`, { method: "POST" });
    toast(`${r.files} videos · ${r.new_media} new · ${r.new_entries} new competitors`); library(); makeThumbs(); })));
  $$("[data-delsrc]").forEach((b) => (b.onclick = async () => { if (await confirmBox("Remove this Mega folder?", "The app stops reading it. Your files on Mega are not touched. Competitors made from it stay until you delete them.", "Remove", true)) guard(async () => { await api(`/api/sources/${b.dataset.delsrc}`, { method: "DELETE" }); library(); }); }));
  if ($("#newe")) $("#newe").onclick = () => entryModal(null);
  const sel = new Set();
  const paintSel = () => { if ($("#seln")) $("#seln").textContent = sel.size; };
  $("#selmode").onclick = () => { S.selMode = !S.selMode; library(); };
  $$("#ecards .ecard").forEach((c) => (c.onclick = () => {
    if (!S.selMode) return entryModal(+c.dataset.e);
    const id = +c.dataset.e; sel.has(id) ? sel.delete(id) : sel.add(id); c.classList.toggle("sel", sel.has(id)); paintSel();
  }));
  $$("#vgrid .clip").forEach((c) => (c.onclick = () => {
    if (!S.selMode) return clipModal(media.find((m) => m.id === +c.dataset.m));
    const id = +c.dataset.m; sel.has(id) ? sel.delete(id) : sel.add(id); c.classList.toggle("on", sel.has(id)); paintSel();
  }));
  if ($("#bulkdel")) $("#bulkdel").onclick = async () => {
    if (!sel.size) return toast("Select something first");
    const what = lt === "entries" ? `${sel.size} competitor${sel.size > 1 ? "s" : ""}` : `${sel.size} video${sel.size > 1 ? "s" : ""}`;
    if (!(await confirmBox(`Delete ${what}?`, lt === "entries" ? "They are removed from the library and from draft competitions. Their videos stay in “All videos”." :
      "They are removed from the app. Copies saved on this PC are deleted; files on Mega are not touched.", "Delete", true))) return;
    const errs = [];
    for (const id of sel) { try { await api(lt === "entries" ? `/api/entries/${id}` : `/api/media/${id}`, { method: "DELETE" }); } catch (e) { errs.push(e.message); } }
    toast(errs.length ? errs[0] : "Deleted", errs.length ? 7000 : 2200); S.selMode = false; library();
  };
  if ($("#bulkown")) $("#bulkown").onclick = () => guard(async () => {
    if (!sel.size) return toast("Select videos first");
    for (const id of sel) await api(`/api/media/${id}/as_entry`, { method: "POST", body: {} });
    toast(`${sel.size} competitor${sel.size > 1 ? "s" : ""} created`); S.selMode = false; S.libTab = "entries"; library();
  });
  const filt = () => {
    const q = $("#lq").value.toLowerCase(), vf = $("#vf") ? $("#vf").value : "all";
    $$("#ecards .ecard, #vgrid .clip").forEach((c) => {
      const m = c.dataset.m && media.find((x) => x.id === +c.dataset.m);
      const okf = !m || vf === "all" || (vf === "loose" && loose.includes(m)) || (vf === "mega" && m.mega) || (vf === "pc" && m.local);
      c.classList.toggle("hidden", !okf || !c.textContent.toLowerCase().includes(q));
    });
  };
  $("#lq").oninput = filt;
  if ($("#vf")) $("#vf").onchange = () => { S.vf = $("#vf").value; filt(); };
  filt();
  const drop = $("#drop"), files = $("#files");
  $("#pick").onclick = () => files.click();
  files.onchange = () => uploadFiles(files.files, { mode: "library" });
  dropZone(drop, (fl) => uploadFiles(fl, { mode: "library" }));
  makeThumbs();
}
function dropZone(el, fn) {
  el.ondragover = (e) => { e.preventDefault(); el.classList.add("on"); };
  el.ondragleave = () => el.classList.remove("on");
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove("on"); fn(e.dataTransfer.files); };
}

// One window for adding videos, used by the library and inside a competition.
// ctx: { cid } adds what you add to that competition; { tab: "mega" } opens on Mega.
function addVideos(ctx) {
  const inComp = !!ctx.cid;
  const ents = S.entriesAll || [];
  const tab = ctx.tab || "pc";
  modal(`<h2>Add videos${inComp ? ` to “${esc(S.comp.name)}”` : ""}</h2>
    <div class="seg2" style="margin-bottom:14px"><button data-at="pc" class="${tab === "pc" ? "on" : ""}">From this PC</button><button data-at="mega" class="${tab === "mega" ? "on" : ""}">From a Mega folder</button>${inComp ? `<button data-at="lib" class="${tab === "lib" ? "on" : ""}">From the library</button>` : ""}</div>
    <div id="at-pc" class="${tab === "pc" ? "" : "hidden"}">
      <div class="drop" id="drop2" style="padding:34px">Drop videos here, or <a id="pick2">choose files</a><input type="file" id="files2" multiple accept="video/mp4,video/quicktime,video/webm,image/*" class="hidden"></div>
      <h3>WHAT ARE THESE VIDEOS?</h3>
      <div class="grid">
        <label class="opt"><input type="radio" name="um" value="each" ${inComp ? "checked" : ""}><div><b>Each video is a different competitor</b><span>Named after the file (you can rename later).${inComp ? " Added to this competition." : ""}</span></div></label>
        <label class="opt"><input type="radio" name="um" value="one"><div><b>All of them belong to one competitor</b><span><select id="um-ent" style="margin-top:6px"><option value="new">New competitor…</option>${ents.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join("")}</select>
          <input id="um-name" placeholder="Competitor's name" style="margin-top:6px"></span></div></label>
        ${inComp ? "" : `<label class="opt"><input type="radio" name="um" value="library" checked><div><b>Just add them to the library</b><span>Sort them out later.</span></div></label>`}
      </div>
      <div class="note" style="margin-top:10px">Uploads continue in the corner while you keep working. The app keeps its own copy of each video.</div></div>
    <div id="at-mega" class="${tab === "mega" ? "" : "hidden"}">
      <p class="note">Make one folder in Mega for the competition (e.g. <b>Prettiest</b>) with one subfolder per competitor, holding their videos. In Mega: right-click the folder → <b>Share</b> → copy the link (keep the part after #).</p>
      <div class="row"><input id="mlink2" placeholder="https://mega.nz/folder/…#…" style="flex:1"><button class="primary" id="madd2">Add folder</button></div>
      <div class="note" style="margin-top:8px">Each subfolder becomes a competitor${inComp ? " and is added to this competition" : ""}. Videos stay on Mega; phones play them straight from Mega.</div></div>
    ${inComp ? `<div id="at-lib" class="${tab === "lib" ? "" : "hidden"}"><input id="aq" placeholder="Search videos" style="margin-bottom:10px">
      <div class="clips" id="pickgrid" style="max-height:46vh;overflow:auto"></div>
      <div class="row" style="margin-top:12px"><span class="sub grow" id="pickn">Click videos to select them.</span><button class="primary" id="pickgo">Add as competitors</button></div></div>` : ""}
    <div class="foot"><button class="ghost" onclick="closeModal()">Close</button></div>`, true);
  $$("[data-at]").forEach((b) => (b.onclick = () => { $$("[data-at]").forEach((x) => x.classList.toggle("on", x === b)); ["pc", "mega", "lib"].forEach((k) => $(`#at-${k}`) && $(`#at-${k}`).classList.toggle("hidden", k !== b.dataset.at)); if (b.dataset.at === "lib") fillPick(); }));
  const startUpload = (fl) => {
    if (!fl || !fl.length) return;
    const mode = ($('input[name="um"]:checked') || {}).value || "library";
    const entSel = $("#um-ent").value, newName = $("#um-name").value.trim();
    if (mode === "one" && entSel === "new" && !newName) return toast("Type the competitor's name first");
    closeModal();
    uploadFiles(fl, { mode, entryId: entSel !== "new" ? +entSel : 0, newName, cid: ctx.cid });
  };
  $("#pick2").onclick = () => $("#files2").click();
  $("#files2").onchange = () => startUpload($("#files2").files);
  dropZone($("#drop2"), startUpload);
  $("#um-ent").onchange = () => $("#um-name").classList.toggle("hidden", $("#um-ent").value !== "new");
  $("#madd2").onclick = () => guard(async () => {
    const b = $("#madd2"); b.disabled = true; b.innerHTML = `<span class="spin"></span> Reading Mega…`;
    try {
      const r = await api("/api/sources", { method: "POST", body: { url: $("#mlink2").value } });
      if (inComp) await addToComp(ctx.cid, r.report.entry_ids || []);
      closeModal(); toast(`Found ${r.report.files} videos · ${r.report.new_entries} competitors${inComp ? " added" : ""}`, 4000);
      makeThumbs(); refresh();
    } finally { if ($("#madd2")) { b.disabled = false; b.textContent = "Add folder"; } }
  });
  async function fillPick() {
    const media = await api("/api/media");
    const sel = new Set();
    $("#pickgrid").innerHTML = media.map((m) => clipHTML(m)).join("") || `<div class="sub">The library is empty.</div>`;
    $$("#pickgrid .clip").forEach((c) => (c.onclick = () => { const id = +c.dataset.m; sel.has(id) ? sel.delete(id) : sel.add(id); c.classList.toggle("on", sel.has(id)); $("#pickn").textContent = `${sel.size} selected`; }));
    $("#aq").oninput = () => { const q = $("#aq").value.toLowerCase(); $$("#pickgrid .clip").forEach((c) => c.classList.toggle("hidden", !c.textContent.toLowerCase().includes(q))); };
    $("#pickgo").onclick = () => guard(async () => {
      if (!sel.size) return toast("Select videos first");
      const ids = [];
      for (const id of sel) ids.push((await api(`/api/media/${id}/as_entry`, { method: "POST", body: {} })).id);
      await addToComp(ctx.cid, ids); closeModal(); toast(`${ids.length} competitor${ids.length > 1 ? "s" : ""} added`); refresh();
    });
  }
}
async function addToComp(cid, entryIds) {
  const c = await api(`/api/competitions/${cid}`);
  if (c.status !== "draft") return;
  const cur = c.entries.map((e) => e.id);
  const ids = [...cur, ...entryIds.filter((x) => !cur.includes(x))];
  if (ids.length !== cur.length) await api(`/api/competitions/${cid}/entries`, { method: "PUT", body: { entry_ids: ids } });
}

// ------------------------------------------------------------------ uploads with progress (corner tray)
const UP = { queue: [], busy: false, verifying: new Set() };
function trayRow(f) {
  let tray = $("#tray");
  if (!tray) { document.body.insertAdjacentHTML("beforeend", `<div id="tray"><div class="th"><b>Uploads</b><button class="small ghost" id="trayx">Hide</button></div><div id="traylist"></div></div>`); tray = $("#tray"); $("#trayx").onclick = () => tray.remove(); }
  const id = "u" + Math.random().toString(36).slice(2, 9);
  $("#traylist").insertAdjacentHTML("afterbegin", `<div class="trow" id="${id}"><div class="nm">${esc(f.name)}</div><div class="mini"><i style="width:0%"></i></div><div class="st">Waiting…</div></div>`);
  return { set(pct, text, cls) { const r = $("#" + id); if (!r) return; if (pct != null) $("i", r).style.width = pct + "%"; if (text) $(".st", r).textContent = text; if (cls) r.className = "trow " + cls; } };
}
function sendFile(f, entryId, row, cid) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/upload_one?name=${encodeURIComponent(f.name)}&entry_id=${entryId || 0}&cid=${cid || 0}`);
    x.upload.onprogress = (e) => { if (e.lengthComputable) row.set(Math.round((95 * e.loaded) / e.total), `Uploading ${Math.round((100 * e.loaded) / e.total)}% · ${(f.size / 1e6).toFixed(1)} MB`); };
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) {} x.status < 300 ? resolve(d) : reject(new Error(d.detail || "Upload failed")); };
    x.onerror = () => reject(new Error("Upload failed — is the app still running?"));
    x.send(f);
  });
}
async function verifyClip(mid) {
  const m = await api(`/api/media/${mid}`);
  if (m.kind !== "video") return true;
  UP.verifying.add(mid);
  try {
    const { url } = await MegaClip.load(m, `/v/${m.id}`);
    const fr = await frameOf(url);
    await api(`/api/media/${m.id}/thumb?w=${fr.w}&h=${fr.h}&duration=${fr.d}`, { method: "POST", raw: fr.blob });
    return true;
  } catch (e) {
    if (String(e).includes("decode")) await api(`/api/media/${mid}/unplayable`, { method: "POST", body: {} }).catch(() => {});
    return false;
  } finally { UP.verifying.delete(mid); }
}
async function uploadFiles(list, opt = {}) {
  const files = [...(list || [])];
  if (!files.length) return;
  let entryId = opt.mode === "one" ? opt.entryId : 0;
  if (opt.mode === "one" && !entryId) entryId = (await api("/api/entries", { method: "POST", body: { name: opt.newName } })).id;
  if (opt.entryId && opt.mode === "entry") entryId = opt.entryId;
  const made = [];
  let ok = 0;
  for (const f of files) {
    const row = opt.rowFor ? opt.rowFor(f) : trayRow(f);
    try {
      const r = await sendFile(f, entryId, row, opt.mode === "entry" ? opt.cid : 0);
      row.set(97, "Checking it plays…");
      const plays = await verifyClip(r.media_id);
      if (opt.mode === "each") made.push((await api(`/api/media/${r.media_id}/as_entry`, { method: "POST", body: {} })).id);
      row.set(100, plays ? "Saved ✓ — plays fine" : "Saved, but this format won't play in browsers. Re-export as MP4.", plays ? "done" : "warn");
      ok++;
      if (opt.onFile) opt.onFile(r.media_id, plays);
    } catch (e) { row.set(100, e.message, "bad"); }
  }
  if (opt.cid) {
    if (opt.mode === "each" && made.length) await addToComp(opt.cid, made);
    if (opt.mode === "one" && entryId) await addToComp(opt.cid, [entryId]);
  }
  toast(`${ok} of ${files.length} uploaded`, 3000);
  if (opt.onAll) opt.onAll(ok);
  else if (S.page === "library" || S.page === "comp") refresh();
}
function picOf(e) {
  return e.avatar_url || ((e.media || []).find((m) => m.id === e.thumb_media_id && m.thumb) || (e.media || []).find((m) => m.thumb) || {}).thumb;
}
function entryCard(e) {
  const th = picOf(e);
  return `<div class="ecard" data-e="${e.id}"><div class="th">${th ? `<img src="${th}" loading="lazy" alt="">` : `<div class="ini">${esc(ini(e.name))}</div>`}
    <span class="cnt">${e.media.length} video${e.media.length === 1 ? "" : "s"}</span></div>
    <div class="bd"><b>${esc(e.name)}</b><span>${e.kind === "play" && e.parent_name ? "Play · " + esc(e.parent_name) : "Competitor"}${e.used_in ? ` · in ${e.used_in} comp.` : ""}</span></div></div>`;
}
function clipHTML(m, opts = {}) {
  return `<div class="clip ${opts.on ? "on" : ""} ${opts.off ? "off" : ""}" data-m="${m.id}" title="${esc(m.name)}">
    <div class="th">${m.thumb ? `<img src="${m.thumb}" loading="lazy" alt="">` : `<span class="sub" style="font-size:11px">${m.kind === "image" ? "image" : "no preview yet"}</span>`}</div>
    ${opts.badge ? `<span class="badge">${esc(opts.badge)}</span>` : ""}${m.playable === 0 ? `<span class="warn" title="This video won't play in browsers">!</span>` : ""}
    <div class="nm">${esc(m.description || m.name)}</div></div>`;
}
async function playInto(box, m) {
  box.innerHTML = `<div class="sub" style="padding:40px;text-align:center"><span class="spin"></span> Loading…</div>`;
  try {
    const { url, via } = await MegaClip.load(m, `/v/${m.id}`);
    box.innerHTML = m.kind === "image" ? `<img src="${url}" style="max-width:100%;max-height:60vh;border-radius:12px">` :
      `<video src="${url}" controls autoplay muted loop playsinline style="max-width:100%;max-height:60vh;border-radius:12px;background:#000"></video>`;
    box.insertAdjacentHTML("beforeend", `<div class="sub" style="margin-top:6px">Playing from ${via === "mega" ? "Mega" : "this PC"}</div>`);
  } catch (e) { box.innerHTML = `<div class="probs">This video could not be loaded: ${esc(e.message)}</div>`; }
}
async function deleteClip(m, after) {
  const u = await api(`/api/media/${m.id}/usage`);
  const lines = [];
  if (u.live.length) lines.push(`It's used in live competition${u.live.length > 1 ? "s" : ""}: ${u.live.map((x) => x.name).join(", ")}. Participants will see another of that competitor's videos instead.`);
  if (u.entries.length) lines.push(`It is removed from: ${u.entries.map((x) => x.name).join(", ")}.`);
  lines.push(m.local ? "The copy saved on this PC is deleted." : "Your file on Mega is not touched.");
  if (!(await confirmBox("Delete this video?", lines.join(" "), "Delete video", true))) return;
  await guard(async () => { await api(`/api/media/${m.id}`, { method: "DELETE" }); toast("Video deleted"); after ? after() : refresh(); });
}
function clipModal(m) {
  const ents = S.entriesAll || [];
  modal(`<h2>${esc(m.description || m.name)}</h2><div class="sub" style="margin-bottom:12px">${esc(m.name)} · ${m.size ? (m.size / 1e6).toFixed(1) + " MB" : ""}${m.duration ? " · " + m.duration + " s" : ""} · ${m.local ? "saved on this PC" : "on Mega"}</div>
    <div id="pv" style="text-align:center"></div>
    <div class="row" style="margin-top:16px"><button class="primary" id="asent">Make it a competitor</button>
      <select id="toent" style="max-width:260px"><option value="">Add to a competitor…</option>${ents.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join("")}</select>
      <span class="grow"></span><button class="danger" id="delclip">Delete video</button><button class="ghost" onclick="closeModal()">Close</button></div>`);
  playInto($("#pv"), m);
  $("#asent").onclick = () => guard(async () => { const e = await api(`/api/media/${m.id}/as_entry`, { method: "POST", body: {} }); closeModal(); toast("Competitor created"); refresh(); entryModal(e.id); });
  $("#toent").onchange = () => guard(async () => { await api(`/api/entries/${$("#toent").value}/media`, { method: "POST", body: { media_ids: [m.id] } }); closeModal(); toast("Added"); refresh(); });
  $("#delclip").onclick = () => { closeModal(); deleteClip(m); };
}
async function entryModal(id) {
  const e = id ? (await api("/api/entries?inactive=1")).find((x) => x.id === id) : { name: "", description: "", kind: "subject", media: [], stats: {} };
  const loose = await api("/api/media?unassigned=1");
  const parents = (S.entriesAll || []).filter((x) => x.kind === "subject" && x.id !== id);
  const kv = Object.entries(e.stats || {});
  modal(`<h2>${id ? "Edit competitor" : "New competitor"}</h2>
    <div class="grid g2"><div><h3 style="margin-top:0">NAME</h3><input id="e-name" value="${esc(e.name)}" maxlength="80" placeholder="e.g. Abbie"></div>
      <div><h3 style="margin-top:0">TYPE</h3><select id="e-kind"><option value="subject">Person / subject (one or more videos)</option><option value="play">Single play (one specific video)</option></select></div></div>
    <div id="e-parent-row" class="${e.kind === "play" ? "" : "hidden"}"><h3>BELONGS TO (optional)</h3><select id="e-parent"><option value="">—</option>${parents.map((p) => `<option value="${p.id}" ${p.id === e.parent_entry_id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
    <h3>DESCRIPTION (optional, shown under the name)</h3><textarea id="e-desc" rows="2" maxlength="300">${esc(e.description)}</textarea>
    <h3>STATISTICS (optional · e.g. Points 28.4)</h3><div id="kv">${kv.map(([k, v]) => kvRow(k, v)).join("")}</div><button class="small ghost" id="kvadd">+ Add a statistic</button>
    ${id ? `<h3>PROFILE PICTURE</h3><div class="avbtn" id="e-av">${picOf(e) ? `<img class="avi" src="${picOf(e)}" alt="">` : `<div class="avi">${esc(ini(e.name))}</div>`}<button class="small ghost">${e.avatar_url ? "Change picture" : "Choose a picture"}</button></div>` : ""}
    ${id ? `<h3>VIDEOS (${e.media.length}) · click to preview · ★ = cover picture</h3>
      <div class="clips" id="eclips">${e.media.map((m) => clipHTML(m, { badge: m.id === e.thumb_media_id ? "★ cover" : "" })).join("") || `<div class="sub">No videos yet. Text-only competitors work too.</div>`}</div>
      <div class="row" style="margin-top:10px"><button class="small" id="upl">+ Upload videos from this PC</button><input type="file" id="efiles" multiple class="hidden" accept="video/mp4,video/quicktime,video/webm,image/*">
      <select id="addclip" style="max-width:300px"><option value="">+ Add a video from the library…</option>${loose.map((m) => `<option value="${m.id}">${esc(m.description || m.name)}</option>`).join("")}</select></div>` : ""}
    <div class="foot">${id ? `<button class="danger" id="e-del">Delete competitor</button><button class="ghost" id="e-hide">${e.active ? "Hide" : "Show"}</button><span class="grow"></span>` : ""}
      <button class="ghost" onclick="closeModal()">Cancel</button><button class="primary" id="e-save">Save</button></div>`);
  $("#e-kind").value = e.kind;
  if ($("#e-av")) $("#e-av").onclick = () => avatarPicker(e, (res) => {
    e.avatar_url = res ? res.avatar_url : null;
    $("#e-av").innerHTML = `${picOf(e) ? `<img class="avi" src="${picOf(e)}" alt="">` : `<div class="avi">${esc(ini(e.name))}</div>`}<button class="small ghost">${e.avatar_url ? "Change picture" : "Choose a picture"}</button>`;
  });
  $("#e-kind").onchange = () => $("#e-parent-row").classList.toggle("hidden", $("#e-kind").value !== "play");
  $("#kvadd").onclick = () => $("#kv").insertAdjacentHTML("beforeend", kvRow("", ""));
  $("#kv").onclick = (ev) => { if (ev.target.dataset.x) ev.target.closest(".kv").remove(); };
  const collect = () => {
    const stats = {};
    $$("#kv .kv").forEach((r) => { const [k, v] = $$("input", r).map((i) => i.value.trim()); if (k) stats[k] = v; });
    Object.keys(e.stats || {}).forEach((k) => { if (!(k in stats)) stats[k] = ""; });
    return { name: $("#e-name").value.trim(), description: $("#e-desc").value.trim(), kind: $("#e-kind").value,
      parent_entry_id: $("#e-kind").value === "play" ? (+$("#e-parent").value || null) : null, stats };
  };
  $("#e-save").onclick = () => guard(async () => {
    const body = collect();
    if (!body.name) return toast("Give the competitor a name");
    if (id) await api(`/api/entries/${id}`, { method: "PUT", body });
    else { const n = await api("/api/entries", { method: "POST", body }); await api(`/api/entries/${n.id}`, { method: "PUT", body: { stats: body.stats } }); }
    closeModal(); toast("Saved"); refresh();
  });
  if (!id) return;
  $("#e-hide").onclick = () => guard(async () => { await api(`/api/entries/${id}`, { method: "PUT", body: { active: e.active ? 0 : 1 } }); closeModal(); refresh(); });
  $("#e-del").onclick = async () => {
    if (!(await confirmBox(`Delete “${e.name}”?`, "Removed from the library and from any draft competitions. Their videos stay in “All videos” (delete those there if you want).", "Delete", true))) return;
    guard(async () => { await api(`/api/entries/${id}`, { method: "DELETE" }); toast("Deleted"); refresh(); });
  };
  $("#addclip").onchange = () => guard(async () => { await api(`/api/entries/${id}/media`, { method: "POST", body: { media_ids: [+$("#addclip").value] } }); entryModal(id); });
  $("#upl").onclick = () => $("#efiles").click();
  $("#efiles").onchange = () => { const fl = $("#efiles").files; closeModal(); uploadFiles(fl, { mode: "entry", entryId: id }); };
  $$("#eclips .clip").forEach((c) => (c.onclick = () => {
    const m = e.media.find((x) => x.id === +c.dataset.m);
    modal(`<h2>${esc(m.description || m.name)}</h2><div id="pv" style="text-align:center"></div>
      <div class="row" style="margin-top:14px"><button class="ghost" id="cov">★ Use as cover picture</button><button class="ghost" id="own">Make it its own competitor</button>
      <button class="ghost" id="rm">Remove from ${esc(e.name)}</button><button class="danger" id="delc">Delete video</button><span class="grow"></span><button class="ghost" id="bk">Back</button></div>`);
    playInto($("#pv"), m);
    $("#cov").onclick = () => guard(async () => { await api(`/api/entries/${id}`, { method: "PUT", body: { thumb_media_id: m.id } }); entryModal(id); });
    $("#own").onclick = () => guard(async () => { const n = await api(`/api/media/${m.id}/as_entry`, { method: "POST", body: {} }); toast(`“${n.name}” created`); entryModal(id); });
    $("#rm").onclick = () => guard(async () => { await api(`/api/entries/${id}/media/${m.id}`, { method: "DELETE" }); entryModal(id); });
    $("#delc").onclick = () => deleteClip(m, () => entryModal(id));
    $("#bk").onclick = () => entryModal(id);
  }));
}
const kvRow = (k, v) => `<div class="kv"><input placeholder="Statistic, e.g. Points" value="${esc(k)}"><input placeholder="Value, e.g. 28.4" value="${esc(v)}"><button class="small ghost" data-x="1">✕</button></div>`;

// ------------------------------------------------------------------ COMPETITIONS
async function competitions() {
  const list = await api("/api/competitions");
  $("#main").innerHTML = `<div class="head"><div><h1>Competitions</h1><div class="sub">Season ${esc((S.status || {}).season?.name || "")}. Everyone you invite gets every published competition.</div></div>
    <button class="primary" id="newc">+ New competition</button></div>
    ${list.length ? `<div class="grid g3">${list.map(compCard).join("")}</div>` : `<div class="empty">No competitions yet.<br><br><button class="primary" id="newc2">Create your first competition</button></div>`}`;
  $("#newc").onclick = newComp;
  if ($("#newc2")) $("#newc2").onclick = newComp;
}

const STEPS = [["basics", "Name"], ["bracket", "Bracket"], ["people", "Competitors"], ["publish", "Publish"]];
const EXTRAS = [["entries", "Entries & seeding"], ["media", "Clip rules"], ["stats", "Stat table"]];
const TABS = [...STEPS, ...EXTRAS];
async function compEditor(cid, keepTab) {
  const c = await api(`/api/competitions/${cid}`);
  S.comp = c;
  if (!keepTab && !TABS.some((t) => t[0] === S.tab)) S.tab = "basics";
  const draft = c.status === "draft";
  const tabOk = { basics: !!c.name, bracket: !!c.bracket && !c.problems.length, people: c.entries.length >= 2 && c.entries.every((e) => e.media.length), publish: !draft };
  $("#main").innerHTML = `<div class="head"><div><div class="row"><h1>${esc(c.name)}</h1><span class="pill ${c.status}">${c.status === "published" ? "LIVE" : c.status.toUpperCase()}</span></div>
      <div class="sub">${c.entries.length} competitor${c.entries.length === 1 ? "" : "s"}${c.runs.n ? ` · ${c.runs.n} voting · ${c.runs.submitted || 0} submitted` : ""}</div></div>
    <div class="row"><button class="ghost" id="pv">▶ Preview as participant</button>
      ${draft ? `<button class="primary" id="pub" ${c.problems.length ? "disabled title='Fix the items listed first'" : ""}>Publish</button>` :
        c.status === "published" ? `<button class="ghost" id="unpub">Back to draft</button><button class="ghost" id="close">Close voting</button>` : `<button class="ghost" id="reopen">Reopen</button>`}
      <button class="ghost" id="dup" title="Make an editable copy">Duplicate</button><button class="danger" id="del">Delete</button>
      ${!draft ? `<button class="ghost" onclick="go('results/${c.id}')">Results</button>` : ""}</div></div>
    ${!draft ? `<div class="banner">This competition is ${c.status === "published" ? "live" : "closed"}, so its entries, clips and bracket are locked. You can still change the name and description. To change more: “Back to draft” (only before anyone votes) or “Duplicate”.</div>` : ""}
    <div class="tabs">${STEPS.map(([k, l], i) => `<button data-t="${k}" class="${S.tab === k ? "on" : ""} ${tabOk[k] && S.tab !== k ? "ok" : ""}"><span class="k">${tabOk[k] && S.tab !== k ? "✓" : i + 1}</span>${l}</button>`).join("")}
      <span class="grow"></span><span class="extras">More: ${EXTRAS.map(([k, l]) => `<a data-t="${k}" class="${S.tab === k ? "on" : ""}">${l}</a>`).join(" · ")}</span></div>
    <div id="tab"></div>`;
  $$(".tabs [data-t]").forEach((b) => (b.onclick = () => { S.tab = b.dataset.t; compEditor(cid, true); }));
  $("#pv").onclick = () => guard(async () => { const r = await api(`/api/competitions/${cid}/preview`, { method: "POST" }); window.open(r.url, "rrpreview", "width=430,height=900"); });
  if ($("#pub")) $("#pub").onclick = () => publish();
  if ($("#unpub")) $("#unpub").onclick = () => guard(async () => { await api(`/api/competitions/${cid}/unpublish`, { method: "POST" }); toast("Back to draft"); compEditor(cid); });
  if ($("#close")) $("#close").onclick = async () => { if (await confirmBox("Close voting?", "Participants can still see their picks but can't change them. You can reopen later.", "Close voting")) guard(async () => { await api(`/api/competitions/${cid}/close`, { method: "POST" }); compEditor(cid); }); };
  if ($("#reopen")) $("#reopen").onclick = () => guard(async () => { await api(`/api/competitions/${cid}/reopen`, { method: "POST" }); compEditor(cid); });
  $("#dup").onclick = () => guard(async () => { const n = await api(`/api/competitions/${cid}/duplicate`, { method: "POST" }); toast("Copy created"); go(`comp/${n.id}`); });
  $("#del").onclick = () => deleteComp(cid);
  ({ basics: tabBasics, entries: tabEntries, media: tabMedia, stats: tabStats, bracket: tabBracket, people: tabPeople, publish: tabPublish })[S.tab]();
}
const nextBtn = (t, label) => `<div class="row" style="margin-top:22px;justify-content:flex-end"><button class="primary" onclick="S.tab='${t}';compEditor(S.comp.id,true)">${label} →</button></div>`;
async function saveComp(body) { S.comp = await api(`/api/competitions/${S.comp.id}`, { method: "PUT", body }); }

function tabBasics() {
  const c = S.comp;
  $("#tab").innerHTML = `<div class="panel" style="max-width:760px">
    <h3 style="margin-top:0">NAME</h3><input id="b-name" value="${esc(c.name)}" maxlength="80">
    <h3>DESCRIPTION (participants see this)</h3><textarea id="b-desc" rows="3" maxlength="500">${esc(c.description || "")}</textarea>
    <h3>OPTIONS</h3>
    <div class="grid">
      <label class="opt"><input type="checkbox" id="b-edit" ${c.allow_edit_after_submit ? "checked" : ""}><div><b>Let people change picks after submitting</b><span>Until you close voting. They submit again after changing.</span></div></label>
      <label class="opt"><input type="checkbox" id="b-watch" ${c.require_watch_s ? "checked" : ""}><div><b>Make people watch before picking</b><span>Pick buttons unlock after each clip has played for <input id="b-ws" type="number" min="1" max="60" value="${c.require_watch_s || 3}" style="width:64px;padding:4px 6px"> seconds.</span></div></label>
    </div></div>${nextBtn("bracket", "Next: the bracket")}`;
  const save = () => guard(() => saveComp({ name: $("#b-name").value.trim() || "Untitled", description: $("#b-desc").value,
    allow_edit_after_submit: $("#b-edit").checked ? 1 : 0, require_watch_s: $("#b-watch").checked ? +$("#b-ws").value || 3 : 0 }));
  $$("#tab input, #tab textarea").forEach((i) => (i.onchange = save));
}

async function tabEntries() {
  const c = S.comp, draft = c.status === "draft";
  const all = await api("/api/entries");
  S.entriesAll = all;
  const inIds = c.entries.map((e) => e.id);
  const thumb = picOf;
  const item = (e, i, inside) => `<div class="li" draggable="${inside && draft}" data-e="${e.id}">${inside ? `<span class="seed">${i + 1}</span>` : ""}
    ${thumb(e) ? `<img src="${thumb(e)}" alt="">` : `<div class="ph">${esc(ini(e.name))}</div>`}
    <div class="grow"><b>${esc(e.name)}</b><span>${e.media.length} video${e.media.length === 1 ? "" : "s"}${e.kind === "play" && e.parent_name ? " · play by " + esc(e.parent_name) : ""}</span></div>
    ${draft ? (inside ? `<button class="small ghost" data-rm="${e.id}">Remove</button>` : `<button class="small" data-add="${e.id}">Add</button>`) : ""}</div>`;
  $("#tab").innerHTML = `${draft ? `<div class="panel addbar"><div class="grow"><b>Add videos for this competition</b><span class="sub" style="display:block;font-size:13px">Upload from your PC, paste a Mega folder, or pick from the library. New competitors go straight into this competition.</span></div>
      <button class="primary" id="addvc">+ Add videos</button></div>` : ""}<div class="two">
    <div class="panel"><div class="row"><h2 class="grow">Video library</h2>${draft ? `<button class="small ghost" id="addall">Add all</button><button class="small ghost" id="mk">+ New competitor</button>` : ""}</div>
      <input id="lq" placeholder="Search" style="margin:8px 0 10px"><div class="list" id="lib">${all.filter((e) => !inIds.includes(e.id)).map((e) => item(e, 0, false)).join("") || `<div class="sub">Everything is already in.</div>`}</div></div>
    <div class="panel"><div class="row"><h2 class="grow">In this competition (${c.entries.length})</h2>${draft && c.entries.length > 1 ? `<button class="small ghost" id="shuf">Shuffle order</button>` : ""}</div>
      <div class="note" style="margin:4px 0 10px">The order is the seeding: #1 is the top seed. Drag to reorder. With an odd number, top seeds get byes (they skip round 1).</div>
      <div class="list" id="inl">${c.entries.map((e, i) => item(e, i, true)).join("") || `<div class="sub">Add entries from the library.</div>`}</div></div>
  </div>${nextBtn("bracket", "Back to the bracket")}`;
  const setIds = (ids) => guard(async () => { await api(`/api/competitions/${c.id}/entries`, { method: "PUT", body: { entry_ids: ids } }); compEditor(c.id, true); });
  $$("[data-add]").forEach((b) => (b.onclick = () => setIds([...inIds, +b.dataset.add])));
  $$("[data-rm]").forEach((b) => (b.onclick = () => setIds(inIds.filter((x) => x !== +b.dataset.rm))));
  if ($("#addall")) $("#addall").onclick = () => setIds([...inIds, ...all.filter((e) => !inIds.includes(e.id)).map((e) => e.id)]);
  if ($("#mk")) $("#mk").onclick = () => entryModal(null);
  if ($("#addvc")) $("#addvc").onclick = () => addVideos({ cid: c.id });
  if ($("#shuf")) $("#shuf").onclick = () => guard(async () => { await api(`/api/competitions/${c.id}/bracket/build`, { method: "POST", body: { order: "shuffle" } }); compEditor(c.id, true); });
  $("#lq").oninput = () => { const q = $("#lq").value.toLowerCase(); $$("#lib .li").forEach((r) => r.classList.toggle("hidden", !r.textContent.toLowerCase().includes(q))); };
  let dragId = null;
  $$("#inl .li").forEach((r) => {
    r.ondragstart = () => { dragId = +r.dataset.e; r.classList.add("drag"); };
    r.ondragend = () => r.classList.remove("drag");
    r.ondragover = (e) => { e.preventDefault(); r.classList.add("over"); };
    r.ondragleave = () => r.classList.remove("over");
    r.ondrop = (e) => { e.preventDefault(); const to = +r.dataset.e; if (dragId === to) return;
      const ids = inIds.filter((x) => x !== dragId); ids.splice(ids.indexOf(to) + (inIds.indexOf(dragId) < inIds.indexOf(to) ? 1 : 0), 0, dragId); setIds(ids); };
  });
}

function tabMedia() {
  const c = S.comp, draft = c.status === "draft";
  const mode = c.media_mode || "random", scope = c.random_scope || "matchup";
  $("#tab").innerHTML = `<div class="panel">
    <h3 style="margin-top:0">WHICH CLIP DOES EACH ENTRY SHOW?</h3>
    <div class="grid g3">
      ${[["random", "Random", "A random clip from the entry's clips (you can limit which ones below)."], ["fixed", "Always the same clip", "Click the clip to use for each entry below."],
        ["manual", "Per matchup", "Choose clips match by match in the Bracket step. Others fall back to random."]].map(([v, t, d]) =>
        `<label class="opt"><input type="radio" name="mm" value="${v}" ${mode === v ? "checked" : ""} ${draft ? "" : "disabled"}><div><b>${t}</b><span>${d}</span></div></label>`).join("")}
    </div>
    <div id="scopebox" class="${mode === "fixed" ? "hidden" : ""}"><h3>WHEN IS THE RANDOM CLIP CHOSEN?</h3><div class="grid g3">
      ${[["matchup", "Once per matchup (recommended)", "Everyone sees the same clips in the same matchup."], ["competition", "Once for the whole competition", "Each entry keeps one clip in every round."],
        ["participant", "Separately for each person", "Different people may see different clips."]].map(([v, t, d]) =>
        `<label class="opt"><input type="radio" name="sc" value="${v}" ${scope === v ? "checked" : ""} ${draft ? "" : "disabled"}><div><b>${t}</b><span>${d}</span></div></label>`).join("")}</div>
      <div class="note" style="margin-top:8px">Once a clip is chosen it is saved: refreshing or coming back never swaps it.</div></div>
  </div>
  <h3>${mode === "fixed" ? "CLICK THE CLIP EACH ENTRY ALWAYS SHOWS" : "CLIPS THAT CAN BE PICKED · click to include / exclude"}</h3>
  <div class="grid">${c.entries.map((e) => {
    const allowed = e.allowed_media && e.allowed_media.length ? e.allowed_media : null;
    const fixed = e.fixed_media_id || (mode === "fixed" && e.media[0] && e.media[0].id);
    return `<div class="panel" style="padding:14px"><div class="row" style="margin-bottom:10px"><b class="grow">${esc(e.name)}</b>
      <span class="sub">${!e.media.length ? "No clips: shown as a text card" : mode === "fixed" ? (e.fixed_media_id ? "chosen" : "first clip (click to choose)") : allowed ? `${allowed.length} of ${e.media.length} clips` : `all ${e.media.length} clips`}</span></div>
      <div class="clips" data-e="${e.id}">${e.media.map((m) => clipHTML(m, mode === "fixed" ? { on: m.id === fixed, badge: m.id === fixed ? "✓" : "" } : { on: !allowed || allowed.includes(m.id), off: allowed && !allowed.includes(m.id) })).join("")}</div></div>`;
  }).join("")}</div>${nextBtn("people", "Back to competitors")}`;
  $$('input[name="mm"]').forEach((r) => (r.onchange = () => guard(async () => { await saveComp({ media_mode: r.value }); compEditor(c.id, true); })));
  $$('input[name="sc"]').forEach((r) => (r.onchange = () => guard(async () => { await saveComp({ random_scope: r.value }); toast("Saved"); })));
  if (!draft) return;
  $$("#tab .clips[data-e] .clip").forEach((el) => (el.onclick = () => guard(async () => {
    const eid = +el.closest(".clips").dataset.e, mid = +el.dataset.m, e = c.entries.find((x) => x.id === eid);
    if (mode === "fixed") await api(`/api/competitions/${c.id}/entry/${eid}`, { method: "PUT", body: { fixed_media_id: mid } });
    else {
      let al = e.allowed_media && e.allowed_media.length ? [...e.allowed_media] : e.media.map((m) => m.id);
      al = al.includes(mid) ? al.filter((x) => x !== mid) : [...al, mid];
      if (!al.length) return toast("Keep at least one clip");
      await api(`/api/competitions/${c.id}/entry/${eid}`, { method: "PUT", body: { allowed_media: al.length === e.media.length ? null : al } });
    }
    compEditor(c.id, true);
  })));
}

function tabStats() {
  const c = S.comp, keys = c.stat_keys || [];
  const libKeys = [...new Set(c.entries.flatMap((e) => Object.keys(e.stats || {})))];
  const val = (e, k) => (k in (e.comp_stats || {}) ? e.comp_stats[k] : (e.stats || {})[k] || "");
  $("#tab").innerHTML = `<div class="panel">
    <label class="opt" style="max-width:520px"><input type="checkbox" id="ss" ${c.show_stats ? "checked" : ""}><div><b>Show statistics to participants</b><span>Small labels under each name. Keep it to 2–4 so cards stay clean.</span></div></label>
    <h3>STATISTICS TO SHOW (in this order)</h3>
    <div id="skeys">${keys.map((k, i) => `<div class="row" style="margin-bottom:8px" data-i="${i}"><input value="${esc(k.key)}" data-f="key" placeholder="Name" style="max-width:220px">
      <input value="${esc(k.label || "")}" data-f="label" placeholder="Label shown (optional)" style="max-width:220px">
      <label class="row" style="gap:6px"><input type="checkbox" data-f="shown" ${k.shown !== false ? "checked" : ""}> shown</label>
      <button class="small ghost" data-mv="-1">↑</button><button class="small ghost" data-mv="1">↓</button><button class="small ghost" data-del="1">✕</button></div>`).join("") || `<div class="sub">No statistics yet.</div>`}</div>
    <div class="row" style="margin-top:8px"><button class="small ghost" id="kadd">+ Add a statistic</button>
      ${libKeys.filter((k) => !keys.some((x) => x.key === k)).map((k) => `<button class="small ghost" data-lib="${esc(k)}">+ ${esc(k)}</button>`).join("")}</div>
  </div>
  ${keys.length ? `<h3>VALUES FOR THIS COMPETITION (blank = use the library value)</h3><div class="panel" style="overflow:auto"><table><tr><th>ENTRY</th>${keys.map((k) => `<th>${esc(k.label || k.key)}</th>`).join("")}</tr>
    ${c.entries.map((e) => `<tr><td>${esc(e.name)}</td>${keys.map((k) => `<td><input data-e="${e.id}" data-k="${esc(k.key)}" value="${esc(val(e, k.key))}" style="min-width:90px"></td>`).join("")}</tr>`).join("")}</table></div>` : ""}
  ${nextBtn("people", "Back to competitors")}`;
  const saveKeys = (ks) => guard(async () => { await saveComp({ stat_keys: ks }); compEditor(c.id, true); });
  $("#ss").onchange = () => guard(() => saveComp({ show_stats: $("#ss").checked ? 1 : 0 }));
  $("#kadd").onclick = () => saveKeys([...keys, { key: "Stat " + (keys.length + 1), label: "", shown: true }]);
  $$("[data-lib]").forEach((b) => (b.onclick = () => saveKeys([...keys, { key: b.dataset.lib, label: "", shown: true }])));
  $$("#skeys > .row").forEach((r) => {
    const i = +r.dataset.i;
    $$("input", r).forEach((inp) => (inp.onchange = () => { const k = [...keys]; k[i] = { ...k[i], [inp.dataset.f]: inp.type === "checkbox" ? inp.checked : inp.value.trim() }; saveKeys(k); }));
    $$("[data-mv]", r).forEach((b) => (b.onclick = () => { const k = [...keys], j = i + +b.dataset.mv; if (j < 0 || j >= k.length) return; [k[i], k[j]] = [k[j], k[i]]; saveKeys(k); }));
    $("[data-del]", r).onclick = () => saveKeys(keys.filter((_, j) => j !== i));
  });
  $$("input[data-e]").forEach((inp) => (inp.onchange = () => guard(async () => {
    await api(`/api/competitions/${c.id}/entry/${inp.dataset.e}`, { method: "PUT", body: { stats: { [inp.dataset.k]: inp.value.trim() } } }); toast("Saved");
  })));
}

const FORMATS = { h2h: "Head-to-head (1 v 1) every round", triple: "Triple threats every round (1 of 3 goes through)", triple_first: "Triple threats in round 1, then head-to-head", rank2: "Round 1 triple threats, top 2 go through, then head-to-head" };
async function tabBracket() {
  const c = S.comp, draft = c.status === "draft", b = c.bracket, custom = c.bracket_style === "custom";
  const ents = Object.fromEntries(c.entries.map((e) => [e.id, e]));
  const placed = new Set();
  (b ? b.rounds : []).forEach((r) => r.matches.forEach((m) => m.slots.forEach((s) => s && s.entry && placed.add(s.entry))));
  const unplaced = c.entries.filter((e) => !placed.has(e.id));
  const seedOf = custom ? {} : Object.fromEntries(c.entries.map((e, i) => [e.id, i + 1]));
  const mm = Object.fromEntries((c.match_media || []).map((x) => [x.match_id + ":" + x.entry_id, x.media_id]));
  const byes = b ? b.rounds[0].matches.reduce((n, m) => n + m.slots.filter((s) => s && s.bye).length, 0) : 0;
  const labelOf = {};
  (b ? b.rounds : []).forEach((r, ri) => r.matches.forEach((m, mi) => (labelOf[m.id] = m.label || `${r.name} · match ${mi + 1}`)));
  const picks = b ? b.rounds.reduce((n, r) => n + r.matches.filter((m) => m.slots.filter((s) => s && !s.bye).length > r.advance).length, 0) : 0;
  $("#tab").innerHTML = `${draft && b ? `<details class="autoopts" id="edtxt"><summary>✎ Change the bracket — edit it as text, paste a new one, or describe it to AI</summary><div style="height:12px"></div>` : ""}${draft ? `<div class="two bb">
    <div class="panel"><h2>Write or paste your bracket</h2>
      <div class="sub" style="font-size:13px;margin-bottom:10px">One match per line: <code>M1: Abby vs Jess -> ?</code> · <code>W(M1)</code> = the winner of M1 · <code>BYE</code> = empty spot · a line on its own (like <code>QUARTERFINALS</code>) starts a round. <b>Or just list the names</b>, one per line, and the app makes the bracket.</div>
      <textarea id="btxt" rows="16" spellcheck="false" class="mono" placeholder="PLAY-IN ROUND&#10;P1: Kate vs Ditria -> ?&#10;P2: Holly vs Phoebe -> ?&#10;&#10;SEMIFINALS&#10;SF1: Raisa vs W(P1) -> ?&#10;SF2: Izzy vs W(P2) -> ?&#10;&#10;FINAL: W(SF1) vs W(SF2) -> ?&#10;&#10;STATS&#10;Raisa: 15x champ"></textarea>
      <div id="bchk" class="bchk"></div>
      <div class="row" style="margin-top:10px"><select id="lfmt" class="hidden" style="max-width:360px">${Object.entries(FORMATS).map(([k, v]) => `<option value="${k}" ${c.bracket_style === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <span class="grow"></span><button class="small ghost" id="tpl">Template</button><button class="small ghost" id="ex">Play-in example</button><button class="primary" id="bgo">Build bracket</button></div></div>
    <div class="panel"><h2>Or describe it to AI <span class="pill">optional</span></h2>
      <div class="sub" style="font-size:13px;margin-bottom:10px">Uses Ollama on this PC (nothing goes online). It writes the bracket into the box for you to check. Nothing is built until you press <b>Build bracket</b>.</div>
      <textarea id="aitxt" rows="7" placeholder="e.g. Prettiest 2026. Play-in: Kate vs Ditria and Holly vs Phoebe. The winners face Raisa and Izzy in the semis, then the final. Raisa is a 15x champ."></textarea>
      <div class="row" style="margin-top:10px"><span id="aist" class="sub grow" style="font-size:12.5px"></span><button class="ghost" id="aigo">✨ Write it for me</button></div></div>
  </div>` : ""}${draft && b ? `</details>` : ""}
  ${b ? `<div class="row" style="margin-top:18px"><h2 class="grow" style="margin:0">Your bracket</h2>
      <span class="sub" id="bsum">${c.entries.length} competitors · ${b.rounds.length} rounds · ${picks} matchups${byes && !custom ? ` · ${byes} bye${byes > 1 ? "s" : ""} (top seeds skip round 1)` : ""}</span></div>
    ${draft && !custom ? `<details class="autoopts"><summary>Automatic options</summary><div class="row" style="margin-top:10px"><select id="fmt" style="max-width:380px">${Object.entries(FORMATS).map(([k, v]) => `<option value="${k}" ${c.bracket_style === k ? "selected" : ""}>${v}</option>`).join("")}</select>
      <button class="ghost small" id="rebuild">Rebuild from seeding</button><button class="ghost small" id="shuffle">Random draw</button></div></details>` : ""}
    ${draft ? `<div class="note" style="margin-top:6px">Fine-tune by clicking: click one competitor, then another, to swap them.${c.media_mode === "manual" ? " Click 🎬 to choose the clip for that matchup." : ""}</div>` : ""}` : ""}
  ${c.problems.length && b ? `<div class="probs" style="margin-top:14px"><b>To fix before publishing:</b><ul>${c.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
  ${unplaced.length && draft && b ? `<div class="panel" style="margin-top:14px"><b>Not placed:</b> ${unplaced.map((e) => `<button class="small ghost" data-up="${e.id}">${esc(e.name)}</button>`).join(" ")} <span class="sub">— click one, then click a spot.</span></div>` : ""}
  <div id="selbar" class="panel hidden" style="margin-top:14px;position:sticky;top:0;z-index:5"></div>
  ${b ? `<div class="bracket" style="margin-top:14px">${b.rounds.map((r) => `<div class="bround"><h4>${esc(r.name.toUpperCase())}${r.advance > 1 ? ` · TOP ${r.advance} ADVANCE` : ""}</h4>
    ${r.matches.map((m) => `<div class="bmatch"><div class="mid"><span>${esc(labelOf[m.id].includes(" · ") ? labelOf[m.id].split(" · ")[1] : labelOf[m.id])}</span><span>${m.slots.length === 3 ? "triple threat" : ""}</span></div>
      ${m.slots.map((s, si) => { const key = `${m.id}:${si}`;
        if (s && s.entry) { const e = ents[s.entry] || { name: "(removed entry)" }; const chosen = mm[m.id + ":" + s.entry];
          return `<div class="slot ${S.sel === key ? "picked" : ""}" data-s="${key}">${seedOf[s.entry] ? `<span class="s">${seedOf[s.entry]}</span>` : ""}${esc(e.name)}${e.media && !e.media.length ? `<span class="novid" title="No videos yet">no video</span>` : ""}${c.media_mode === "manual" && e.media && e.media.length > 1 ? `<span class="cl" data-clip="${m.id}:${s.entry}">🎬${chosen ? "✓" : ""}</span>` : ""}</div>`; }
        if (s && s.from) return `<div class="slot from" data-s="${key}">${s.place > 1 ? "2nd of" : "Winner of"} ${esc(labelOf[s.from])}</div>`;
        return `<div class="slot bye ${S.sel === key ? "picked" : ""}" data-s="${key}">bye</div>`; }).join("")}</div>`).join("")}</div>`).join("")}</div>
    ${nextBtn("people", "Next: add each competitor's videos")}` : ""}`;
  if (!draft) return;
  // ---- the text box
  const btxt = $("#btxt");
  const cur = await api(`/api/competitions/${c.id}/bracket/text`);
  if (cur.text && !btxt.value) btxt.value = cur.text;
  let tmr;
  const check = async () => {
    const t = btxt.value.trim();
    if (!t) { $("#bchk").innerHTML = ""; $("#lfmt").classList.add("hidden"); return; }
    const r = await api(`/api/competitions/${c.id}/bracket/text`, { method: "POST", body: { text: t, check: true } }).catch((e) => ({ ok: false, problems: [e.message] }));
    $("#lfmt").classList.toggle("hidden", !(r.ok && r.kind === "list"));
    $("#bchk").innerHTML = r.ok ? `<div class="okbox">✓ ${r.kind === "list" ? `A list of ${r.names.length} names — choose a format, then Build.` : `${r.names.length} competitors, ${r.rounds.length} rounds (${r.rounds.map((x) => esc(x.name)).join(" → ")})`}${r.new.length ? `<br><span class="sub">${r.new.length} new competitor${r.new.length > 1 ? "s" : ""}${r.existing.length ? `, ${r.existing.length} already in your library (their videos come with them)` : ""}.</span>` : r.existing.length ? `<br><span class="sub">All already in your library — their videos come with them.</span>` : ""}</div>`
      : `<div class="probs"><b>Almost — fix these:</b><ul>${r.problems.slice(0, 8).map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`;
    return r;
  };
  btxt.oninput = () => { clearTimeout(tmr); tmr = setTimeout(check, 450); };
  if (btxt.value) check();
  const putText = (t) => { btxt.value = t; check(); btxt.focus(); };
  $("#tpl").onclick = async () => { if (btxt.value.trim() && !(await confirmBox("Replace what's in the box?", "The box will be filled with the template.", "Replace"))) return; putText((await api("/api/bracket_text/template")).template); };
  $("#ex").onclick = async () => { if (btxt.value.trim() && !(await confirmBox("Replace what's in the box?", "The box will be filled with the play-in example.", "Replace"))) return; putText((await api("/api/bracket_text/template")).example); };
  $("#bgo").onclick = () => guard(async () => {
    const r = await check();
    if (!r || !r.ok) return toast("Fix the items in red first", 3000);
    if (b && !(await confirmBox("Replace the current bracket?", "Competitors stay in your library with their videos.", "Build bracket"))) return;
    const out = await api(`/api/competitions/${c.id}/bracket/text`, { method: "POST", body: { text: btxt.value, style: $("#lfmt").value } });
    toast(`Bracket built — ${out.summary.names.length} competitors`, 3000); S.sel = null; compEditor(c.id, true);
  });
  // ---- AI
  const aist = $("#aist");
  api("/api/ai/status").then((st) => { aist.textContent = st.available ? `Ready · ${st.model}` : "Ollama not detected — it will try to start it when you press the button."; }).catch(() => {});
  $("#aigo").onclick = () => guard(async () => {
    const d = $("#aitxt").value.trim();
    if (d.length < 5) return toast("Describe the bracket first");
    const bt = $("#aigo"); bt.disabled = true; bt.innerHTML = `<span class="spin"></span> Writing… (can take a minute)`;
    try {
      const r = await api("/api/ai/bracket", { method: "POST", body: { text: d } });
      putText(r.text);
      aist.innerHTML = (r.problems.length ? "<b style='color:var(--warn)'>The AI's version needs a fix — see the notes under the box.</b>" : `Done (${esc(r.model)}). <b>Read it over</b> — small AI models make mistakes — then press Build bracket.`)
        + (r.notes && r.notes.length ? `<ul class="ainotes">${r.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
    } finally { bt.disabled = false; bt.textContent = "✨ Write it for me"; }
  });
  if (!b) return;
  // ---- automatic options and click-to-swap
  const build = (body) => guard(async () => { S.sel = null; await api(`/api/competitions/${c.id}/bracket/build`, { method: "POST", body }); compEditor(c.id, true); });
  if ($("#fmt")) {
    $("#fmt").onchange = () => build({ style: $("#fmt").value });
    $("#rebuild").onclick = () => build({ style: $("#fmt").value });
    $("#shuffle").onclick = () => build({ style: $("#fmt").value, order: "shuffle" });
  }
  const save = (nb) => guard(async () => { S.sel = null; S.comp = await api(`/api/competitions/${c.id}/bracket`, { method: "PUT", body: { bracket: nb } }); compEditor(c.id, true); });
  const slotAt = (nb, key) => { const [mid, si] = key.split(":"); const m = nb.rounds.flatMap((r) => r.matches).find((x) => x.id === mid); return [m, +si]; };
  const selbar = () => {
    const bar = $("#selbar");
    if (!S.sel) return bar.classList.add("hidden");
    bar.classList.remove("hidden");
    if (S.sel.startsWith("u:")) { bar.innerHTML = `Now click the spot for <b>${esc(ents[+S.sel.slice(2)].name)}</b>. <button class="small ghost" id="selx">Cancel</button>`; }
    else bar.innerHTML = `Selected. Click another competitor or bye to swap. <button class="small ghost" id="mkbye">Make bye</button> <button class="small ghost" id="selx">Cancel</button>`;
    $("#selx").onclick = () => { S.sel = null; $$(".slot").forEach((x) => x.classList.remove("picked")); selbar(); };
    if ($("#mkbye")) $("#mkbye").onclick = () => { const nb = JSON.parse(JSON.stringify(b)); const [m, si] = slotAt(nb, S.sel); m.slots[si] = { bye: true }; save(nb); };
  };
  selbar();
  $$("[data-up]").forEach((x) => (x.onclick = () => { S.sel = "u:" + x.dataset.up; selbar(); }));
  $$(".slot[data-s]").forEach((el) => (el.onclick = (ev) => {
    if (ev.target.dataset.clip) return clipPicker(ev.target.dataset.clip);
    if (el.classList.contains("from")) return toast("This spot is filled by an earlier match");
    const key = el.dataset.s;
    if (!S.sel) { S.sel = key; $$(".slot").forEach((s) => s.classList.toggle("picked", s.dataset.s === key)); return selbar(); }
    const nb = JSON.parse(JSON.stringify(b));
    if (S.sel.startsWith("u:")) { const [m, si] = slotAt(nb, key); m.slots[si] = { entry: +S.sel.slice(2) }; return save(nb); }
    if (S.sel === key) { S.sel = null; $$(".slot").forEach((x) => x.classList.remove("picked")); return selbar(); }
    const [m1, a] = slotAt(nb, S.sel), [m2, z] = slotAt(nb, key);
    [m1.slots[a], m2.slots[z]] = [m2.slots[z], m1.slots[a]];
    save(nb);
  }));
}
// ------------------------------------------------------------------ STEP 3: competitors, one at a time
const usedN = (e) => { const ids = e.media.map((m) => m.id); const al = (e.allowed_media || []).filter((x) => ids.includes(x)); return al.length || ids.length; };
function tabPeople() {
  const c = S.comp, draft = c.status === "draft";
  const done = c.entries.filter((e) => e.media.length).length;
  const th = picOf;
  $("#tab").innerHTML = !c.entries.length ? `<div class="empty">No competitors yet. Write the bracket first.<br><br><button class="primary" onclick="S.tab='bracket';compEditor(S.comp.id,true)">← Go to the bracket</button></div>` : `
    <div class="panel addbar"><div class="grow"><b>${done} of ${c.entries.length} competitors have videos</b>
      <div class="mini" style="margin-top:8px;max-width:420px"><i style="width:${Math.round((100 * done) / c.entries.length)}%"></i></div></div>
      ${draft ? `<button class="primary big" id="pstart">${done && done < c.entries.length ? "Continue →" : done ? "Go through them again →" : "Start with the first one →"}</button>` : ""}</div>
    ${draft ? `<details class="autoopts" style="margin-top:12px"><summary>Got a Mega folder with one subfolder per competitor? Add it all at once</summary>
      <div class="note" style="margin:10px 0">Name each subfolder exactly like the competitor (e.g. <b>Abby</b>). Their videos are matched by name. In Mega: right-click the folder → Share → copy the link.</div>
      <div class="row"><input id="pmega" placeholder="https://mega.nz/folder/…#…" style="flex:1"><button class="ghost" id="pmgo">Match videos from Mega</button></div></details>` : ""}
    <div class="cards" style="margin-top:16px">${c.entries.map((e, i) => `<div class="ecard pcard ${e.media.length ? "ok" : ""}" data-i="${i}"><div class="th">${th(e) ? `<img src="${th(e)}" loading="lazy" alt="">` : `<div class="ini">${esc(ini(e.name))}</div>`}
      <span class="cnt">${e.media.length ? `✓ ${usedN(e)} video${usedN(e) === 1 ? "" : "s"}${usedN(e) < e.media.length ? ` of ${e.media.length}` : ""}` : "no videos"}</span></div>
      <div class="bd"><b>${esc(e.name)}</b><span>${usedN(e) > 1 ? (e.fixed_media_id ? "always the same video" : "random video each matchup") : e.media.length ? "1 video" : "click to add videos"}${e.notes ? " · " + esc(e.notes.split("\n")[0]) : ""}</span></div></div>`).join("")}</div>
    ${nextBtn("publish", "Next: preview & publish")}`;
  if (!c.entries.length) return;
  $$(".pcard").forEach((el) => (el.onclick = () => draft ? personStep(+el.dataset.i) : toast("This competition is locked. Duplicate it to change videos.")));
  if (!draft) return;
  $("#pstart").onclick = () => { const i = c.entries.findIndex((e) => !e.media.length); personStep(i >= 0 && done ? i : 0); };
  $("#pmgo").onclick = () => guard(async () => {
    const bt = $("#pmgo"); bt.disabled = true; bt.innerHTML = `<span class="spin"></span> Reading Mega…`;
    try {
      const r = await api("/api/sources", { method: "POST", body: { url: $("#pmega").value } });
      makeThumbs();
      const nc = await api(`/api/competitions/${c.id}`);
      const got = nc.entries.filter((e) => e.media.length).length;
      toast(`Mega: ${r.report.files} videos found · ${got} of ${nc.entries.length} competitors now have videos`, 6000);
      compEditor(c.id, true);
    } finally { if ($("#pmgo")) { bt.disabled = false; bt.textContent = "Match videos from Mega"; } }
  });
}

async function personStep(i) {
  const c = S.comp = await api(`/api/competitions/${S.comp.id}`);
  const e = c.entries[i];
  if (!e) { closeModal(); return compEditor(c.id, true); }
  const n = c.entries.length, last = i === n - 1;
  const [allMedia, sources] = await Promise.all([api("/api/media"), api("/api/sources")]);
  const lib = allMedia.filter((m) => !e.media.some((x) => x.id === m.id));
  const hasMega = sources.some((x) => x.kind === "mega");
  const allIds = e.media.map((m) => m.id);
  const explicit = e.allowed_media && e.allowed_media.length ? e.allowed_media.filter((id) => allIds.includes(id)) : null;
  const allowed = explicit && explicit.length ? explicit : allIds;
  const used = e.media.filter((m) => allowed.includes(m.id)), other = e.media.filter((m) => !allowed.includes(m.id));
  const fixed = e.fixed_media_id && allowed.includes(e.fixed_media_id) ? e.fixed_media_id : null;
  const nm = esc(e.name);
  const tile = (m, on) => `<div class="pclip ${on ? "" : "unused"} ${fixed === m.id ? "fixed" : ""}" data-m="${m.id}">${clipHTML(m, { badge: fixed === m.id ? "★ always shown" : m.local ? "" : "MEGA" })}
    <button class="small usebtn ${on ? "on" : ""}" data-use="${m.id}" title="${on ? "Stop using it in this competition" : "Use it in this competition"}">${on ? "✓ Used here" : "+ Use here"}</button></div>`;
  modal(`<div class="pstep" data-e="${e.id}">
    <div class="row"><span class="sub">Competitor ${i + 1} of ${n} · ${esc(c.name)}</span><span class="grow"></span><button class="small ghost" id="px">✕ Close</button></div>
    <div class="mini" style="margin:8px 0 16px"><i style="width:${Math.round((100 * (i + 1)) / n)}%"></i></div>
    <div class="row" style="gap:14px"><div class="avbtn" id="pav" title="Choose ${nm}'s profile picture">${picOf(e) ? `<img class="avi" src="${picOf(e)}" alt="">` : `<div class="avi">${esc(ini(e.name))}</div>`}<span class="sub">${e.avatar_url ? "Change<br>picture" : "Choose<br>picture"}</span></div>
      <input id="pname" class="pname" value="${nm}" maxlength="80" aria-label="Name" style="flex:1"></div>
    <h3>VIDEOS FOR THIS COMPETITION (${used.length})</h3>
    <div class="clips" id="pclips">${used.map((m) => tile(m, true)).join("")}
      <div class="drop pdrop" id="pdrop"><b>+ Drop new videos here</b><span>or <a id="ppick">choose files</a></span><span style="font-size:11.5px">used only in this competition</span><input type="file" id="pfiles" multiple accept="video/mp4,video/quicktime,video/webm,image/*" class="hidden"></div></div>
    <div id="pup"></div>
    ${other.length ? `<details class="others" ${other.length <= 12 ? "open" : ""}><summary>${nm}'s other videos — <b>not used</b> in this competition (${other.length}). Click “+ Use here” on any you want.</summary>
      <div class="clips" id="pother" style="margin-top:10px">${other.map((m) => tile(m, false)).join("")}</div></details>` : ""}
    <div class="row" style="margin-top:10px">
      ${lib.length ? `<select id="plib" style="max-width:380px"><option value="">+ Add a video from the library…</option>${lib.map((m) => `<option value="${m.id}">${esc(m.description || m.name)}</option>`).join("")}</select>` : ""}
      ${hasMega ? `<button class="small ghost" id="pmref">↻ Get new videos from Mega</button>` : ""}
      ${e.media.length > 1 ? `<span class="grow"></span>${other.length ? `<button class="small ghost" id="puseall">Use all ${e.media.length}</button>` : ""}` : ""}</div>
    <div id="ppv" style="margin-top:12px;text-align:center"></div>
    ${used.length > 1 ? `<h3>WHICH OF THESE ${used.length} DO VOTERS SEE?</h3><div class="grid g2">
      <label class="opt"><input type="radio" name="pm" value="random" ${fixed ? "" : "checked"}><div><b>A random one</b><span>Picked once per matchup, then it stays the same.</span></div></label>
      <label class="opt"><input type="radio" name="pm" value="fixed" ${fixed ? "checked" : ""}><div><b>Always the same one</b><span>${fixed ? "The ★ video. Click another video to change it." : "Click the video to use."}</span></div></label></div>` : ""}
    <h3>STATS (optional · shown under ${nm}'s name · one per line)</h3>
    <textarea id="pnotes" rows="3" maxlength="600" placeholder="e.g. 15x Thiccest champ&#10;Reigning queen">${esc(e.notes || "")}</textarea>
    <div class="foot"><button class="ghost" id="pback" ${i === 0 ? "disabled" : ""}>← Back</button><span class="grow"></span>
      ${!used.length ? `<span class="sub" style="font-size:12.5px">No videos? They'll show as a name card.</span>` : ""}
      <button class="primary big" id="pnext">${last ? "Save & finish ✓" : "Save & next →"}</button></div></div>`, true);
  let uploading = 0;
  const saveThis = async () => {
    const name = $("#pname").value.trim();
    if (name && name !== e.name) await api(`/api/entries/${e.id}`, { method: "PUT", body: { name } });
    const notes = $("#pnotes").value;
    if (notes.trim() !== (e.notes || "").trim()) await api(`/api/competitions/${c.id}/entry/${e.id}/notes`, { method: "PUT", body: { notes } });
  };
  const goTo = (j) => guard(async () => {
    if (uploading && !(await confirmBox("Videos are still uploading", "They keep uploading in the background and will appear when done.", "Continue anyway"))) return personStep(i);
    await saveThis();
    if (j >= n) { closeModal(); toast("All competitors saved ✓"); S.tab = "people"; return compEditor(c.id, true); }
    personStep(j);
  });
  $("#pnext").onclick = () => goTo(i + 1);
  $("#pav").onclick = () => avatarPicker(e, (res) => {
    e.avatar_url = res ? res.avatar_url : null;
    $("#pav").innerHTML = `${picOf(e) ? `<img class="avi" src="${picOf(e)}" alt="">` : `<div class="avi">${esc(ini(e.name))}</div>`}<span class="sub">${e.avatar_url ? "Change<br>picture" : "Choose<br>picture"}</span>`;
  });
  $("#pback").onclick = () => goTo(i - 1);
  $("#px").onclick = () => guard(async () => { await saveThis(); closeModal(); compEditor(c.id, true); });
  const reopen = () => guard(async () => { await saveThis(); personStep(i); });
  const setAllowed = async (ids) => {
    const body = { allowed_media: ids.length === allIds.length ? null : ids };
    if (fixed && !ids.includes(fixed)) body.fixed_media_id = null;
    await api(`/api/competitions/${c.id}/entry/${e.id}`, { method: "PUT", body });
  };
  const mode = () => ($('input[name="pm"]:checked') || {}).value || "random";
  $$('input[name="pm"]').forEach((r) => (r.onchange = () => guard(async () => {
    await api(`/api/competitions/${c.id}/entry/${e.id}`, { method: "PUT", body: { fixed_media_id: r.value === "fixed" ? (fixed || used[0].id) : null } });
    reopen();
  })));
  $$(".pstep .pclip").forEach((el) => (el.onclick = (ev) => {
    const mid = +el.dataset.m, m = e.media.find((x) => x.id === mid);
    if (ev.target.dataset.use) return guard(async () => {
      const on = allowed.includes(mid);
      const ids = on ? allowed.filter((x) => x !== mid) : [...allowed, mid];
      if (!ids.length) return toast("Keep at least one video in this competition");
      await saveThis(); await setAllowed(ids); personStep(i);
    });
    if (allowed.includes(mid) && mode() === "fixed" && fixed !== mid) return guard(async () => { await api(`/api/competitions/${c.id}/entry/${e.id}`, { method: "PUT", body: { fixed_media_id: mid } }); reopen(); });
    $$(".pstep .clip").forEach((x) => x.classList.toggle("on", +x.dataset.m === mid));
    playInto($("#ppv"), m);
  }));
  if ($("#puseall")) $("#puseall").onclick = () => guard(async () => { await saveThis(); await setAllowed(allIds); personStep(i); });
  if ($("#plib")) $("#plib").onchange = () => guard(async () => { await saveThis(); await api(`/api/entries/${e.id}/media`, { method: "POST", body: { media_ids: [+$("#plib").value], cid: c.id } }); personStep(i); });
  if ($("#pmref")) $("#pmref").onclick = () => guard(async () => {
    const bt = $("#pmref"); bt.disabled = true; bt.innerHTML = `<span class="spin"></span> Checking Mega…`;
    await saveThis();
    const r = await api("/api/sources/sync_all", { method: "POST" });
    toast(r.new_media ? `${r.new_media} new video${r.new_media > 1 ? "s" : ""} found` : "No new videos on Mega", 3500);
    makeThumbs(); personStep(i);
  });
  const up = (fl) => {
    if (!fl || !fl.length) return;
    uploading += fl.length;
    uploadFiles(fl, {
      mode: "entry", entryId: e.id, cid: c.id,
      rowFor: (f) => { const id = "pu" + Math.random().toString(36).slice(2, 8);
        $("#pup").insertAdjacentHTML("beforeend", `<div class="trow" id="${id}"><div class="nm">${esc(f.name)}</div><div class="mini"><i style="width:0%"></i></div><div class="st">Waiting…</div></div>`);
        return { set(pct, text, cls) { const r = document.getElementById(id); if (!r) return; if (pct != null) $("i", r).style.width = pct + "%"; if (text) $(".st", r).textContent = text; if (cls) r.className = "trow " + cls; } }; },
      onFile: () => { uploading--; },
      onAll: () => { uploading = 0; const ps = $(".pstep"); if (ps && +ps.dataset.e === e.id && !$("#modal").classList.contains("hidden")) reopen(); else if (!ps && S.page === "comp") compEditor(c.id, true); },
    });
  };
  $("#ppick").onclick = () => $("#pfiles").click();
  $("#pfiles").onchange = () => up($("#pfiles").files);
  dropZone($("#pdrop"), up);
}

function clipPicker(key) {
  const [mid, eid] = key.split(":");
  const c = S.comp, e = c.entries.find((x) => x.id === +eid);
  const cur = (c.match_media || []).find((x) => x.match_id === mid && x.entry_id === +eid);
  modal(`<h2>${esc(e.name)} · clip for this matchup</h2><div class="note" style="margin-bottom:10px">Used whenever ${esc(e.name)} plays in this match.</div>
    <div class="clips">${e.media.map((m) => clipHTML(m, { on: cur && cur.media_id === m.id, badge: cur && cur.media_id === m.id ? "✓" : "" })).join("")}</div>
    <div class="foot"><button class="ghost" id="clr">Use random</button><button class="ghost" onclick="closeModal()">Close</button></div>`);
  const set = (media_id) => guard(async () => { await api(`/api/competitions/${c.id}/match_media`, { method: "PUT", body: { match_id: mid, entry_id: +eid, media_id } }); closeModal(); compEditor(c.id, true); });
  $$("#mbox .clip").forEach((el) => (el.onclick = () => set(+el.dataset.m)));
  $("#clr").onclick = () => set(null);
}
function tabPublish() {
  const c = S.comp, draft = c.status === "draft";
  $("#tab").innerHTML = `<div class="two"><div class="panel"><h2>Check it like a participant</h2>
      <p class="note">Opens the real participant screen in a phone-sized window, using a private test account that is never counted in results. Every time you open it, the test picks start fresh.</p>
      <button class="primary big" id="pv2">▶ Open preview</button></div>
    <div class="panel"><h2>${draft ? "Publish" : c.status === "published" ? "It's live" : "Closed"}</h2>
      ${c.problems.length ? `<div class="probs"><b>Fix these first:</b><ul>${c.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` :
        draft ? `<div class="okbox">✓ Ready to publish.</div><p class="note">Publishing shows this competition to everyone you've invited this season. Entries, clips and the bracket are locked once someone votes.</p>
          <button class="primary big" id="pub2">Publish now</button>` : `<p class="note">Invited people see it on their page. Track progress in Results.</p><button class="ghost" onclick="go('participants')">Invite people</button> <button class="ghost" onclick="go('results/${c.id}')">See results</button>`}
    </div></div>`;
  $("#pv2").onclick = () => $("#pv").click();
  if ($("#pub2")) $("#pub2").onclick = publish;
}
async function publish() {
  if (!(await confirmBox("Publish this competition?", "Everyone you've invited this season will see it straight away.", "Publish"))) return;
  guard(async () => { await api(`/api/competitions/${S.comp.id}/publish`, { method: "POST" }); toast("Published 🎉"); S.tab = "publish"; compEditor(S.comp.id, true); });
}

// ------------------------------------------------------------------ PARTICIPANTS
async function participants() {
  const d = await api("/api/participants");
  const ps = d.participants;
  const st = (S.status || {}).tunnel || {};
  const g = await api("/api/group");
  const filt = S.pfilter || "all";
  const shown = ps.filter((p) => filt === "all" || (filt === "todo" && p.status !== "revoked" && p.completed < d.competitions.length) || (filt === "new" && !p.registered));
  $("#main").innerHTML = `<div class="head"><div><h1>Invite people</h1><div class="sub">${ps.filter((p) => p.registered).length} people have joined.</div></div>
      <div class="row"><button class="ghost" id="cpall" ${ps.length ? "" : "disabled"}>Copy all invite messages</button><button class="ghost" id="addp">+ Personal links</button></div></div>
    <div class="groupcard ${g.open ? "" : "off"}"><div class="grow"><h2>One link for everyone</h2>
        ${g.url ? `<code>${esc(g.url)}</code>` : `<div class="sub">Appears when the public link is on (bottom left).</div>`}
        <div class="sub" style="font-size:13px;margin-top:6px">Send this one link anywhere (group chat, story, DM). People type their name and vote in every live competition. Each phone keeps its own progress. It stops working when you close the app, and you get a new one next time you start it. ${g.joined ? `<b>${g.joined} joined with it.</b>` : ""}</div></div>
      <div class="col"><button class="primary big" id="gcopy" ${g.url ? "" : "disabled"}>Copy message + link</button><button class="ghost small" id="glink" ${g.url ? "" : "disabled"}>Copy link only</button>
        <label class="row" style="gap:6px;font-size:13px;justify-content:center"><input type="checkbox" id="gopen" ${g.open ? "checked" : ""}> Let new people join</label>
        <button class="ghost small" id="grot" title="The old group link stops working; people who already joined keep their progress">Make a new link</button></div></div>
    ${!d.public_base ? `<div class="banner">The public link isn't ready yet, so invitation links can't be made. Wait for “Public link is ON” (bottom left).</div>` :
      st.previous_url && ps.length ? `<div class="banner"><div class="grow">The public link's address changed (the app was restarted). Old links no longer open. Send the new group link (above), or everyone's updated personal link.</div><button class="primary" id="cpall2">Copy all updated messages</button><button class="ghost" id="ackurl">I've sent them</button></div>` : ""}
    <div class="row" style="margin-bottom:12px">${[["all", "Everyone"], ["todo", "Not finished"], ["new", "Haven't opened yet"]].map(([k, l]) => `<button class="small ${filt === k ? "" : "ghost"}" data-f="${k}">${l}</button>`).join("")}
      <span class="grow"></span>${filt !== "all" && shown.length ? `<button class="small ghost" id="remind">Copy reminder list</button>` : ""}</div>
    ${ps.length ? `<div class="panel" style="padding:6px 10px;overflow:auto"><table><tr><th>PERSON</th><th>TELEGRAM</th><th>STATUS</th>${d.competitions.map((c) => `<th title="${esc(c.name)}">${esc(c.name.length > 16 ? c.name.slice(0, 15) + "…" : c.name)}</th>`).join("")}<th>LAST ACTIVE</th><th></th></tr>
      ${shown.map((p) => `<tr><td><b>${esc(p.name || p.label || "—")}</b>${p.name && p.label && p.label !== p.name ? `<div class="sub" style="font-size:12px">${esc(p.label)}</div>` : ""}</td>
        <td>${p.telegram && p.telegram !== "N/A" ? `<a href="https://t.me/${esc(p.telegram.slice(1))}" target="_blank" rel="noopener">${esc(p.telegram)}</a>` : `<span class="sub">${esc(p.telegram || "—")}</span>`}</td>
        <td><span class="pill ${p.status}">${p.status === "invited" ? "NOT OPENED" : p.status === "active" ? "JOINED" : "LINK OFF"}</span></td>
        ${p.progress.map((g) => `<td title="${g.done}/${g.total}">${g.state === "submitted" ? `<span class="pill submitted">✓ DONE</span>` : g.state === "in_progress" ? `<div class="mini"><i style="width:${Math.round((100 * g.done) / g.total)}%"></i></div>` : `<span class="sub">—</span>`}</td>`).join("")}
        <td class="sub">${ago(p.last_seen_at)}</td>
        <td style="white-space:nowrap"><button class="small" data-msg="${p.id}" ${p.link ? "" : "disabled"}>Copy message</button>
          <button class="small ghost" data-link="${p.id}" ${p.link ? "" : "disabled"}>Copy link</button>
          ${p.link ? `<a class="small" href="https://t.me/share/url?url=${encodeURIComponent(p.link)}&text=${encodeURIComponent("Your BCD Official Ranking Room link 🏆")}" target="_blank" rel="noopener" style="margin:0 6px">Telegram</a>` : ""}
          <button class="small ghost" data-more="${p.id}">⋯</button></td></tr>`).join("")}</table></div>`
      : `<div class="empty">Nobody has joined yet. Send the link above.<br><br><button class="ghost" id="addp2">Or make personal links</button></div>`}`;
  $("#gcopy").onclick = () => copy(g.message, "Message + link copied — paste it anywhere");
  $("#glink").onclick = () => copy(g.url, "Link copied");
  $("#gopen").onchange = () => guard(async () => { await api("/api/group", { method: "POST", body: { open: $("#gopen").checked } }); toast($("#gopen").checked ? "New people can join" : "Closed to new people. People who already joined can still vote."); participants(); });
  $("#grot").onclick = async () => { if (await confirmBox("Make a new group link?", "The current group link stops working for new people. Anyone who already joined keeps their place and progress on their phone.", "Make a new link")) guard(async () => { await api("/api/group", { method: "POST", body: { rotate: true } }); toast("New link made"); participants(); }); };
  const byId = Object.fromEntries(ps.map((p) => [p.id, p]));
  const allMsgs = () => ps.filter((p) => p.status !== "revoked" && p.link).map((p) => p.message).join("\n\n— — —\n\n");
  $("#addp").onclick = addPeople;
  if ($("#addp2")) $("#addp2").onclick = addPeople;
  $("#cpall").onclick = () => copy(allMsgs(), "All messages copied");
  if ($("#cpall2")) $("#cpall2").onclick = async () => { await copy(allMsgs(), "All updated messages copied — send them, then this notice goes away"); await api("/api/tunnel/ack", { method: "POST" }); await poll(); };
  if ($("#ackurl")) $("#ackurl").onclick = async () => { await api("/api/tunnel/ack", { method: "POST" }); await poll(); participants(); };
  $$("[data-f]").forEach((b) => (b.onclick = () => { S.pfilter = b.dataset.f; participants(); }));
  if ($("#remind")) $("#remind").onclick = () => copy(shown.map((p) => `${p.name || p.label || "?"} ${p.telegram && p.telegram !== "N/A" ? p.telegram : ""} — ${p.link}`).join("\n"), "Reminder list copied");
  $$("[data-msg]").forEach((b) => (b.onclick = () => copy(byId[b.dataset.msg].message, "Invite message copied — paste it in Telegram")));
  $$("[data-link]").forEach((b) => (b.onclick = () => copy(byId[b.dataset.link].link, "Link copied")));
  $$("[data-more]").forEach((b) => (b.onclick = () => personMenu(byId[b.dataset.more])));
}
function addPeople() {
  modal(`<h2>Add people</h2>
    <div class="two"><div><h3 style="margin-top:0">PASTE NAMES (one per line)</h3><textarea id="ap-lines" rows="10" placeholder="Abbie, @abbie_tg&#10;Marcus&#10;Jo @jojo"></textarea>
      <div class="note" style="margin-top:6px">Add “, @username” after a name if you know their Telegram. They can type their own name and Telegram when they open the link.</div></div>
    <div><h3 style="margin-top:0">OR JUST MAKE BLANK LINKS</h3><input id="ap-n" type="number" min="0" max="500" placeholder="How many? e.g. 20">
      <div class="note" style="margin-top:6px">Handy when you don't know names yet: each person types their name and Telegram on the welcome screen.</div></div></div>
    <div class="foot"><button class="ghost" onclick="closeModal()">Cancel</button><button class="primary" id="ap-go">Create links</button></div>`);
  $("#ap-go").onclick = () => guard(async () => {
    const r = await api("/api/participants", { method: "POST", body: { lines: $("#ap-lines").value, count: +$("#ap-n").value || 0 } });
    closeModal(); toast(`${r.created} link${r.created === 1 ? "" : "s"} created`); participants();
  });
}
function personMenu(p) {
  modal(`<h2>${esc(p.name || p.label || "Participant")}</h2>
    <div class="grid g2" style="margin-bottom:14px"><div><h3 style="margin-top:0">LABEL (only you see it)</h3><input id="pm-label" value="${esc(p.label || "")}"></div>
      <div><h3 style="margin-top:0">LINK EXPIRES (optional)</h3><input id="pm-exp" type="date" value="${p.expires_at ? new Date(p.expires_at * 1000).toISOString().slice(0, 10) : ""}"></div></div>
    <div class="note">Link: ${p.link ? `<code>${esc(p.link)}</code>` : "not available yet"}</div>
    <div class="row" style="margin-top:16px">
      <button class="ghost" id="pm-save">Save</button>
      <button class="ghost" id="pm-rep" title="The old link stops working; progress is kept">New link (old one stops)</button>
      ${p.status === "revoked" ? `<button class="ghost" id="pm-res">Turn link back on</button>` : `<button class="ghost" id="pm-rev">Turn link off</button>`}
      <span class="grow"></span><button class="danger" id="pm-del">Delete person &amp; their votes</button></div>`);
  $("#pm-save").onclick = () => guard(async () => { const ex = $("#pm-exp").value; await api(`/api/participants/${p.id}`, { method: "PUT", body: { label: $("#pm-label").value, expires_at: ex ? new Date(ex + "T23:59:59").getTime() / 1000 : null } }); closeModal(); participants(); });
  $("#pm-rep").onclick = () => guard(async () => { const n = await api(`/api/participants/${p.id}/replace`, { method: "POST" }); closeModal(); await copy(n.message, "New link made and its message copied"); participants(); });
  if ($("#pm-rev")) $("#pm-rev").onclick = () => guard(async () => { await api(`/api/participants/${p.id}/revoke`, { method: "POST" }); closeModal(); participants(); });
  if ($("#pm-res")) $("#pm-res").onclick = () => guard(async () => { await api(`/api/participants/${p.id}/restore`, { method: "POST" }); closeModal(); participants(); });
  $("#pm-del").onclick = async () => { if (await confirmBox("Delete this person?", "Their name, Telegram and every vote are removed for good. Results are recalculated.", "Delete", true)) guard(async () => { await api(`/api/participants/${p.id}`, { method: "DELETE" }); participants(); }); };
}

// ------------------------------------------------------------------ RESULTS
async function results(cid) {
  const comps = (await api("/api/competitions")).filter((c) => c.status !== "draft");
  if (!comps.length) { $("#main").innerHTML = `<div class="head"><h1>Results</h1></div><div class="empty">Results appear here once a competition is published.</div>`; return; }
  cid = cid || comps[0].id;
  const r = await api(`/api/results/${cid}`);
  const maxC = Math.max(1, ...r.champions.map((x) => x.votes));
  $("#main").innerHTML = `<div class="head"><div><h1>Results</h1><div class="sub">Live: updates as people vote.</div></div>
    <div class="row"><select id="rc" style="width:auto;max-width:320px">${comps.map((c) => `<option value="${c.id}" ${c.id === cid ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
      <button class="primary" id="rall">📋 Copy everything so far</button><button class="ghost" id="rthis">Copy this competition</button>
      <button class="ghost" id="rcopy">Copy summary</button><a href="/api/results/${cid}/csv"><button class="ghost">Export CSV</button></a></div></div>
    <div class="sub" style="margin:-6px 0 12px">"Copy everything so far" copies every competition — round-by-round votes, winners, and each person's picks — ready to paste into your document.</div>
    <div class="grid g4"><div class="tile"><b>${r.completion}%</b><span>completion</span></div><div class="tile"><b>${r.submitted}</b><span>submitted</span></div>
      <div class="tile"><b>${r.rows.filter((x) => x.state === "in_progress").length}</b><span>in progress</span></div><div class="tile"><b>${r.rows.filter((x) => x.state === "not_started").length}</b><span>not started</span></div></div>
    <div class="two" style="margin-top:16px">
      <div class="panel"><h2>Champions picked</h2><div class="bars">${r.champions.map((x) => `<div class="b"><span>${esc(x.name)}</span><div class="t"><i style="width:${(100 * x.votes) / maxC}%"></i></div><span>${x.votes} · ${Math.round((100 * x.votes) / Math.max(1, r.submitted))}%</span></div>`).join("") || `<div class="sub">No submitted brackets yet.</div>`}</div></div>
      <div class="panel"><h2>First-round matchups</h2><div style="max-height:420px;overflow:auto">${r.round1.map((m) => `<div class="h2h"><div class="row" style="justify-content:space-between;font-size:13.5px">${m.entries.map((e) => `<span><b>${esc(e.name)}</b> ${e.pct}%</span>`).join("<span class='sub'>vs</span>")}</div>
        <div class="seg">${m.entries.map((e) => `<i style="width:${m.total ? e.pct : 100 / m.entries.length}%;${m.total ? "" : "opacity:.15"}"></i>`).join("")}</div><div class="sub" style="font-size:11.5px;margin-top:4px">${m.total} vote${m.total === 1 ? "" : "s"}</div></div>`).join("")}</div></div>
    </div>
    <h3>EVERYONE</h3><div class="panel" style="padding:6px 10px"><table><tr><th>PERSON</th><th>TELEGRAM</th><th>PROGRESS</th><th>CHAMPION</th><th>SUBMITTED</th><th></th></tr>
      ${r.rows.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="sub">${esc(x.telegram)}</td>
        <td>${x.state === "submitted" ? `<span class="pill submitted">✓ SUBMITTED</span>` : x.state === "in_progress" ? `<div class="row"><div class="mini" style="width:90px"><i style="width:${Math.round((100 * x.done) / x.total)}%"></i></div><span class="sub">${x.done}/${x.total}</span></div>` : `<span class="sub">not started</span>`}</td>
        <td>${esc(x.champion_name || "")}</td><td class="sub">${x.submitted_at ? new Date(x.submitted_at * 1000).toLocaleString() : ""}</td>
        <td>${x.state !== "not_started" ? `<button class="small ghost" data-pb="${x.participant_id}">View bracket</button>` : ""}</td></tr>`).join("")}</table></div>`;
  $("#rc").onchange = () => go(`results/${$("#rc").value}`);
  $("#rall").onclick = () => copyReport(0);
  $("#rthis").onclick = () => copyReport(cid);
  $("#rcopy").onclick = () => copy(`🏆 ${r.competition.name}\n${r.submitted} of ${r.total} submitted (${r.completion}%)\n\nChampions picked:\n` +
    r.champions.map((x, i) => `${i + 1}. ${x.name} — ${x.votes} (${Math.round((100 * x.votes) / Math.max(1, r.submitted))}%)`).join("\n"), "Summary copied");
  $$("[data-pb]").forEach((b) => (b.onclick = async () => {
    const d = await api(`/api/results/${cid}/participant/${b.dataset.pb}`);
    const text = `${d.participant.name || d.participant.label} (${d.participant.telegram || ""}) — ${r.competition.name}\nChampion: ${d.champion || "—"}\n\n` +
      d.rounds.filter((x) => x.matches.length).map((x) => `${x.name}\n` + x.matches.map((m) => `  ${m.entrants.join(" vs ")}  →  ${m.winners.join(", ") || "(not picked)"}`).join("\n")).join("\n\n");
    modal(`<h2>${esc(d.participant.name || d.participant.label)}</h2><div class="sub">${esc(d.participant.telegram || "")} · ${d.status === "submitted" ? "submitted " + new Date(d.submitted_at * 1000).toLocaleString() : "in progress"} · changed their mind ${d.changes} time${d.changes === 1 ? "" : "s"}</div>
      <h3>CHAMPION</h3><div style="font-size:22px;font-weight:750">${esc(d.champion || "—")}</div>
      ${d.rounds.filter((x) => x.matches.length).map((x) => `<h3>${esc(x.name.toUpperCase())}</h3>${x.matches.map((m) => `<div class="li" style="margin-bottom:5px"><div class="grow">${m.entrants.map((e) => m.winners.includes(e) ? `<b style="color:var(--gold)">✓ ${esc(e)}</b>` : `<span class="sub">${esc(e)}</span>`).join(" <span class='sub'>vs</span> ")}</div></div>`).join("")}`).join("")}
      <div class="foot"><button class="ghost" id="cpb">Copy as text</button><button class="primary" onclick="closeModal()">Close</button></div>`);
    $("#cpb").onclick = () => copy(text, "Bracket copied");
  }));
}

async function copyReport(cid) {
  const res = await fetch(`/api/report${cid ? "?cid=" + cid : ""}`);
  const text = await res.text();
  copy(text, cid ? "Competition copied — paste it into your document" : "Everything copied — paste it into your document");
}

// ------------------------------------------------------------------ SETTINGS
async function settings() {
  const [s, seasons, bks] = await Promise.all([api("/api/settings"), api("/api/seasons"), api("/api/backups")]);
  const cur = seasons.find((x) => x.status === "active");
  $("#main").innerHTML = `<div class="head"><div><h1>Settings</h1></div></div>
    <div class="two"><div class="panel"><h2>Season</h2>
      <div class="row"><input id="sn" value="${esc(cur.name)}" style="max-width:200px"><button class="ghost" id="sns">Rename</button></div>
      <label class="opt" style="margin-top:12px"><input type="checkbox" id="age" ${cur.age_gate ? "checked" : ""}><div><b>Ask participants to confirm they are 18+</b><span>A checkbox on the welcome screen.</span></div></label>
      <h3>START A NEW SEASON</h3><p class="note">Archives ${esc(cur.name)} (results are kept for good and stay viewable), closes its live competitions, and starts a fresh season. Your library stays. Participants get new links for the new season.</p>
      <button class="ghost" id="ns">Start a new season…</button>
      ${seasons.length > 1 ? `<h3>PAST SEASONS</h3>${seasons.filter((x) => x.status !== "active").map((x) => `<div class="sub">${esc(x.name)} · archived ${new Date(x.archived_at * 1000).toLocaleDateString()}</div>`).join("")}` : ""}
    </div>
    <div class="panel"><h2>Invite message</h2><textarea id="tpl" rows="5">${esc(s.invite_template || "Hi {name}! 🏆 You're invited to the BCD Official Ranking Room.\nOpen your personal link (it's only for you, please don't share it):\n{link}")}</textarea>
      <div class="note" style="margin-top:6px">{name} and {link} are filled in for each person.</div><div class="row" style="margin-top:10px"><button class="primary" id="tpls">Save message</button></div></div></div>
    <div class="two" style="margin-top:16px"><div class="panel"><h2>Backups</h2><p class="note">A backup is made automatically every day, when you publish or close a competition, and when a season starts. The last 14 daily ones are kept in the app's data\\backups folder.</p>
      <div class="row"><button class="primary" id="bk">Back up now</button><button class="ghost" id="bko">Open backups folder</button></div>
      <h3>ALSO COPY BACKUPS TO (optional, e.g. your OneDrive folder)</h3><div class="row"><input id="bkd" value="${esc(s.backup_copy_dir)}" placeholder="C:\\Users\\you\\OneDrive\\RankingRoomBackups"><button class="ghost" id="bkds">Save</button></div>
      <h3>RECENT</h3>${bks.slice(0, 5).map((b) => `<div class="sub">${esc(b.name)} · ${(b.size / 1024).toFixed(0)} KB</div>`).join("") || `<div class="sub">None yet.</div>`}</div>
    <div class="panel"><h2>Public link</h2><p class="note">Made by Cloudflare's free “quick tunnel” (no account). If it keeps failing on your network, try the alternative connection type.</p>
      <select id="proto" style="max-width:260px"><option value="">Automatic (recommended)</option><option value="http2">Alternative (http2)</option></select>
      <div class="row" style="margin-top:10px"><button class="ghost" id="protos">Save &amp; restart link</button></div>
      <h3>LONG MEGA VIDEOS</h3>
      <select id="mmode" style="max-width:420px"><option value="auto">Stream big ones (over 15 MB) through this PC — start fast (recommended)</option>
        <option value="pc">Stream all Mega videos through this PC</option><option value="phone">Phones download them whole from Mega (saves this PC's internet)</option></select>
      <p class="note" style="margin-top:6px">Streaming reads just the part being watched from Mega and passes it on. Nothing is saved on this PC.</p>
      <h3>HELP</h3><div class="row"><button class="ghost" id="logs">Open logs folder</button></div></div></div>`;
  $("#proto").value = s.tunnel_protocol || "";
  $("#mmode").value = s.mega_mode || "auto";
  $("#mmode").onchange = () => guard(async () => { await api("/api/settings", { method: "PUT", body: { mega_mode: $("#mmode").value } }); toast("Saved. Voters get it on their next matchup."); });
  $("#sns").onclick = () => guard(async () => { await api(`/api/seasons/${cur.id}`, { method: "PUT", body: { name: $("#sn").value } }); toast("Renamed"); poll(); });
  $("#age").onchange = () => guard(async () => { await api(`/api/seasons/${cur.id}`, { method: "PUT", body: { age_gate: $("#age").checked } }); toast("Saved"); });
  $("#ns").onclick = () => { modal(`<h2>Start a new season</h2><p class="note">This archives the current season and closes its live competitions. Nothing is deleted.</p><input id="nsn" value="${new Date().getFullYear() + (cur.name == new Date().getFullYear() ? 1 : 0)}"><div class="foot"><button class="ghost" onclick="closeModal()">Cancel</button><button class="primary" id="nsgo">Start season</button></div>`);
    $("#nsgo").onclick = () => guard(async () => { await api("/api/seasons", { method: "POST", body: { name: $("#nsn").value } }); closeModal(); toast("New season started"); await poll(); settings(); }); };
  $("#tpls").onclick = () => guard(async () => { await api("/api/settings", { method: "PUT", body: { invite_template: $("#tpl").value } }); toast("Saved"); });
  $("#bk").onclick = () => guard(async () => { const r = await api("/api/backup", { method: "POST" }); toast("Backed up: " + r.file); settings(); });
  $("#bko").onclick = () => api("/api/open_folder", { method: "POST", body: { which: "backups" } });
  $("#logs").onclick = () => api("/api/open_folder", { method: "POST", body: { which: "logs" } });
  $("#bkds").onclick = () => guard(async () => { await api("/api/settings", { method: "PUT", body: { backup_copy_dir: $("#bkd").value } }); toast("Saved"); });
  $("#protos").onclick = () => guard(async () => { await api("/api/settings", { method: "PUT", body: { tunnel_protocol: $("#proto").value } }); await api("/api/tunnel/restart", { method: "POST" }); toast("Restarting the link…"); });
}

poll().then(route);
