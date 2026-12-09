// Update 1.2: name -> bracket from text (the owner's exact play-in format) -> each competitor one at a time
// (videos, random/fixed, stats) -> publish -> a participant votes all the way through on a phone.
const { chromium, devices } = require("playwright");
const ORG = "http://127.0.0.1:8770", OUT = "/home/user/work/rrtest/shots";
const C = (n) => `/home/user/work/rrtest/clips/${n}`;
let fails = 0;
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o) => (await fetch(ORG + p, o)).json();
const USER = `PLAY-IN ROUND
P1: Kate Saylor vs Ditria Rose  -> ?
P2: Holly vs Phoebe             -> ?
P3: Neveah vs Eden              -> ?
P4: Julie vs Sinthia Bee        -> ?
P5: Jenna vs Bailey             -> ?
P6: Maci H vs Skylar            -> ?
P7: Briley vs Cruel Jewel       -> ?

ROUND OF 16
M1: Raisa       vs W(P1)  -> ?
M2: Izzy        vs W(P2)  -> ?
M3: Katie A     vs W(P3)  -> ?
M4: Lexi 2      vs W(P4)  -> ?
M5: Elizabeth A vs W(P5)  -> ?
M6: BK          vs W(P6)  -> ?
M7: Bella       vs W(P7)  -> ?
M8: Joanna      vs Olivia -> ?

QUARTERFINALS
QF1: W(M1) vs W(M2) -> ?
QF2: W(M3) vs W(M4) -> ?
QF3: W(M5) vs W(M6) -> ?
QF4: W(M7) vs W(M8) -> ?

SEMIFINALS
SF1: W(QF1) vs W(QF2) -> ?
SF2: W(QF3) vs W(QF4) -> ?

FINAL: W(SF1) vs W(SF2) -> ?

CHAMPION: ?

STATS
BK: 15x thiccest champ`;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const oc = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const o = await oc.newPage();
  o.on("pageerror", (e) => errors.push("org: " + e.message));
  await o.goto(ORG + "/");
  await o.waitForSelector("#newc");
  await o.screenshot({ path: `${OUT}/v12_1_home.png` });

  // 1. name it
  await o.click("#newc");
  await o.fill("#nc-name", "Thiccest");
  await o.press("#nc-name", "Enter");
  await o.waitForSelector("#btxt");
  ok(await o.locator(".tabs button.on").textContent().then((t) => /Bracket/.test(t)), "after naming, it goes straight to the bracket step");

  // 2. paste a broken bracket: friendly line-numbered problems
  await o.fill("#btxt", "M1: Abby vs Jess\nM2: Kim vs Lou\nFINAL: W(M1) vs W(M3)");
  await o.waitForSelector("#bchk .probs");
  ok(/no match called M3/.test(await o.locator("#bchk").textContent()), "a typo in the bracket is explained in plain words");
  // the owner's exact text
  await o.fill("#btxt", USER);
  await o.waitForFunction(() => /23 competitors/.test(document.querySelector("#bchk").textContent), null, { timeout: 5000 });
  ok(true, "live check: " + (await o.locator("#bchk").textContent()).replace(/\s+/g, " ").trim());
  await o.screenshot({ path: `${OUT}/v12_2_bracket_text.png` });
  await o.click("#bgo");
  await o.waitForSelector(".bracket .bmatch");
  const rounds = await o.locator(".bround h4").allTextContents();
  ok(rounds.join("|") === "PLAY-IN ROUND|ROUND OF 16|QUARTERFINALS|SEMIFINALS|FINAL", "rounds as written: " + rounds.join(" → "));
  ok(await o.locator(".bmatch .mid", { hasText: "P1" }).count() >= 1 && await o.locator(".slot.from", { hasText: "Winner of P1" }).count() === 1, "match labels kept (P1… and 'Winner of P1')");
  ok(await o.locator(".okbox, .probs").filter({ hasText: "fix" }).count() === 0, "bracket has no problems");
  await o.screenshot({ path: `${OUT}/v12_3_bracket_built.png`, fullPage: true });
  let c = (await j("/api/competitions")).find((x) => x.name === "Thiccest");
  let cv = await j(`/api/competitions/${c.id}`);
  ok(cv.entries.length === 23 && cv.bracket_style === "custom" && cv.problems.length === 0, `23 competitors, custom bracket, publishable`);
  ok(cv.entries.find((e) => e.name === "BK").notes === "15x thiccest champ", "STATS line saved for BK");

  // 3. competitors one by one
  await o.locator(".tabs button", { hasText: "Competitors" }).click();
  await o.waitForSelector("#pstart");
  await o.screenshot({ path: `${OUT}/v12_4_competitors.png` });
  await o.click("#pstart");
  await o.waitForSelector(".pstep");
  ok((await o.locator(".pname").inputValue()) === "Kate Saylor", "first screen is Kate Saylor (1 of 23)");
  await o.setInputFiles("#pfiles", [C("v_tall.mp4"), C("v_wide.mp4")]);
  await o.waitForSelector("#pup .trow");
  await o.screenshot({ path: `${OUT}/v12_5_person_uploading.png` });
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 2, null, { timeout: 60000 });
  ok(true, "2 videos uploaded on Kate's screen and shown there");
  await o.check('input[name="pm"][value="fixed"]');
  await o.waitForSelector(".pclip.fixed");
  await o.locator("#pclips .pclip").nth(1).click();   // choose the other one
  await sleep(600);
  await o.fill("#pnotes", "2x Thiccest runner-up");
  await o.screenshot({ path: `${OUT}/v12_6_person_done.png` });
  await o.click("#pnext");
  await o.waitForFunction(() => document.querySelector(".pname") && document.querySelector(".pname").value === "Ditria Rose");
  ok(true, "Save & next → Ditria Rose (2 of 23)");
  await o.selectOption("#plib", { index: 1 });
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 1);
  ok(true, "picked a video from the library on Ditria's screen");
  await o.fill("#pname", "Ditria R");
  await o.click("#pnext");
  await o.waitForFunction(() => document.querySelector(".pname") && document.querySelector(".pname").value === "Holly");
  await o.click("#pback");
  await o.waitForFunction(() => document.querySelector(".pname") && document.querySelector(".pname").value === "Ditria R");
  ok(true, "Back works and the rename stuck");
  await o.click("#px");
  await o.waitForSelector(".pcard");
  cv = await j(`/api/competitions/${c.id}`);
  const kate = cv.entries.find((e) => e.name === "Kate Saylor");
  ok(kate.media.length === 2 && kate.fixed_media_id === kate.media[1].id && kate.notes === "2x Thiccest runner-up", "Kate: 2 videos, always the chosen one, stats saved");
  ok((await j(`/api/competitions/${c.id}/bracket/text`)).text.includes("vs Ditria R  ->") , "rename carried into the bracket text");
  // BK gets a video too
  const bkIdx = cv.entries.findIndex((e) => e.name === "BK");
  await o.locator(".pcard").nth(bkIdx).click();
  await o.waitForSelector(".pstep");
  ok((await o.locator("#pnotes").inputValue()) === "15x thiccest champ", "BK's stats from the text are already there");
  await o.setInputFiles("#pfiles", [C("v_sq.mp4"), C("clip3.mp4"), C("clip4.mp4")]);
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 3, null, { timeout: 60000 });
  ok(await o.locator('input[name="pm"][value="random"]').isChecked(), "3 videos for BK, random by default");
  await o.click("#px");
  await o.waitForSelector(".pcard.ok");
  await o.screenshot({ path: `${OUT}/v12_7_competitors_after.png` });

  // 4. publish
  await o.locator(".tabs button", { hasText: "Publish" }).click();
  await o.click("#pub2");
  await o.click("#cb1");
  await o.waitForSelector(".pill.published");
  ok(true, "published");

  // 5. a participant votes all 22 matchups on a phone
  await j("/api/participants", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: "Tester", count: 0 }) });
  const link = (await j("/api/participants")).participants.find((p) => p.name === "Tester" || p.label === "Tester").link;
  const pc = await browser.newContext({ ...devices["iPhone 13"] });
  const p = await pc.newPage();
  p.on("pageerror", (e) => errors.push("part: " + e.message));
  await p.goto(link);
  await p.waitForSelector("#reg");
  await p.fill("#nm", "Tester");
  if (await p.locator("#notg").count()) await p.check("#notg");
  await p.click("#go");
  await p.waitForSelector(".comp");
  await p.locator(".comp", { hasText: "Thiccest" }).click();
  await p.waitForSelector(".pickbtn");
  const head = await p.locator(".t span").first().textContent();
  ok(/PLAY-IN ROUND · P1/.test(head), "participant header shows round + label: " + head);
  await p.waitForFunction(() => { const v = document.querySelector(".card video"); return v && v.readyState >= 2; }, null, { timeout: 15000 });
  await sleep(700);
  await p.screenshot({ path: `${OUT}/v12_8_participant_p1.png` });
  const total = +(await p.locator(".prog span").first().textContent()).split("/")[1];
  ok(total === 22, "22 picks to make (23 competitors)");
  let sawNote = false, sawBK = false;
  for (let k = 0; k < 40; k++) {
    if (await p.locator("#submit").count()) break;
    if (!(await p.locator(".pickbtn").count())) { await sleep(300); continue; }
    const txt = await p.locator("#arena").textContent();
    if (/2x Thiccest runner-up/.test(txt)) sawNote = true;
    // keep BK winning so we see her later
    const names = await p.locator(".card .nm").allTextContents();
    const bi = names.indexOf("BK");
    if (bi >= 0) { sawBK = /15x thiccest champ/.test(await p.locator(".card").nth(bi).textContent()); if (sawBK && !(await p.locator(".card .note").count())) sawBK = false; }
    if (bi >= 0 && k > 8 && !sawBK) await p.screenshot({ path: `${OUT}/v12_9_bk.png` });
    await p.locator(".pickbtn").nth(bi >= 0 ? bi : 0).click();
    await sleep(650);
  }
  ok(sawNote, "Kate's stats shown on her card");
  ok(sawBK, "BK's '15x thiccest champ' shown on her card");
  await p.waitForSelector("#submit", { timeout: 10000 });
  await p.click("#submit");
  await p.locator(".sheet .btn.primary, .sheet button.primary").first().click();
  await p.waitForSelector(".champ h2");
  ok((await p.locator(".champ h2").textContent()).includes("BK"), "submitted, champion BK");
  await p.screenshot({ path: `${OUT}/v12_10_done.png` });
  const kateMedia = kate.fixed_media_id;
  cv = await j(`/api/competitions/${c.id}`);
  ok(cv.runs.submitted === 1, "organizer sees 1 submitted bracket");

  // 6. list-of-names mode + format
  await o.goto(ORG + "/");
  await o.click("#newc");
  await o.fill("#nc-name", "Quick list");
  await o.click("#nc-go");
  await o.waitForSelector("#btxt");
  await o.fill("#btxt", "Abby\nJess\nMaya\nKim\nLou\nRae\nBK");
  await o.waitForSelector("#lfmt:not(.hidden)");
  await o.selectOption("#lfmt", "triple_first");
  await o.click("#bgo");
  await o.waitForSelector(".bracket .bmatch");
  let q = (await j("/api/competitions")).find((x) => x.name === "Quick list");
  let qv = await j(`/api/competitions/${q.id}`);
  ok(qv.entries.length === 7 && qv.bracket_style === "triple_first" && qv.problems.length === 0, "a plain list of 7 names → automatic triple-threat bracket");
  ok(qv.entries.find((e) => e.name === "BK").media.length === 3, "BK reused from the library with her 3 videos");
  // the automatic bracket can be edited as text
  ok((await o.inputValue("#btxt")).includes(" vs "), "after building, the box shows the bracket as text for editing");
  await o.screenshot({ path: `${OUT}/v12_11_list_built.png`, fullPage: true });

  // 7. old flow still works: Entries & seeding page
  await o.locator(".tabs .extras a", { hasText: "Entries" }).click();
  await o.waitForSelector("#inl .li");
  ok(await o.locator("#inl .li").count() === 7, "the old Entries & seeding screen still works");

  // 8. phone-sized organizer
  const mc = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mc.newPage();
  m.on("pageerror", (e) => errors.push("org-mobile: " + e.message));
  await m.goto(`${ORG}/#comp/${c.id}`);
  await m.waitForSelector(".tabs");
  await m.locator(".tabs button", { hasText: "Competitors" }).click();
  await m.waitForSelector(".pcard");
  const ow = await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  ok(ow, "organizer pages fit a phone screen (no sideways scroll)");
  await m.screenshot({ path: `${OUT}/v12_12_org_phone.png` });

  ok(errors.length === 0, "no page errors " + errors.join(" | "));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
