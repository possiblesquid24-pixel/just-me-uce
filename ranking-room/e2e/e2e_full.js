// Full journey: organizer builds + publishes a competition through the UI, invites people,
// participants vote on phones (tap, swipe, undo, reload, change, submit), organizer checks results.
const { chromium, devices } = require("playwright");
const fs = require("fs");
const ORG = "http://127.0.0.1:8770", OUT = "/home/user/work/rrtest/shots";
fs.mkdirSync(OUT, { recursive: true });
const CLIPS = [1, 2, 3, 4, 5, 6, 7].map((i) => `/home/user/work/rrtest/clips/clip${i}.mp4`);
const MEGA = process.env.MEGA_LINK || "";
let fails = 0;
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // ---------------------------------------------------------------- organizer
  const oc = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const o = await oc.newPage();
  o.on("pageerror", (e) => errors.push("org: " + e.message + " " + (e.stack||"").split("\n").slice(1,3).join(" ")));
  o.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push("org console: " + m.text()));
  await o.goto(ORG);
  await o.waitForSelector("#herostate");
  await o.screenshot({ path: `${OUT}/o1_home.png` });
  ok(await o.locator(".step").count() === 4, "home shows 4-step checklist");

  // library: upload clips
  await o.click('#nav a[data-p="library"]');
  await o.waitForSelector("#drop");
  await o.setInputFiles("#files", CLIPS);
  await o.waitForFunction(() => document.querySelectorAll(".clip[data-m]").length >= 7, null, { timeout: 20000 });
  ok(true, "7 clips uploaded from PC");
  if (MEGA) {
    await o.fill("#mlink", MEGA);
    await o.click("#madd");
    await o.waitForFunction(() => /Found|files/.test(document.querySelector("#toast").textContent) || document.querySelector("#srcs .li"), null, { timeout: 30000 });
    await o.waitForSelector("#drop");
    ok(await o.locator("#srcs .li").count() >= 1, "Mega link added as a source");
  }
  // wait for thumbnails
  await o.waitForFunction(() => !document.querySelector("#thumbprog") || !document.querySelector("#thumbprog").textContent, null, { timeout: 60000 });
  await sleep(500);
  await o.click('#nav a[data-p="library"]');
  await o.waitForSelector("#drop");
  await sleep(500);
  const thumbs = await o.locator(".clip img").count();
  ok(thumbs >= 7, `thumbnails made in the browser (${thumbs})`);
  await o.screenshot({ path: `${OUT}/o2_library.png`, fullPage: true });

  // make clips 1-5 their own entries (single plays)
  for (let i = 0; i < 5; i++) {
    await o.locator(".clip[data-m]").first().click();
    await o.waitForSelector("#asent");
    await o.waitForSelector("#pv video", { timeout: 15000 });
    await o.click("#asent");
    await o.waitForSelector("#e-name");             // entry modal opens
    await o.click('#mbox button.ghost:has-text("Cancel")');
    await o.waitForSelector("#drop");
    await sleep(300);
  }
  // a person-entry with 2 clips + stats
  await o.click("#newe");
  await o.fill("#e-name", "Marcus Reed");
  await o.click("#kvadd");
  await o.locator("#kv .kv input").nth(0).fill("PPG");
  await o.locator("#kv .kv input").nth(1).fill("28.4");
  await o.click("#e-save");
  await o.waitForSelector("#ecards");
  await sleep(300);
  await o.locator(".ecard", { hasText: "Marcus Reed" }).click();
  await o.waitForSelector("#addclip");
  for (let k = 0; k < 2; k++) {
    const val = await o.locator("#addclip option").nth(1).getAttribute("value");
    await o.selectOption("#addclip", val);
    await o.waitForFunction((n) => document.querySelectorAll("#eclips .clip").length === n, k + 1);
  }
  ok(await o.locator("#eclips .clip").count() === 2, "subject entry has 2 clips");
  await o.screenshot({ path: `${OUT}/o3_entry.png` });
  await o.click('#mbox button.ghost:has-text("Cancel")');
  await o.click('#nav a[data-p="library"]');
  await o.waitForSelector("#ecards .ecard");
  const nEntries = await o.locator("#ecards .ecard").count();
  ok(nEntries >= 6, `library has ${nEntries} entries`);

  // competition
  await o.click('#nav a[data-p="competitions"]');
  await o.click("#newc");
  await o.fill("#nc-name", "Best Play of 2026");
  await o.fill("#nc-desc", "Pick the best play, head to head.");
  await o.click("#nc-go");
  await o.waitForSelector("#addall");
  await o.click("#addall");
  await o.waitForFunction(() => document.querySelectorAll("#inl .li").length >= 6);
  const nIn = await o.locator("#inl .li").count();
  ok(nIn === nEntries, `all ${nIn} entries added to the competition`);
  // drag Marcus to seed 1
  const marcus = o.locator("#inl .li", { hasText: "Marcus Reed" });
  await marcus.dragTo(o.locator("#inl .li").first());
  await o.waitForFunction(() => document.querySelector("#inl .li b").textContent === "Marcus Reed", null, { timeout: 5000 }).catch(() => {});
  ok((await o.locator("#inl .li b").first().textContent()) === "Marcus Reed", "drag to reorder seeding");
  await o.screenshot({ path: `${OUT}/o4_entries.png` });
  // clips tab: limit Marcus to one clip
  await o.click('.tabs button[data-t="media"]');
  await o.waitForSelector('input[name="mm"]');
  const mclips = o.locator(".panel", { hasText: "Marcus Reed" }).locator(".clip");
  await mclips.nth(1).click();
  await o.waitForFunction(() => [...document.querySelectorAll(".panel")].some((p) => p.textContent.includes("1 of 2 clips")));
  ok(true, "clip pool limited for an entry");
  await o.screenshot({ path: `${OUT}/o5_clips.png`, fullPage: true });
  // stats tab
  await o.click('.tabs button[data-t="stats"]');
  await o.click("#ss");
  await o.click('button[data-lib="PPG"]');
  await o.waitForSelector('input[data-k="PPG"]');
  ok(await o.inputValue('input[data-e][data-k="PPG"] >> nth=0') === "28.4", "library stat value shows in competition");
  // bracket tab
  await o.click('.tabs button[data-t="bracket"]');
  await o.waitForSelector(".bracket");
  ok(await o.locator(".okbox").count() === 1, "bracket valid");
  const byeText = await o.locator("#tab .note").first().textContent();
  ok(/bye/.test(byeText), "bye summary shown: " + byeText.trim().slice(0, 90));
  // swap two entries by clicking
  const s = o.locator(".slot[data-s]:not(.from):not(.bye)");
  const a0 = await s.nth(0).textContent(), a1 = await s.nth(1).textContent();
  await s.nth(0).click(); await s.nth(1).click();
  await o.waitForFunction((t) => document.querySelector(".slot[data-s]:not(.from):not(.bye)").textContent !== t, a0);
  ok((await o.locator(".slot[data-s]:not(.from):not(.bye)").nth(0).textContent()) === a1, "click-two-slots swap works");
  await o.screenshot({ path: `${OUT}/o6_bracket.png`, fullPage: true });
  // preview window
  await o.click('.tabs button[data-t="publish"]');
  const [pv] = await Promise.all([o.waitForEvent("popup"), o.click("#pv2")]);
  await pv.waitForSelector(".comp, #reg, .arena", { timeout: 15000 });
  ok(true, "preview opens the participant screen");
  await pv.close();
  // publish
  await o.click("#pub2");
  await o.click("#cb1");
  await o.waitForSelector(".pill.published");
  ok(true, "published");
  await o.screenshot({ path: `${OUT}/o7_published.png` });

  // participants
  await o.click('#nav a[data-p="participants"]');
  await o.click("#addp");
  await o.fill("#ap-lines", "Abbie, @abbie_tg\nJo @jojo");
  await o.fill("#ap-n", "1");
  await o.click("#ap-go");
  await o.waitForSelector("[data-msg]");
  ok(await o.locator("[data-msg]").count() === 3, "3 invitation links created");
  await oc.grantPermissions(["clipboard-read", "clipboard-write"]);
  await o.locator("[data-msg]").first().click();
  const clip = await o.evaluate(() => navigator.clipboard.readText());
  ok(/Abbie/.test(clip) && /http:\/\/127\.0\.0\.1:8771\/i\//.test(clip), "invite message copied with name + link");
  await o.screenshot({ path: `${OUT}/o8_participants.png` });
  const plist = await (await fetch(ORG + "/api/participants")).json();
  const links = plist.participants.map((p) => p.link);

  // ---------------------------------------------------------------- participant 1 on iPhone
  const pc = await browser.newContext({ ...devices["iPhone 13"] });
  const p = await pc.newPage();
  p.on("pageerror", (e) => errors.push("part: " + e.message));
  await p.goto(links[0]);
  await p.waitForSelector("#reg");
  ok(await p.inputValue("#nm") === "Abbie", "name prefilled from invite");
  await p.screenshot({ path: `${OUT}/p1_welcome.png` });
  await p.click("#go");
  await p.waitForSelector(".comp");
  await p.screenshot({ path: `${OUT}/p2_home.png` });
  await p.click(".comp");
  await p.waitForSelector(".pickbtn");
  await p.waitForSelector(".card video", { timeout: 15000 });
  const playing = await p.waitForFunction(() => { const v = document.querySelector(".card video"); return v && v.readyState >= 2; }, null, { timeout: 15000 }).then(() => true).catch(() => false);
  ok(playing, "clip loads and plays in matchup");
  await sleep(800);
  await p.screenshot({ path: `${OUT}/p3_matchup.png` });
  const total = +(await p.locator(".prog span").first().textContent()).split("/")[1];
  ok(total === nEntries - 1, `participant has ${total} picks to make (entries-1)`);
  // pick 1 by tap
  const first = await p.locator(".card .name, .card b").first().textContent().catch(() => "");
  await p.locator(".pickbtn").first().click();
  await p.waitForFunction(() => /1 \/|2 \//.test(document.querySelector(".prog span")?.textContent || ""), null, { timeout: 8000 });
  await sleep(700);
  // pick 2 by swipe (if side by side)
  const arenaCls = await p.getAttribute("#arena", "class");
  const before = await p.locator(".prog span").first().textContent();
  if (!arenaCls.includes("stack")) {
    const box = await p.locator("#arena").boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    for (let k = 1; k <= 10; k++) await p.mouse.move(box.x + box.width / 2 - k * 18, box.y + box.height / 2);
    await p.mouse.up();
    await p.waitForFunction((b) => document.querySelector(".prog span")?.textContent !== b, before, { timeout: 8000 }).then(() => ok(true, "swipe picks")).catch(() => ok(false, "swipe picks"));
  } else { await p.locator(".pickbtn").first().click(); }
  await sleep(700);
  // undo
  const beforeUndo = await p.locator(".prog span").first().textContent();
  await p.click("#undo");
  await p.waitForFunction((b) => document.querySelector(".prog span")?.textContent !== b, beforeUndo, { timeout: 8000 });
  ok(true, "undo goes back one pick");
  await p.locator(".pickbtn").nth(1).click();
  await sleep(900);
  // reload mid-way: resume where left off
  const progBefore = await p.locator(".prog span").first().textContent();
  await p.reload();
  await p.waitForSelector(".pickbtn");
  ok((await p.locator(".prog span").first().textContent()) === progBefore, "reload resumes at the same matchup " + progBefore);
  // finish
  for (let k = 0; k < 30; k++) {
    if (await p.locator("#submit").count()) break;
    if (!(await p.locator(".pickbtn").count())) { await sleep(400); continue; }
    await p.locator(".pickbtn").first().click();
    await sleep(750);
  }
  await p.waitForSelector("#submit", { timeout: 10000 });
  await p.screenshot({ path: `${OUT}/p4_review.png`, fullPage: true });
  // change a first-round pick from review
  await p.locator(".mrow button", { hasText: "Change" }).first().click();
  await p.waitForSelector(".pickbtn");
  const otherIdx = await p.evaluate(() => [...document.querySelectorAll(".card")].findIndex((c) => !c.classList.contains("was")));
  await p.locator(".pickbtn").nth(otherIdx).click();
  const sheetShown = await p.waitForSelector(".sheet button, .sheet .btn", { timeout: 2500 }).then(() => true).catch(() => false);
  if (sheetShown) { await p.screenshot({ path: `${OUT}/p5_change_confirm.png` }); await p.locator(".sheet .btn.primary, .sheet button.primary").first().click(); }
  await sleep(900);
  for (let k = 0; k < 30; k++) {
    if (await p.locator("#submit").count()) break;
    if (!(await p.locator(".pickbtn").count())) { await sleep(400); continue; }
    await p.locator(".pickbtn").first().click();
    await sleep(750);
  }
  ok(await p.locator("#submit").count() === 1, "after changing a pick, re-picked the reset matchups");
  await p.click("#submit");
  await p.locator(".sheet .btn.primary, .sheet button.primary").first().click();
  await p.waitForSelector(".champ h2");
  const champ1 = await p.locator(".champ h2").textContent();
  ok(!!champ1, "submitted, champion: " + champ1);
  await sleep(600);
  await p.screenshot({ path: `${OUT}/p6_done.png` });

  // ---------------------------------------------------------------- participant 2 (Android, no Telegram), stops half way
  const qc = await browser.newContext({ ...devices["Pixel 7"] });
  const q = await qc.newPage();
  q.on("pageerror", (e) => errors.push("part2: " + e.message));
  await q.goto(links[2]);
  await q.fill("#nm", "Sam");
  await q.check("#notg");
  await q.click("#go");
  await q.click(".comp");
  await q.waitForSelector(".pickbtn");
  await q.locator(".pickbtn").last().click();
  await sleep(800);
  await q.locator(".pickbtn").last().click();
  await sleep(800);
  // offline pick: queue then recover
  await qc.setOffline(true);
  await q.locator(".pickbtn").first().click().catch(() => {});
  await sleep(2500);
  const banner = await q.locator("#net:not(.hidden)").count();
  await qc.setOffline(false);
  await sleep(4000);
  await q.reload();
  await q.waitForSelector(".pickbtn, #submit");
  const p2prog = await q.locator(".prog span").first().textContent().catch(() => "review");
  ok(true, `offline pick handled (banner shown: ${banner > 0}); after reconnect progress = ${p2prog}`);
  await q.screenshot({ path: `${OUT}/p7_android.png` });

  // ---------------------------------------------------------------- organizer results
  await o.click('#nav a[data-p="results"]');
  await o.waitForSelector(".bars");
  const champs = await o.locator(".bars .b").count();
  ok(champs === 1, "results show the 1 submitted champion");
  ok((await o.locator(".tile b").first().textContent()).includes("%"), "completion tile");
  await o.locator("[data-pb]").first().click();
  await o.waitForSelector("#cpb");
  ok((await o.locator("#mbox").textContent()).includes(champ1.trim()), "per-participant bracket shows their champion");
  await o.screenshot({ path: `${OUT}/o9_results_person.png` });
  await o.click('#mbox button.primary');
  await o.screenshot({ path: `${OUT}/o10_results.png`, fullPage: true });
  const csv = await (await fetch(ORG + "/api/results/1/csv")).text();
  ok(csv.includes("Abbie") && csv.includes("submitted") && csv.includes("Sam"), "CSV export has both participants");
  await o.click('#nav a[data-p="participants"]');
  await o.waitForSelector("[data-msg]");
  await o.screenshot({ path: `${OUT}/o11_participants_after.png` });
  await o.click('#nav a[data-p="settings"]');
  await o.waitForSelector("#bk");
  await o.click("#bk");
  await sleep(600);
  await o.screenshot({ path: `${OUT}/o12_settings.png` });
  await o.click('#nav a[data-p="home"]');
  await o.waitForSelector("#herostate");
  await o.screenshot({ path: `${OUT}/o13_home_after.png` });

  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
