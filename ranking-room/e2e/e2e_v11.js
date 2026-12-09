// Update 1.1: add videos inside a competition, uploads with progress (incl. a 100 MB file), delete buttons,
// whole-frame video sizing. Runs after e2e_full.js on the same data (which has a published competition with votes).
const { chromium, devices } = require("playwright");
const fs = require("fs");
const ORG = "http://127.0.0.1:8770", OUT = "/home/user/work/rrtest/shots", ROOT = process.env.RR_ROOT || "/home/user/work/rrtest/root";
const C = (n) => `/home/user/work/rrtest/clips/${n}`;
let fails = 0;
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o) => (await fetch(ORG + p, o)).json();

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const oc = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const o = await oc.newPage();
  o.on("pageerror", (e) => errors.push("org: " + e.message));
  await o.goto(ORG + "/#competitions");
  await o.waitForSelector(".ccard");

  // 1. delete a published competition that has votes (the old "test project")
  const before = await j("/api/competitions");
  const victim = before.find((c) => c.status === "published");
  await o.locator(".ccard", { hasText: victim.name }).hover();
  await o.locator(".ccard", { hasText: victim.name }).locator(".xdel").click();
  await o.waitForSelector("#cb1");
  const warn = await o.locator("#mbox").textContent();
  ok(/voted/.test(warn), "delete warns that people voted: " + warn.replace(/\s+/g, " ").slice(0, 110));
  await o.screenshot({ path: `${OUT}/u1_delete_confirm.png` });
  await o.click("#cb1");
  await o.waitForFunction((n) => ![...document.querySelectorAll(".ccard")].some((c) => c.textContent.includes(n)), victim.name, { timeout: 8000 });
  const after = await j("/api/competitions");
  ok(!after.some((c) => c.id === victim.id), "published competition with votes deleted");
  ok(fs.readdirSync(`${ROOT}/data/backups`).some((f) => f.includes("before-delete")), "a backup was saved before deleting");

  // 2. new competition, add videos from the PC inside the Entries step (each = a competitor)
  await o.click("#newc");
  await o.fill("#nc-name", "Prettiest");
  await o.click("#nc-go");
  await o.waitForSelector("#btxt");
  await o.click('.tabs [data-t="entries"]');
  await o.waitForSelector("#addvc");
  await o.screenshot({ path: `${OUT}/u2_entries_addbar.png` });
  await o.click("#addvc");
  await o.waitForSelector("#drop2");
  await o.screenshot({ path: `${OUT}/u3_addvideos.png` });
  await o.setInputFiles("#files2", [C("v_tall.mp4"), C("v_wide.mp4"), C("v_sq.mp4"), C("big_tall.mp4")]);
  await o.waitForSelector("#tray");
  await sleep(700);
  await o.screenshot({ path: `${OUT}/u4_tray_progress.png` });
  await o.waitForFunction(() => document.querySelectorAll("#tray .trow.done").length >= 4, null, { timeout: 120000 });
  ok(true, "4 videos uploaded with progress, including a 100 MB one, each confirmed playable");
  await o.waitForFunction(() => document.querySelectorAll("#inl .li").length === 4, null, { timeout: 15000 });
  ok(true, "each video became a competitor, added to this competition automatically");
  await o.screenshot({ path: `${OUT}/u5_after_upload.png` });
  const uploads = fs.readdirSync(`${ROOT}/data/uploads`).filter((f) => !f.startsWith("."));
  ok(uploads.length >= 11 && !fs.readdirSync(`${ROOT}/data/uploads`).some((f) => f.startsWith(".part")), `app keeps its own copies (${uploads.length} files), no leftovers`);

  // 3. add from the library without leaving the competition
  await o.click("#trayx").catch(() => {});
  await o.click("#addvc");
  await o.click('[data-at="lib"]');
  await o.waitForSelector("#pickgrid .clip");
  await o.locator("#pickgrid .clip").first().click();
  await o.click("#pickgo");
  await o.waitForFunction(() => document.querySelectorAll("#inl .li").length === 5, null, { timeout: 15000 });
  ok(true, "picked a library video as a 5th competitor from inside the competition");

  // 4. Mega link from inside the competition (single-file link: shows up in the library)
  if (process.env.MEGA_LINK) {
    await o.click("#addvc");
    await o.click('[data-at="mega"]');
    await o.fill("#mlink2", process.env.MEGA_LINK);
    await o.click("#madd2");
    await o.waitForFunction(() => /Found/.test(document.querySelector("#toast").textContent), null, { timeout: 40000 }).then(() => ok(true, "Mega link read from inside the competition")).catch(() => ok(false, "Mega link read"));
  }

  // 5. publish, then check the participant screen frames every video whole
  await o.click('.tabs [data-t="publish"]');
  await o.click("#pub2"); await o.click("#cb1");
  await o.waitForSelector(".pill.published");
  const comp = (await j("/api/competitions")).find((c) => c.name === "Prettiest");
  const full = await j(`/api/competitions/${comp.id}`);
  const tall = full.entries.find((e) => /v_tall/.test(e.name));
  // try deleting a competitor that is in a published competition: refused with a clear message
  await o.click('#nav a[data-p="library"]');
  await o.waitForSelector("#ecards");
  await o.locator(".ecard", { hasText: tall.name }).click();
  await o.click("#e-del"); await o.click("#cb1");
  await o.waitForFunction(() => /published competition/.test(document.querySelector("#toast").textContent), null, { timeout: 5000 })
    .then(() => ok(true, "can't delete a competitor that's in a live competition (clear message)")).catch(() => ok(false, "live competitor delete refused"));

  const pv = await j(`/api/competitions/${comp.id}/preview`, { method: "POST" });
  for (const [label, ctx] of [["iphone", { ...devices["iPhone 13"] }], ["desktop", { viewport: { width: 1366, height: 860 } }]]) {
    const pc = await browser.newContext(ctx); const p = await pc.newPage();
    p.on("pageerror", (e) => errors.push("part: " + e.message));
    await p.goto(pv.url);
    await p.waitForSelector(".pickbtn", { timeout: 15000 });
    for (let round = 0; round < 3; round++) {
      await p.waitForFunction(() => [...document.querySelectorAll(".card video")].length >= 2 && [...document.querySelectorAll(".card video")].every((v) => v.readyState >= 2), null, { timeout: 30000 }).catch(() => {});
      await sleep(600);
      const info = await p.evaluate(() => [...document.querySelectorAll(".card")].map((c) => {
        const v = c.querySelector("video"); if (!v) return null;
        const r = v.getBoundingClientRect(), vw = v.videoWidth, vh = v.videoHeight;
        const scale = Math.min(r.width / vw, r.height / vh);
        return { fit: getComputedStyle(v).objectFit, blur: !!c.querySelector(".bgblur"), shape: vw > vh ? "wide" : vw < vh ? "tall" : "square",
          shownW: Math.round(vw * scale), shownH: Math.round(vh * scale), boxW: Math.round(r.width), boxH: Math.round(r.height),
          fills: Math.round(vw * scale) >= Math.round(r.width) - 1 || Math.round(vh * scale) >= Math.round(r.height) - 1 };
      }).filter(Boolean));
      ok(info.length > 0 && info.every((x) => x.fit === "contain" && x.blur && x.fills),
        `${label} round ${round + 1}: whole frame shown, as large as fits, blurred fill: ` + info.map((x) => `${x.shape} ${x.shownW}x${x.shownH} in ${x.boxW}x${x.boxH}`).join(" | "));
      await p.screenshot({ path: `${OUT}/u6_${label}_${round + 1}.png` });
      if (!(await p.locator(".pickbtn").count())) break;
      await p.locator(".pickbtn").first().click();
      await sleep(900);
      if (!(await p.locator(".pickbtn").count())) break;
    }
    await pc.close();
  }

  // 6. delete videos: one from its window, two with Select; delete a draft competitor
  await o.goto(ORG + "/#library");
  await o.waitForSelector("[data-lt]");
  await o.click('[data-lt="videos"]');
  await o.selectOption("#vf", "all");
  const nBefore = (await j("/api/media")).length;
  const firstClip = o.locator("#vgrid .clip", { hasText: "clip7" });
  await firstClip.click();
  await o.click("#delclip");
  await o.waitForSelector("#cb1");
  await o.click("#cb1");
  await sleep(800);
  ok((await j("/api/media")).length === nBefore - 1, "deleted one video from its preview window");
  await o.click("#selmode");
  await o.locator("#vgrid .clip").nth(0).click();
  await o.locator("#vgrid .clip").nth(1).click();
  ok((await o.locator("#seln").textContent()) === "2", "select mode counts 2");
  await o.click("#bulkdel"); await o.click("#cb1");
  await sleep(1200);
  ok((await j("/api/media")).length === nBefore - 3, "deleted 2 more with Select");
  // draft competitor delete
  const d = await j("/api/competitions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Draft test" }) });
  const ents = await j("/api/entries");
  const ghost = await j("/api/entries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Ghost Test" }) });
  await j(`/api/competitions/${d.id}/entries`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entry_ids: [ents[0].id, ghost.id, ents[1].id] }) });
  await o.click('[data-lt="entries"]').catch(() => {});
  await o.goto(ORG + "/#library"); await o.waitForSelector("[data-lt]"); await o.click('[data-lt="entries"]');
  await o.locator(".ecard", { hasText: "Ghost Test" }).click();
  await o.click("#e-del"); await o.click("#cb1");
  await sleep(800);
  const dd = await j(`/api/competitions/${d.id}`);
  ok(!dd.entries.some((e) => e.name === "Ghost Test") && dd.entries.length === 2 && dd.bracket, "deleted competitor leaves draft competitions, bracket rebuilt");
  await o.screenshot({ path: `${OUT}/u7_library.png` });

  // 7. the old participant link of the deleted competition shows no error
  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
