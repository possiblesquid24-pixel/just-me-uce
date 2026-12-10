"use strict";
// BCD Official Ranking Room — participant app. Mobile-first, no framework.
const TOKEN = (location.pathname.split("/i/")[1] || "").split("/")[0];
const JOIN = (location.pathname.match(/^\/join\/([A-Za-z0-9_-]+)/) || [])[1];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const S = { me: null, cid: null, st: null, busy: false, shownAt: 0, rank: [], watched: {}, hintShown: localStorage.getItem("rr_hint") === "1" };
const PENDING = "rr_pending_" + TOKEN;
const icon = (n) => `<svg><use href="#i-${n}"/></svg>`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2));

// ------------------------------------------------------------------ network (retries; never loses a pick)
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(path, opt = {}, { retry = true } = {}) {
  const o = { method: opt.method || "GET", headers: {} };
  if (opt.body !== undefined) { o.body = JSON.stringify(opt.body); o.headers["Content-Type"] = "application/json"; }
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(`/api/i/${TOKEN}${path}`, o);
    } catch (e) {
      if (!retry) throw e;
      $("#net").classList.remove("hidden");
      await sleep(Math.min(8000, 1500 + attempt * 1000));
      continue;
    }
    if ((r.status >= 500 || r.status === 429 || r.status === 0) && retry && attempt < 30 && r.status !== 502) {
      $("#net").classList.remove("hidden");
      await sleep(Math.min(8000, 1500 + attempt * 1000));
      continue;
    }
    $("#net").classList.add("hidden");
    const ct = r.headers.get("content-type") || "";
    const data = ct.includes("json") ? await r.json() : await r.text();
    if (!r.ok) throw new HttpError(r.status, (data && data.detail) || "Something went wrong");
    return data;
  }
}
window.addEventListener("online", () => $("#net").classList.add("hidden"));

function toast(msg, action, ms = 3200) {
  const t = $("#toast");
  t.innerHTML = `<span>${msg}</span>` + (action ? `<button>${esc(action.label)}</button>` : "");
  if (action) t.querySelector("button").onclick = () => { t.classList.remove("on"); action.fn(); };
  t.classList.add("on");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), ms);
}
function sheet(title, text, okLabel, cancelLabel = "Cancel") {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="sheet"><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row">
      ${cancelLabel ? `<button class="btn ghost" data-v="0">${esc(cancelLabel)}</button>` : ""}<button class="btn primary" data-v="1">${esc(okLabel)}</button></div></div>`;
    m.onclick = (e) => { const b = e.target.closest("[data-v]"); if (b || e.target === m) { m.remove(); resolve(b ? b.dataset.v === "1" : false); } };
    document.body.appendChild(m);
  });
}
function fatal(msg) {
  $("#app").innerHTML = `<div class="screen center"><div class="brand"><div class="mark">${icon("trophy")}</div>
    <div class="kicker">BCD OFFICIAL RANKING ROOM</div><p>${esc(msg)}</p></div></div>`;
}

// ------------------------------------------------------------------ boot & routing
async function boot() {
  if (JOIN) return joinFlow();
  if (!TOKEN) return fatal("Open your personal invitation link to take part.");
  try {
    await flushPending();
    S.me = await api("/me");
  } catch (e) { return fatal(e.message); }
  if (!S.me.preview) { try { localStorage.setItem("rr_mine", TOKEN); } catch (e) {} }
  if (!S.me.registered) return welcome();
  route();
}
window.addEventListener("hashchange", () => S.me && S.me.registered && route());
function route() {
  const h = new URLSearchParams(location.hash.slice(1));
  const c = h.get("c");
  if (c) openComp(+c, h.get("view"), h.get("m")); else home();
}
function go(hash) { if (location.hash === "#" + hash) route(); else location.hash = hash; }

// ------------------------------------------------------------------ welcome
// The group link: one link for everyone. Already joined on this phone? Go straight back to your own place.
async function joinFlow() {
  let mine = null;
  try { mine = localStorage.getItem("rr_mine"); } catch (e) {}
  if (mine) {
    const r = await fetch(`/api/i/${mine}/me`).catch(() => null);
    if (r && r.ok) return location.replace(`/i/${mine}`);
  }
  let info;
  try {
    const r = await fetch(`/api/join/${JOIN}`);
    info = await r.json();
    if (!r.ok) return fatal(info.detail || "This link isn't working.");
  } catch (e) { return fatal("No connection. Check your internet and try again."); }
  S.me = { name: "", telegram: "", age_gate: info.age_gate };
  welcome(async (body) => {
    const r = await fetch(`/api/join/${JOIN}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.detail || "Could not join, try again.");
    try { localStorage.setItem("rr_mine", d.token); } catch (e) {}
    location.replace(`/i/${d.token}`);
  });
}

function welcome(submit) {
  const me = S.me;
  $("#app").innerHTML = `<div class="screen">
    <div class="brand"><div class="mark">${icon("trophy")}</div><div class="kicker">YOU'RE INVITED</div>
      <h1>BCD Official<br>Ranking Room</h1><p>Pick your favourites, head to head, until one is left standing.</p></div>
    <form class="form" id="reg" autocomplete="on" novalidate>
      <div class="field"><label for="nm">YOUR NAME</label><div class="input"><input id="nm" name="name" autocomplete="name" maxlength="60" value="${esc(me.name)}" placeholder="First name or nickname" required></div></div>
      <div class="field"><label for="tg">TELEGRAM USERNAME</label><div class="input" id="tgwrap"><span>@</span><input id="tg" name="telegram" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="33" value="${esc((me.telegram || "").replace(/^@/, "").replace("N/A", ""))}" placeholder="username"></div></div>
      <label class="check"><input type="checkbox" id="notg" ${me.telegram === "N/A" ? "checked" : ""}> I don't have Telegram</label>
      ${me.age_gate ? `<label class="check"><input type="checkbox" id="age"> I am 18 or older</label>` : ""}
      <input class="hp" id="website" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div class="err" id="err"></div>
      <button class="btn primary full" id="go" type="submit">Enter the room</button>
      <div class="fine">Your name and picks are only seen by the organizer.</div>
    </form></div>`;
  const notg = $("#notg"), tg = $("#tg");
  const sync = () => { $("#tgwrap").classList.toggle("disabled", notg.checked); tg.disabled = notg.checked; };
  notg.onchange = sync; sync();
  $("#reg").onsubmit = async (e) => {
    e.preventDefault();
    $("#err").textContent = "";
    $("#go").disabled = true;
    try {
      const body = { name: $("#nm").value, telegram: tg.value, no_telegram: notg.checked, age_ok: $("#age") ? $("#age").checked : true, website: $("#website").value };
      if (submit) return await submit(body);
      S.me = await api("/register", { method: "POST", body }, { retry: false });
      route();
    } catch (er) { $("#err").textContent = er.message || "No connection, try again."; $("#go").disabled = false; }
  };
}

// ------------------------------------------------------------------ home
async function home() {
  stopMedia();
  S.cid = null;
  try { S.me = await api("/me"); } catch (e) { return fatal(e.message); }
  const me = S.me;
  const pct = me.total ? Math.round((100 * me.completed) / me.total) : 0;
  const groups = { in_progress: [], not_started: [], submitted: [] };
  me.competitions.forEach((c) => groups[c.state].push(c));
  const card = (c) => {
    const p = c.state === "submitted" ? 100 : Math.round((100 * c.done) / c.total);
    const pill = c.state === "submitted" ? `<span class="pill done">${icon("check")} SUBMITTED</span>` :
      c.state === "in_progress" ? `<span class="pill going">${p}% DONE</span>` : `<span class="pill">NOT STARTED</span>`;
    return `<button class="comp" data-c="${c.id}"><div class="th">${c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : icon("trophy")}</div>
      <div class="info"><div class="name">${esc(c.name)}</div><div class="meta">${c.entries} entries${c.status === "closed" ? " · closed" : ""}${c.status === "draft" ? " · draft preview" : ""}</div>
      <div style="display:flex;align-items:center;gap:10px"><div class="bar" style="flex:1"><i style="width:${p}%"></i></div>${pill}</div></div></button>`;
  };
  const block = (title, arr) => arr.length ? `<div class="section-title">${title}</div><div class="comps">${arr.map(card).join("")}</div>` : "";
  $("#app").innerHTML = `<div class="screen">
    <div class="top"><div class="hello"><h2>Hey ${esc(me.name.split(" ")[0] || "there")} 👋</h2>
      <div class="muted">${me.preview ? "Preview mode · " : ""}Season ${esc(me.season)} · ${me.completed} of ${me.total} completed</div></div>
      <div class="ring" style="--p:${pct}"><b>${pct}%</b></div></div>
    ${me.competitions.length ? block("CONTINUE", groups.in_progress) + block("TO DO", groups.not_started) + block("COMPLETED", groups.submitted)
      : `<div class="empty">No competitions yet.<br>Come back when the organizer publishes one.</div>`}
  </div>`;
  document.querySelectorAll(".comp").forEach((b) => (b.onclick = () => go(`c=${b.dataset.c}`)));
}

// ------------------------------------------------------------------ competition
async function openComp(cid, view, focus) {
  S.cid = cid;
  try { S.st = await api(`/c/${cid}` + (focus ? `?focus=${encodeURIComponent(focus)}` : "")); }
  catch (e) { toast(esc(e.message)); return home(); }
  render(view, focus);
}
function render(view, focus) {
  const st = S.st;
  if (view === "review") return review();
  if (st.locked || st.run.status === "submitted") return done(false);
  if (!st.current) return st.champion ? review() : done(false);
  if (focus && st.current.id !== focus) return review();
  matchup();
}

function stopMedia() {
  document.querySelectorAll("video").forEach((v) => { try { v.pause(); v.muted = true; v.removeAttribute("src"); v.load(); } catch (e) {} });
  S.soundIdx = null; S.userPicked = false;
}

function layoutFor(m) {
  const narrow = innerWidth < 760;
  const anyLandscape = m.entrants.some((e) => e.media && e.media.w && e.media.h && e.media.w > e.media.h * 1.05);
  if (m.entrants.length === 3) return narrow ? (anyLandscape ? "stack n3" : "n3") : "n3";
  return anyLandscape && narrow ? "stack n2" : "n2";
}

function matchup() {
  stopMedia();
  const st = S.st, m = st.current;
  S.rank = []; S.watched = {}; S.shownAt = performance.now();
  const editing = m.picked && m.picked.length;
  const pct = Math.round((100 * st.done) / st.total);
  const layout = layoutFor(m);
  const rankMode = m.advance > 1;
  const req = st.competition.require_watch_s || 0;
  $("#app").innerHTML = `<div class="play">
    <div class="ph">
      <button class="icon" id="home" aria-label="My competitions">${icon("back")}</button>
      <div class="t"><b>${esc(st.competition.name)}</b><span>${esc(m.round.toUpperCase())}${m.label && !/^R\d+M\d+$/.test(m.label) ? " · " + esc(m.label) : ""}${editing ? " · CHANGING A PICK" : ""}</span></div>
      <button class="icon snd ${S.sound ? "on" : ""}" id="sndall" aria-label="Sound">${icon(S.sound ? "sound" : "mute")}</button>
      <button class="icon" id="brk" aria-label="My bracket">${icon("list")}</button>
    </div>
    <div class="prog"><span>${st.done + 1 > st.total ? st.total : st.done + (editing ? 0 : 1)} / ${st.total}</span><div class="bar"><i style="width:${pct}%"></i></div><span>${pct}%</span></div>
    <div class="arena ${layout}" id="arena">
      ${m.entrants.map((e, i) => cardHTML(e, i, m, rankMode, editing)).join("")}
      ${m.entrants.length === 2 ? `<div class="vs">VS</div>` : ""}
      <div class="swipe-lbl l" id="sl"></div><div class="swipe-lbl r" id="sr"></div>
    </div>
    ${req ? `<div class="watch" id="watch">Watch each clip for ${req} seconds to unlock the picks</div>` : ""}
    ${rankMode ? `<div class="watch">Tap in order: 1st, then 2nd${m.advance > 2 ? ", …" : ""}. The top ${m.advance} go through.</div>` : ""}
    <div class="pf">
      <button class="icon" id="undo" aria-label="Undo last pick" ${st.can_undo ? "" : "disabled"}>${icon("undo")}</button>
      <div class="grow">${editing ? "Pick again to change it" : m.entrants.length === 2 && !layout.includes("stack") ? "Swipe toward your pick, or tap a button" : "Tap the button under your pick"}</div>
      <button class="icon" id="brk2" aria-label="My bracket">${icon("list")}</button>
    </div>
  </div>`;
  $("#home").onclick = () => go("");
  $("#brk").onclick = $("#brk2").onclick = () => go(`c=${st.competition.id}&view=review`);
  $("#undo").onclick = undo;
  $("#sndall").onclick = toggleSoundAll;
  m.entrants.forEach((e, i) => mountMedia(e, i));
  document.querySelectorAll(".pickbtn").forEach((b) => (b.onclick = () => choose(+b.dataset.i)));
  if (m.entrants.length === 2 && !layout.includes("stack")) swipe($("#arena"));
  if (req) gateWatch(req);
  prefetch(st.upcoming);
  if (!S.hintShown && m.entrants.length === 2) {
    S.hintShown = true; localStorage.setItem("rr_hint", "1");
    const h = document.createElement("div"); h.className = "hint"; h.textContent = layout.includes("stack") ? "Tap PICK under your favourite" : "👈 Swipe toward your favourite 👉";
    $("#arena").appendChild(h); setTimeout(() => h.remove(), 3500);
  }
}

function cardHTML(e, i, m, rankMode, editing) {
  const was = editing && m.picked.includes(e.id);
  const stats = (e.notes || []).map((n) => `<span class="note">${esc(n)}</span>`).join("") + (e.stats || []).map((s) => `<span><b>${esc(s.value)}</b>${esc(s.label)}</span>`).join("");
  const ini = (e.name || "?").split(/\s+/).map((w) => (/^\d+$/.test(w) ? w : w[0])).join("").slice(0, 3).toUpperCase();
  const land = e.media && e.media.w > e.media.h * 1.05;
  return `<div class="card ${was ? "was" : ""} ${land ? "land" : ""}" data-i="${i}">
    <div class="media" id="md${i}">
      ${e.media ? `${e.media.thumb ? `<img class="bgblur" src="${esc(e.media.thumb)}" alt=""><img class="poster" src="${esc(e.media.thumb)}" alt="">` : ""}<div class="loading">${e.media.thumb ? "" : "Loading…"}</div>`
        : `<div class="textonly"><div class="ini">${esc(ini)}</div>${e.description ? `<p>${esc(e.description)}</p>` : ""}</div>`}
      ${e.media && e.media.kind === "video" ? `<div class="ctl"><button data-a="snd" aria-label="Sound">${icon("mute")}</button><button data-a="fs" aria-label="Full screen">${icon("full")}</button></div>` : ""}
      <div class="over"><div class="nm">${e.avatar ? `<img class="av" src="${esc(e.avatar)}" alt="">` : ""}${esc(e.name)}</div>${e.media && e.description ? `<div class="ds">${esc(e.description)}</div>` : ""}${stats ? `<div class="stats">${stats}</div>` : ""}</div>
    </div>
    <button class="pickbtn" data-i="${i}" aria-label="Pick ${esc(e.name)}">${was ? "✓ YOUR PICK" : rankMode ? "CHOOSE" : "PICK"}</button>
  </div>`;
}

// ------------------------------------------------------------------ video players
// Video elements are reused from one matchup to the next: once a phone has allowed sound on one (by a tap),
// it stays allowed, so later matchups can start with sound without another tap.
S.pool = S.pool || [];
S.sound = localStorage.getItem("rr_sound") === "1";
function poolVideo(i) {
  let v = S.pool[i];
  if (!v) {
    v = document.createElement("video");
    v.playsInline = true; v.loop = true; v.preload = "auto";
    v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", "");
    S.pool[i] = v;
  }
  ["onplaying", "onloadeddata", "onwaiting", "ontimeupdate", "onseeked", "onloadedmetadata", "onerror", "onclick", "onmouseenter"].forEach((k) => (v[k] = null));
  v._loops = 0; v._last = 0; v._started = false; v._reported = false;
  v.muted = true; v.setAttribute("muted", "");
  return v;
}
function reportClip(e, what, code) {
  if (!e.media || S.reported?.[e.media.id + what]) return;
  (S.reported = S.reported || {})[e.media.id + what] = 1;
  api("/clip_problem", { method: "POST", body: { media_id: e.media.id, what, code } }, { retry: false }).catch(() => {});
}
function mountMedia(e, i) {
  const box = $("#md" + i);
  if (!e.media) return;
  const fallback = `${e.media.src}?t=${encodeURIComponent(TOKEN)}`;
  const tick = setInterval(() => {
    const f = MegaClip.progress(e.media.id), ld = box.querySelector(".loading");
    if (!box.isConnected) return clearInterval(tick);
    if (ld && f != null && f < 1) { ld.classList.add("pct"); ld.innerHTML = `<span>Loading ${Math.round(f * 100)}%</span><i style="width:${Math.round(f * 100)}%"></i>`; }
  }, 250);
  MegaClip.load(e.media, fallback).then(({ url, stream }) => {
    clearInterval(tick);
    if (!box.isConnected) return;
    const ld = box.querySelector(".loading");
    if (ld && !stream) ld.remove();
    if (ld && stream) { ld.classList.remove("pct"); ld.textContent = ""; }
    if (e.media.kind === "image") {
      const img = new Image(); img.className = "full"; img.alt = e.name; img.src = url; box.prepend(img);
      if (!box.querySelector(".bgblur")) { const bg = new Image(); bg.className = "bgblur"; bg.alt = ""; bg.src = url; box.prepend(bg); }
      S.watched[i] = 1e9;
      return;
    }
    const v = poolVideo(i);
    v.src = url;
    box.prepend(v);
    const clearLd = () => { const l = box.querySelector(".loading"); if (l) l.remove(); };
    const slow = setTimeout(() => { if (!v._started && box.isConnected) reportClip(e, "slow", stream ? "stream" : "mega"); }, 20000);
    v.onloadeddata = () => { clearLd(); if (!box.querySelector(".bgblur")) blurFrom(v, box); };
    v.onplaying = () => {
      clearLd(); clearTimeout(slow);
      const poster = box.querySelector(".poster"); if (poster) poster.remove();
      if (!v._started) { v._started = true; if (S.sound && S.soundIdx == null) setSound(i, false); }   // the first video that's ready gets the sound
    };
    v.onwaiting = () => { if (!box.querySelector(".loading")) box.insertAdjacentHTML("afterbegin", `<div class="loading buf"></div>`); };
    v.ontimeupdate = () => {
      if (v.currentTime + 0.4 < v._last) onLoop(i);          // went round again
      v._last = v.currentTime;
      S.watched[i] = Math.max(S.watched[i] || 0, v.currentTime + (v._loops || 0) * (v.duration || 0));
    };
    v.onloadedmetadata = () => { v._dur = v.duration; };
    const p = v.play();
    if (p && p.catch) p.catch(() => showBigPlay(box, v));
    v.onclick = (ev) => {
      ev.stopPropagation();
      if (S.soundIdx === i && !v.muted) { if (v.paused) v.play(); else v.pause(); return; }
      setSound(i, true);                                      // tap a video = listen to this one
    };
    v.onmouseenter = () => { if (S.sound && matchMedia("(hover: hover)").matches) setSound(i, false); };
    v.onerror = async () => {
      clearTimeout(slow);
      const code = v.error ? v.error.code : 0;
      let what = code === 3 ? "decode" : "load";
      if (code === 4 && stream) {                             // server fine? then the phone can't play this format
        try { const r = await fetch(url, { headers: { Range: "bytes=0-1" } }); if (r.ok) what = "decode"; } catch (x) {}
      } else if (code === 4) what = "decode";
      reportClip(e, what, String(code));
      clearLd();
      box.insertAdjacentHTML("afterbegin", `<div class="loading">${what === "decode" ? "This video can't play on this phone. You can still pick." : `Couldn't load this clip. <a href="#" style="color:var(--gold)">Try again</a>`}</div>`);
      const a = box.querySelector(".loading a");
      if (a) a.onclick = (ev2) => { ev2.preventDefault(); box.querySelector(".loading").remove(); mountMedia(e, i); };
      S.watched[i] = 1e9;
    };
    const ctl = box.querySelector(".ctl");
    ctl.querySelector('[data-a="snd"]').onclick = (ev) => {
      ev.stopPropagation();
      if (S.soundIdx === i && !v.muted) { setSound(null, true); S.sound = false; localStorage.setItem("rr_sound", "0"); paintSoundBtn(); }
      else setSound(i, true);
    };
    ctl.querySelector('[data-a="fs"]').onclick = (ev) => { ev.stopPropagation(); fullscreen(v); };
  }).catch(() => {
    clearInterval(tick);
    if (!box.isConnected) return;
    reportClip(e, "load", "mega+pc");
    const ld = box.querySelector(".loading");
    if (ld) { ld.style.animation = "none"; ld.innerHTML = `<span>Couldn't load this clip.<br><a href="#" style="color:var(--gold)">Try again</a></span>`;
      ld.querySelector("a").onclick = (ev) => { ev.preventDefault(); ld.innerHTML = "Loading…"; mountMedia(e, i); }; }
    S.watched[i] = 1e9;   // never block a pick because a clip failed
  });
}
// Sound: one video at a time. Turn it on once and it stays on: each matchup starts with the left (or top) video's
// sound, hands over to the next one after it has played through, and tapping (or hovering on a computer) a video
// switches to it.
function cardVideos() { return [...document.querySelectorAll(".card")].map((c) => c.querySelector("video")); }
function setSound(i, byUser) {
  const vids = cardVideos();
  vids.forEach((o, j) => { if (o && j !== i) o.muted = true; });
  document.querySelectorAll(".chip-snd").forEach((c) => c.remove());
  S.soundIdx = i;
  if (byUser && i != null) { S.sound = true; localStorage.setItem("rr_sound", "1"); S.userPicked = true; }
  const v = i == null ? null : vids[i];
  if (v) {
    v.muted = false; v.removeAttribute("muted");
    const p = v.play();
    if (p && p.catch) p.catch(() => {                        // this phone wants a tap first
      v.muted = true; v.play().catch(() => {});
      const box = v.closest(".media");
      if (box && !box.querySelector(".chip-snd")) {
        const b = document.createElement("button"); b.className = "chip-snd"; b.innerHTML = `${icon("sound")}<span>Tap for sound</span>`;
        b.onclick = (ev) => { ev.stopPropagation(); setSound(i, true); };
        box.appendChild(b);
      }
    });
  }
  document.querySelectorAll('.ctl [data-a="snd"]').forEach((b, j) => (b.innerHTML = icon(i === j && v && !v.muted ? "sound" : "mute")));
  paintSoundBtn();
}
function onLoop(i) {
  const vids = cardVideos();
  if (vids[i]) vids[i]._loops = (vids[i]._loops || 0) + 1;
  if (!S.sound || S.soundIdx !== i || S.userPicked) return;
  const n = vids.length, next = (i + 1) % n;
  if (vids[next] && vids[next].readyState >= 2) { setSound(next, false); vids[next].currentTime = 0; }
}
function paintSoundBtn() {
  const b = $("#sndall");
  if (b) { b.innerHTML = icon(S.sound ? "sound" : "mute"); b.classList.toggle("on", S.sound); b.setAttribute("aria-label", S.sound ? "Sound on" : "Sound off"); }
}
function toggleSoundAll() {
  S.sound = !S.sound; localStorage.setItem("rr_sound", S.sound ? "1" : "0");
  if (S.sound) { S.userPicked = false; setSound(S.soundIdx ?? 0, false); toast("Sound on: one video at a time. Tap a video to hear it."); }
  else { setSound(null, false); toast("Sound off"); }
}
function blurFrom(v, box) {
  // No preview picture yet: paint the first frame, small, as the blurred background.
  try {
    const c = document.createElement("canvas"); c.width = 48; c.height = 48; c.className = "bgblur";
    c.getContext("2d").drawImage(v, 0, 0, 48, 48);
    box.prepend(c);
  } catch (e) {}
}
function showBigPlay(box, v) {
  const b = document.createElement("div"); b.className = "bigplay"; b.innerHTML = icon("play");
  b.onclick = (ev) => { ev.stopPropagation(); v.play(); b.remove(); };
  box.appendChild(b);
}
function fullscreen(v) {
  if (v.requestFullscreen) v.requestFullscreen().catch(() => v.webkitEnterFullscreen && v.webkitEnterFullscreen());
  else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  else if (v.webkitRequestFullscreen) v.webkitRequestFullscreen();
}
function prefetch(list) {
  (list || []).forEach((m) => m.entrants.forEach((e) => e.media && MegaClip.load(e.media, `${e.media.src}?t=${encodeURIComponent(TOKEN)}`, { prefetch: true }).catch(() => {})));
}
function gateWatch(req) {
  const btns = document.querySelectorAll(".pickbtn");
  btns.forEach((b) => (b.disabled = true));
  const tick = setInterval(() => {
    if (!document.body.contains(btns[0])) return clearInterval(tick);
    const n = S.st.current.entrants.length;
    let ok = true;
    for (let i = 0; i < n; i++) {
      const v = $("#md" + i) && $("#md" + i).querySelector("video");
      const need = v && v.duration ? Math.min(req, v.duration * 0.9) : req;
      if ((S.watched[i] || 0) < need) ok = false;
    }
    if (ok) { btns.forEach((b) => (b.disabled = false)); const w = $("#watch"); if (w) w.textContent = "Picks unlocked"; clearInterval(tick); }
  }, 300);
}

// ------------------------------------------------------------------ swipe
function swipe(arena) {
  let x0 = null, y0 = 0, t0 = 0, dragging = false, dx = 0;
  const cards = arena.querySelectorAll(".card");
  const sl = $("#sl"), sr = $("#sr");
  const names = S.st.current.entrants.map((e) => e.name);
  arena.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || S.busy || (e.pointerType === "mouse" && e.button !== 0)) return;
    x0 = e.clientX; y0 = e.clientY; t0 = performance.now(); dragging = false; dx = 0;
  });
  arena.addEventListener("pointermove", (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0; const dy = e.clientY - y0;
    if (!dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) { dragging = true; try { arena.setPointerCapture(e.pointerId); } catch (er) {} }
    if (!dragging) return;
    e.preventDefault();
    const side = dx < 0 ? 0 : 1, k = Math.min(1, Math.abs(dx) / 110);
    cards.forEach((c, i) => {
      c.style.transform = `translateX(${dx * 0.25}px) ${i === side ? `scale(${1 + 0.04 * k})` : `scale(${1 - 0.05 * k})`}`;
      c.style.opacity = i === side ? 1 : 1 - 0.45 * k;
      c.classList.toggle("lean", i === side && k > 0.6);
    });
    sl.style.opacity = side === 0 ? k : 0; sr.style.opacity = side === 1 ? k : 0;
    sl.textContent = "← " + names[0]; sr.textContent = names[1] + " →";
  });
  const end = () => {
    if (x0 === null) return;
    const v = Math.abs(dx) / Math.max(1, performance.now() - t0);
    const fire = dragging && (Math.abs(dx) > 90 || (v > 0.6 && Math.abs(dx) > 40));
    cards.forEach((c) => { c.style.transform = ""; c.style.opacity = ""; c.classList.remove("lean"); });
    sl.style.opacity = sr.style.opacity = 0;
    x0 = null;
    if (fire) choose(dx < 0 ? 0 : 1);
  };
  arena.addEventListener("pointerup", end);
  arena.addEventListener("pointercancel", end);
}

// ------------------------------------------------------------------ picking
async function choose(i) {
  if (S.busy) return;
  S.pool.forEach((v) => { try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (x) {} });   // a tap: lets this phone play these with sound later
  const m = S.st.current;
  const e = m.entrants[i];
  if (m.advance > 1) {                                  // rank mode: 1st, 2nd…
    const k = S.rank.indexOf(e.id);
    if (k >= 0) S.rank.splice(k, 1); else S.rank.push(e.id);
    document.querySelectorAll(".card").forEach((c, j) => {
      const r = S.rank.indexOf(m.entrants[j].id);
      c.querySelector(".rank")?.remove();
      if (r >= 0) c.insertAdjacentHTML("afterbegin", `<div class="rank">${r + 1}${["st", "nd", "rd"][r] || "th"}</div>`);
    });
    if (S.rank.length < m.advance) return;
    return submitPick([...S.rank], document.querySelector(`.card[data-i="${m.entrants.findIndex((x) => x.id === S.rank[0])}"]`));
  }
  return submitPick([e.id], document.querySelector(`.card[data-i="${i}"]`));
}

async function submitPick(ranking, winCard) {
  const st = S.st, m = st.current;
  const editing = m.picked && m.picked.length;
  if (editing && m.picked.join() === ranking.join()) { go(`c=${st.competition.id}&view=review`); return; }
  if (editing) {
    try {
      const pc = await api(`/c/${st.competition.id}/preview_change`, { method: "POST", body: { match_id: m.id, ranking } });
      if (pc.cleared > 0 && !(await sheet("Change this pick?", `This also resets ${pc.cleared} later matchup${pc.cleared > 1 ? "s" : ""} that depended on it. You'll pick ${pc.cleared > 1 ? "those" : "it"} again.`, "Change it")))
        return;
    } catch (e) { toast(esc(e.message)); return; }
  }
  S.busy = true;
  document.querySelectorAll(".card").forEach((c) => c.classList.add(c === winCard ? "win" : "lose"));
  if (winCard) winCard.insertAdjacentHTML("beforeend", `<div class="stamp"><div>${icon("check")}</div></div>`);
  if (navigator.vibrate) try { navigator.vibrate(18); } catch (e) {}
  const body = { match_id: m.id, ranking, client_id: uid(), decided_ms: Math.round(performance.now() - S.shownAt) };
  localStorage.setItem(PENDING, JSON.stringify({ cid: st.competition.id, body }));
  const anim = sleep(520);
  let res;
  try {
    res = await api(`/c/${st.competition.id}/pick`, { method: "POST", body });
  } catch (e) {
    localStorage.removeItem(PENDING);
    S.busy = false;
    toast(esc(e.message));
    return openComp(st.competition.id);
  }
  localStorage.removeItem(PENDING);
  await anim;
  S.busy = false;
  S.st = res;
  const name = m.entrants.find((x) => x.id === ranking[0]).name;
  toast(res.cleared && res.cleared.length ? `Changed · ${res.cleared.length} later pick${res.cleared.length > 1 ? "s" : ""} reset` : `${esc(name)} advances ✓`,
    { label: "Undo", fn: undo }, 2600);
  if (editing) { history.replaceState(null, "", `#c=${st.competition.id}`); }
  render();
}

async function flushPending() {
  const raw = localStorage.getItem(PENDING);
  if (!raw) return;
  try {
    const p = JSON.parse(raw);
    await api(`/c/${p.cid}/pick`, { method: "POST", body: p.body });
  } catch (e) { /* the match may have changed; the server state wins */ }
  localStorage.removeItem(PENDING);
}

async function undo() {
  if (S.busy || !S.cid) return;
  S.busy = true;
  try { S.st = await api(`/c/${S.cid}/undo`, { method: "POST" }); }
  catch (e) { S.busy = false; return toast(esc(e.message)); }
  S.busy = false;
  toast("Last pick undone");
  history.replaceState(null, "", `#c=${S.cid}`);
  matchup();
}

// ------------------------------------------------------------------ review & submit
function review() {
  stopMedia();
  const st = S.st;
  const nm = (id) => esc(st.names[id] || "?");
  const locked = st.locked;
  const rows = st.rounds.filter((r) => r.matches.length).map((r) => `<div class="round"><h3>${esc(r.name.toUpperCase())}</h3>
    ${r.matches.map((m) => {
      if (m.state === "waiting") return `<div class="mrow open"><div class="who l">Waiting for earlier picks</div></div>`;
      const who = m.entrants.map((e) => m.ranking.includes(e) ? `<span class="w">✓ ${nm(e)}</span>` : `<span class="l">${nm(e)}</span>`).join(" <span class='l'>vs</span> ");
      const btn = locked ? "" : m.state === "decided" ? `<button data-m="${m.id}">Change</button>` : `<button data-m="${m.id}">Pick</button>`;
      return `<div class="mrow ${m.state === "open" ? "open" : ""}"><div class="who">${who}</div>${btn}</div>`;
    }).join("")}</div>`).join("");
  const can = st.champion && !locked && st.run.status !== "submitted";
  $("#app").innerHTML = `<div class="screen" style="padding-bottom:0">
    <div class="ph" style="margin-bottom:14px"><button class="icon" id="back">${icon("back")}</button>
      <div class="t"><b>${esc(st.competition.name)}</b><span>MY BRACKET · ${st.done}/${st.total}</span></div><span style="width:42px"></span></div>
    ${st.champion ? `<div class="champ" style="margin:6px 0 20px"><div class="crown">YOUR CHAMPION</div><div class="pic" style="width:120px;height:150px">${st.champion.thumb ? `<img src="${esc(st.champion.thumb)}" alt="">` : icon("trophy")}</div><h2 style="font-size:24px">${esc(st.champion.name)}</h2></div>` : ""}
    <div class="rounds">${rows}</div>
    <div class="dock">${can ? `<button class="btn primary" id="submit">Submit my bracket</button>` :
      st.run.status === "submitted" ? `<button class="btn ghost" id="home2">Submitted ✓ · Back</button>` :
      `<button class="btn primary" id="cont">${st.current ? "Continue picking" : "Back"}</button>`}</div></div>`;
  $("#back").onclick = () => (st.current && !locked ? go(`c=${st.competition.id}`) : go(""));
  document.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => go(`c=${st.competition.id}&m=${b.dataset.m}`)));
  if ($("#cont")) $("#cont").onclick = () => (st.current ? go(`c=${st.competition.id}`) : go(""));
  if ($("#home2")) $("#home2").onclick = () => go("");
  if ($("#submit")) $("#submit").onclick = async () => {
    if (!(await sheet("Submit your bracket?", st.competition.allow_edit_after_submit ? "You can still change picks until the competition closes." :
      "After submitting, your picks are final.", "Submit"))) return;
    $("#submit").disabled = true;
    try { S.st = await api(`/c/${st.competition.id}/submit`, { method: "POST" }); done(true); }
    catch (e) { toast(esc(e.message)); $("#submit").disabled = false; }
  };
}

function done(celebrate) {
  stopMedia();
  const st = S.st, c = st.champion;
  $("#app").innerHTML = `<div class="screen center">
    <div class="champ">${c ? `<div class="crown">YOUR CHAMPION</div><div class="pic">${c.thumb ? `<img src="${esc(c.thumb)}" alt="">` : `<svg style="width:70px;height:70px;color:var(--gold)"><use href="#i-trophy"/></svg>`}</div>
      <h2>${esc(c.name)}</h2>` : `<h2>All done</h2>`}
      <p class="muted" style="margin:4px 0 18px">${st.run.status === "submitted" ? "Your bracket is submitted. Thank you!" : st.competition.status === "closed" ? "This competition is closed." : ""}</p></div>
    <div class="form"><button class="btn primary full" id="h">Back to my competitions</button>
      <button class="btn ghost full" id="r">See my bracket</button></div></div>`;
  $("#h").onclick = () => go("");
  $("#r").onclick = () => go(`c=${st.competition.id}&view=review`);
  if (celebrate) confetti();
}
function confetti() {
  const box = document.createElement("div"); box.className = "confetti";
  const cols = ["#f5c451", "#ff9f43", "#3ddc97", "#7aa2ff", "#ff5d6c", "#fff"];
  for (let i = 0; i < 90; i++) {
    const p = document.createElement("i");
    p.style.left = Math.random() * 100 + "vw"; p.style.background = cols[i % cols.length];
    p.style.animationDuration = 1.6 + Math.random() * 1.8 + "s"; p.style.animationDelay = Math.random() * 0.4 + "s";
    box.appendChild(p);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 4200);
}

// ------------------------------------------------------------------ keyboard (desktop) & telemetry
document.addEventListener("keydown", (e) => {
  if (!S.st || !S.st.current || !document.querySelector(".arena") || e.target.tagName === "INPUT") return;
  if (e.key === "ArrowLeft" || e.key === "1") choose(0);
  else if (e.key === "ArrowRight" || e.key === "2") choose(1);
  else if (e.key === "3" && S.st.current.size === 3) choose(2);
  else if ((e.key === "z" && (e.ctrlKey || e.metaKey)) || e.key === "Backspace") undo();
});
setInterval(() => {
  const s = MegaClip.takeStats();
  if (Object.values(s).some((v) => v > 0)) api("/telemetry", { method: "POST", body: s }, { retry: false }).catch(() => {});
}, 30000);

boot();
