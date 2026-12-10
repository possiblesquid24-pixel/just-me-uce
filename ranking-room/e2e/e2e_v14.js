// 1.4: copy-everything report, vote notifications, profile pictures, sound one at a time, video problem finder.
const { chromium, devices } = require("playwright");
const ORG = "http://127.0.0.1:8770", OUT = "/home/user/work/rrtest/shots";
const C = (n) => `/home/user/work/rrtest/clips/${n}`;
let fails = 0;
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o = {}) => { if (o.body && typeof o.body !== "string") { o.body = JSON.stringify(o.body); o.headers = { "Content-Type": "application/json" }; } return (await fetch(ORG + p, o)).json(); };

async function textComp(o, name, text) {
  await o.goto(ORG + "/"); await o.click("#newc"); await o.fill("#nc-name", name); await o.click("#nc-go");
  await o.waitForSelector("#btxt"); await o.fill("#btxt", text);
  await o.waitForSelector("#bchk .okbox"); await o.click("#bgo"); await o.waitForSelector(".bracket .bmatch");
  return (await j("/api/competitions")).find((c) => c.name === name);
}
async function openPerson(o, name) {
  await o.locator(".tabs button", { hasText: "Competitors" }).click();
  await o.waitForSelector(".pcard");
  await o.locator(".pcard", { hasText: name }).click();
  await o.waitForFunction((n) => document.querySelector(".pname") && document.querySelector(".pname").value === n, name);
}
async function upload(o, files, expectUsed) {
  await o.setInputFiles("#pfiles", files);
  await o.waitForFunction((n) => document.querySelectorAll("#pclips .pclip").length === n, expectUsed, { timeout: 90000 });
  await o.waitForFunction(() => !/Uploading|Checking/.test(document.querySelector("#pup")?.textContent || ""), null, { timeout: 60000 }).catch(() => {});
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const oc = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await oc.grantPermissions(["clipboard-read", "clipboard-write", "notifications"], { origin: ORG });
  // record Windows notifications instead of showing them
  await oc.addInitScript(() => {
    window.__notes = [];
    window.Notification = class { constructor(t, o) { window.__notes.push((o && o.body) || t); } static get permission() { return "granted"; } static requestPermission() { return Promise.resolve("granted"); } };
  });
  const o = await oc.newPage();
  o.on("pageerror", (e) => errors.push("org: " + e.message));

  // ---- a competition: BK, Maddie, Cadance (HEVC video), Raisa
  const T = await textComp(o, "Thiccest", "M1: BK vs Maddie\nM2: Cadance vs Raisa\nFINAL: W(M1) vs W(M2)\nSTATS\nBK: 15x thiccest champ");
  await openPerson(o, "BK");
  await upload(o, [C("clip1.mp4"), C("clip2.mp4")], 2);

  // profile picture from her video: the clearest moments are suggested
  await o.click("#pav");
  await o.waitForSelector(".avov .avfr", { timeout: 60000 });
  const nFrames = await o.locator(".avov .avfr").count();
  ok(nFrames >= 3, `picture picker suggests the clearest moments from her video (${nFrames})`);
  await o.locator(".avov .avfr").nth(1).click();
  await o.locator("#avz").fill("1.6");
  const c = await o.locator("#avc").boundingBox();
  await o.mouse.move(c.x + 160, c.y + 160); await o.mouse.down(); await o.mouse.move(c.x + 190, c.y + 140); await o.mouse.up();
  await o.screenshot({ path: `${OUT}/v14_1_picture.png` });
  await o.click("#avsave");
  await o.waitForSelector(".avov", { state: "detached" });
  await o.waitForSelector("#pav img.avi");
  let ents = await j("/api/entries");
  const bk = ents.find((e) => e.name === "BK");
  const pic = await fetch(ORG + bk.avatar_url);
  ok(bk.avatar_url && pic.status === 200 && /jpeg/.test(pic.headers.get("content-type")), "BK's profile picture is saved: " + bk.avatar_url);
  await o.click("#px");

  // Maddie: an uploaded picture
  await openPerson(o, "Maddie");
  await upload(o, [C("clip3.mp4")], 1);
  await o.click("#pav");
  await o.waitForSelector(".avov");
  await o.locator(".avov [data-av='u']").click();
  await o.setInputFiles("#avfile", C("face.png"));
  await o.waitForFunction(() => !document.querySelector("#avsave").disabled);
  await o.click("#avsave"); await o.waitForSelector(".avov", { state: "detached" });
  ents = await j("/api/entries");
  ok(!!ents.find((e) => e.name === "Maddie").avatar_url, "Maddie's picture can be uploaded instead");
  await o.click("#px");

  await openPerson(o, "Cadance");
  await o.setInputFiles("#pfiles", [C("hevc.mp4")]);
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 1, null, { timeout: 60000 });
  await sleep(3000);
  await o.click("#px");
  await openPerson(o, "Raisa"); await upload(o, [C("clip4.mp4")], 1); await o.click("#px");
  await o.locator(".tabs button", { hasText: "Competitors" }).click();
  await o.waitForSelector(".pcard img");
  ok(await o.locator(".pcard", { hasText: "BK" }).locator(`img[src*="/a/"]`).count() === 1, "the chosen picture shows on BK's card");
  await o.locator(".tabs button", { hasText: "Publish" }).click(); await o.click("#pub2"); await o.click("#cb1"); await o.waitForSelector(".pill.published");

  // ---- video check: Cadance's HEVC video is flagged with a fix
  await o.goto(ORG + "/#library");
  await o.waitForSelector("#vchk");
  await o.click("#vchk");
  await o.waitForFunction(() => /HEVC/.test(document.querySelector("#vprob")?.textContent || ""), null, { timeout: 30000 }).catch(() => {});
  const vp = await o.textContent("#vprob");
  ok(/HEVC/.test(vp) && /H\.264/.test(vp), "Video check flags Cadance's HEVC video and says how to fix it");
  ok(!/BK ·/.test(vp), "…and doesn't flag good videos");
  await o.screenshot({ path: `${OUT}/v14_2_problems.png` });

  // ---- organizer on home, waiting for activity
  await o.goto(ORG + "/"); await o.waitForSelector("#activity");
  const link = (await j("/api/status")).group.url;
  const pc = await browser.newContext({ ...devices["iPhone 13"] });
  const p = await pc.newPage();
  p.on("pageerror", (e) => errors.push("phone: " + e.message));
  await p.goto(link); await p.waitForSelector("#reg");
  await p.fill("#nm", "Alex"); await p.check("#notg"); await p.click("#go"); await p.waitForSelector(".comp");
  await o.waitForFunction(() => window.__notes.some((n) => /Alex joined/.test(n)), null, { timeout: 20000 }).catch(() => {});
  ok(await o.evaluate(() => window.__notes.some((n) => /Alex joined/.test(n))), "a Windows notification pops up when someone joins");
  ok(/Alex joined/.test(await o.textContent("#activity")), "…and it shows in Latest activity");

  // ---- voting: picture on the card, sound one at a time
  await p.locator(".comp", { hasText: "Thiccest" }).click();
  await p.waitForSelector(".pickbtn");
  await p.waitForFunction(() => document.querySelectorAll(".card video").length === 2, null, { timeout: 20000 });
  ok(await p.locator(`.card .over img.av[src*="/a/"]`).count() === 2, "voters see BK's and Maddie's profile pictures next to their names");
  ok(/15x thiccest champ/.test(await p.textContent("#arena")), "stats still show");
  const muted = () => p.evaluate(() => [...document.querySelectorAll(".card video")].map((v) => v.muted));
  ok((await muted()).every((x) => x), "videos start muted until sound is turned on");
  await p.click("#sndall");
  await sleep(500);
  let m = await muted();
  ok(m[0] === false && m[1] === true, "sound on: the first video plays with sound, the other stays quiet");
  // hands over to the next one after it has played through (clips are 4 s)
  await p.waitForFunction(() => { const v = [...document.querySelectorAll(".card video")]; return v[1] && !v[1].muted && v[0].muted; }, null, { timeout: 15000 }).catch(() => {});
  m = await muted();
  ok(m[0] === true && m[1] === false, "after the first video plays through, the sound moves to the second one automatically");
  // tap a video to hear it
  await p.locator(".card video").first().click();
  await sleep(300);
  m = await muted();
  ok(m[0] === false && m[1] === true, "tapping a video switches the sound to it");
  await p.screenshot({ path: `${OUT}/v14_3_phone_sound.png` });
  // next matchup starts with sound by itself
  await p.locator(".pickbtn").first().click();
  await p.waitForFunction(() => /CADANCE|Cadance/i.test(document.querySelector("#arena")?.textContent || ""), null, { timeout: 15000 });
  await p.waitForFunction(() => { const v = [...document.querySelectorAll(".card video")]; return v.length && v.some((x) => !x.muted); }, null, { timeout: 15000 }).catch(() => {});
  ok((await p.evaluate(() => [...document.querySelectorAll(".card video")].some((v) => !v.muted))), "the next matchup starts with sound without another tap");
  // Cadance's HEVC video can't play on this phone: the voter is told, can still pick, and the organizer gets a report
  await p.waitForFunction(() => /can't play on this phone/.test(document.querySelector("#arena")?.textContent || ""), null, { timeout: 20000 }).catch(() => {});
  ok(/can't play on this phone/.test(await p.textContent("#arena")), "a video the phone can't play says so (and the pick buttons still work)");
  await p.locator(".pickbtn").nth(1).click();
  await p.waitForFunction(() => /FINAL/i.test(document.querySelector(".ph")?.textContent || ""), null, { timeout: 15000 });
  await p.locator(".pickbtn").first().click();
  await p.waitForSelector("#submit"); await p.click("#submit");
  await p.locator(".sheet button.primary").first().click();
  await p.waitForSelector(".champ h2");
  ok(await p.locator(`.champ img[src*="/a/"]`).count() === 1, "the champion screen uses the profile picture");

  await o.waitForFunction(() => window.__notes.some((n) => /Alex finished Thiccest/.test(n)), null, { timeout: 20000 }).catch(() => {});
  ok(await o.evaluate(() => window.__notes.some((n) => /Alex finished Thiccest/.test(n))), "a notification pops up when someone finishes: Alex finished Thiccest");
  ok(await o.evaluate(() => window.__notes.some((n) => /started voting/.test(n))), "…and when someone starts voting");
  await o.screenshot({ path: `${OUT}/v14_4_activity.png` });

  // phone report reached the organizer
  const pr = await j("/api/media/problems");
  const cad = pr.items.find((x) => x.who.includes("Cadance"));
  ok(cad && cad.reports && cad.reports.decode >= 1 && /iPhone/.test(Object.keys(cad.reports.devices).join()), "the phone's report shows up: Cadance's video wouldn't play on an iPhone · " + JSON.stringify(cad && cad.reports));
  await o.goto(ORG + "/"); await o.waitForSelector("#activity");
  await o.waitForSelector("#hprob .banner", { timeout: 10000 }).catch(() => {});
  ok(/may not play/.test(await o.textContent("#main")), "the home page warns about videos that may not play");

  // ---- notifications: only when someone finishes
  await o.selectOption("#nmode", "finished");
  const before = await o.evaluate(() => window.__notes.length);
  const p2c = await browser.newContext({ ...devices["Pixel 7"] }); const p2 = await p2c.newPage();
  await p2.goto(link); await p2.waitForSelector("#reg"); await p2.fill("#nm", "Bri"); await p2.check("#notg"); await p2.click("#go"); await p2.waitForSelector(".comp");
  await sleep(8000);
  ok(await o.evaluate((b) => window.__notes.length === b, before), "with 'only when someone finishes', joining doesn't notify");
  await p2.locator(".comp", { hasText: "Thiccest" }).click(); await p2.waitForSelector(".pickbtn");
  await p2.locator(".pickbtn").nth(1).click(); await sleep(700);
  await p2.locator(".pickbtn").first().click(); await sleep(700);   // half way, not submitted

  // ---- copy everything so far
  await o.goto(ORG + "/#results"); await o.waitForSelector("#rall");
  await o.click("#rall"); await sleep(600);
  const rep = await o.evaluate(() => navigator.clipboard.readText());
  ok(/RESULTS SO FAR/.test(rep) && /THICCEST/.test(rep) && /ROUND BY ROUND/.test(rep), "Copy everything so far copies the whole document");
  ok(/M1: BK 1 · Maddie 1|M1: Maddie 1 · BK 1/.test(rep), "round by round shows everyone's votes per match (BK 1 · Maddie 1)");
  ok(/Alex — ✓ submitted .* Champion: /.test(rep) && /Bri — still voting/.test(rep), "each person's picks are listed, finished and still voting");
  ok(/CHAMPION PICKS/.test(rep), "champion picks are counted");
  console.log("----- report -----\n" + rep + "------------------");
  await o.screenshot({ path: `${OUT}/v14_5_results.png` });

  // ---- a phone that blocks sound until a tap (like iPhones often do) shows "Tap for sound"
  const sc = await browser.newContext({ ...devices["iPhone 13"] });
  const sp = await sc.newPage();
  sp.on("pageerror", (e) => errors.push("strict phone: " + e.message));
  await sp.addInitScript(() => {
    localStorage.setItem("rr_sound", "1");
    const real = HTMLMediaElement.prototype.play;
    addEventListener("pointerdown", () => (window.__tapped = true), true);
    HTMLMediaElement.prototype.play = function () {
      if (!this.muted && !window.__tapped) { this.muted = true; return Promise.reject(new DOMException("needs a tap", "NotAllowedError")); }
      return real.call(this);
    };
  });
  const p3c = await browser.newContext({ ...devices["iPhone SE"] }); const p3 = await p3c.newPage();
  await p3.goto(link); await p3.waitForSelector("#reg"); await p3.fill("#nm", "Cam"); await p3.check("#notg"); await p3.click("#go"); await p3.waitForSelector(".comp");
  const tokC = p3.url().split("/i/")[1].split(/[#/]/)[0];
  await sp.goto(`http://127.0.0.1:8771/i/${tokC}#c=${T.id}`);
  await sp.waitForFunction(() => document.querySelectorAll(".card video").length === 2, null, { timeout: 20000 });
  await sp.waitForSelector(".chip-snd", { timeout: 10000 }).catch(() => {});
  const chip = await sp.locator(".chip-snd").count();
  ok(chip === 1, "if the phone blocks sound until a tap, a 'Tap for sound' button appears");
  await sp.screenshot({ path: `${OUT}/v14_6_tap_for_sound.png` });
  if (chip) { await sp.click(".chip-snd"); await sleep(400); }
  ok(await sp.evaluate(() => [...document.querySelectorAll(".card video")].some((v) => !v.muted && !v.paused)), "one tap and the sound plays");

  ok(errors.length === 0, "no page errors " + errors.join(" | "));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
