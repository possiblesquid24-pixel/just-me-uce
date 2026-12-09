// 1.3: per-competition video choice (Elizabeth A in two competitions) + one group link for everyone.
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
  await o.waitForFunction((n) => document.querySelectorAll("#pclips .pclip").length === n, expectUsed, { timeout: 90000 })
    .catch(async (e) => { console.log("used now:", await o.locator("#pclips .pclip").count(), "rows:", await o.locator("#pup").textContent()); await o.screenshot({ path: OUT + "/v13_fail.png" }); throw e; });
}
async function publish(o) {
  await o.locator(".tabs button", { hasText: "Publish" }).click(); await o.click("#pub2"); await o.click("#cb1"); await o.waitForSelector(".pill.published");
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const oc = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const o = await oc.newPage();
  o.on("pageerror", (e) => errors.push("org: " + e.message));

  // ---- competition A: Elizabeth A gets 2 videos, published
  const A = await textComp(o, "Prettiest", "M1: Elizabeth A vs BK\nM2: Raisa vs Izzy\nFINAL: W(M1) vs W(M2)");
  await openPerson(o, "Elizabeth A");
  await upload(o, [C("clip1.mp4"), C("clip2.mp4")], 2);
  ok(true, "competition A: Elizabeth A has 2 videos");
  for (const nm of ["BK", "Raisa", "Izzy"]) { await o.click("#px"); await openPerson(o, nm); await upload(o, [C(nm === "BK" ? "clip3.mp4" : nm === "Raisa" ? "clip4.mp4" : "clip5.mp4")], 1); }
  await o.click("#px");
  await publish(o);
  const eliz = (await j("/api/entries")).find((e) => e.name === "Elizabeth A");
  const old2 = eliz.media.map((m) => m.id);

  // ---- competition B: Elizabeth A again, new videos just for B
  const B = await textComp(o, "Thiccest", "M1: Elizabeth A vs Bella\nM2: Joanna vs BK\nFINAL: W(M1) vs W(M2)");
  await openPerson(o, "Elizabeth A");
  ok(await o.locator("#pclips .pclip").count() === 2, "in a new competition her earlier 2 videos show (used by default)");
  await upload(o, [C("v_tall.mp4"), C("v_wide.mp4"), C("v_sq.mp4")], 3);
  ok(await o.locator("#pother .pclip").count() === 2, "after uploading 3 for this competition, only those 3 are used; the 2 old ones move to 'other videos'");
  await o.screenshot({ path: `${OUT}/v13_1_select.png` });
  let bv = await j(`/api/competitions/${B.id}`), av = await j(`/api/competitions/${A.id}`);
  const eB = bv.entries.find((e) => e.name === "Elizabeth A"), eA = av.entries.find((e) => e.name === "Elizabeth A");
  ok(eB.allowed_media.length === 3 && !eB.allowed_media.some((x) => old2.includes(x)), "competition B uses exactly the 3 new videos");
  ok(JSON.stringify([...eA.allowed_media].sort()) === JSON.stringify([...old2].sort()), "live competition A still uses only her original 2 (new videos didn't leak in)");
  // tick one old video back in, untick one new
  await o.locator("#pother .pclip").first().locator(".usebtn").click();
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 4);
  await o.locator("#pclips .pclip").last().locator(".usebtn").click();
  await o.waitForFunction(() => document.querySelectorAll("#pclips .pclip").length === 3);
  ok(true, "'+ Use here' and '✓ Used here' toggle videos in and out of this competition");
  // always the same one, among the used ones
  await o.check('input[name="pm"][value="fixed"]');
  await o.waitForSelector(".pclip.fixed");
  await o.locator("#pclips .pclip").nth(1).locator(".clip").click();
  await sleep(700);
  bv = await j(`/api/competitions/${B.id}`);
  const eB2 = bv.entries.find((e) => e.name === "Elizabeth A");
  ok(eB2.allowed_media.length === 3 && eB2.allowed_media.includes(eB2.fixed_media_id), "'always the same one' picks from the videos used here");
  await o.screenshot({ path: `${OUT}/v13_2_fixed.png` });
  // a library video for Bella (cid passed) and BK reused
  await o.click("#px");
  await openPerson(o, "Bella"); await upload(o, [C("clip6.mp4")], 1);
  await o.click("#px"); await openPerson(o, "Joanna"); await upload(o, [C("clip7.mp4")], 1);
  await o.click("#px");
  await publish(o);
  const fixedB = eB2.fixed_media_id;

  // ---- the group link
  const st = await j("/api/status");
  ok(st.group && /\/join\//.test(st.group.url), "home shows today's link for everyone: " + st.group.url);
  await o.goto(ORG + "/#participants");
  await o.waitForSelector(".groupcard code");
  await o.screenshot({ path: `${OUT}/v13_3_grouplink.png` });
  await oc.grantPermissions(["clipboard-read", "clipboard-write"]);
  await o.click("#gcopy");
  const msg = await o.evaluate(() => navigator.clipboard.readText());
  ok(msg.includes(st.group.url) && /Vote here/.test(msg), "Copy message + link gives a ready-to-paste message");
  const link = st.group.url;

  const phone = async (dev, name) => {
    const ctx = await browser.newContext({ ...devices[dev] }); const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push("phone: " + e.message));
    await p.goto(link); await p.waitForSelector("#reg");
    if (name) { await p.fill("#nm", name); await p.check("#notg"); await p.click("#go"); await p.waitForSelector(".comp"); }
    return { ctx, p };
  };
  const a = await phone("iPhone 13", "Alex");
  ok(/\/i\//.test(a.p.url()), "after typing a name the voter lands in their own space");
  ok(await a.p.locator(".comp").count() === 2, "the group link shows every live competition (2)");
  await a.p.screenshot({ path: `${OUT}/v13_4_phone_home.png` });
  // vote Thiccest fully, check Elizabeth's video is the fixed one
  await a.p.locator(".comp", { hasText: "Thiccest" }).click();
  await a.p.waitForSelector(".pickbtn");
  let sawFixed = false;
  for (let k = 0; k < 10; k++) {
    if (await a.p.locator("#submit").count()) break;
    if (!(await a.p.locator(".pickbtn").count())) { await sleep(300); continue; }
    const srcs = await a.p.evaluate(() => [...document.querySelectorAll(".card")].map((c) => c.querySelector(".nm").textContent));
    if (srcs.includes("Elizabeth A")) {
      const shown = (await j(`/api/results/${B.id}`)); // just to keep server busy-free; real check below via state api
    }
    await a.p.locator(".pickbtn").first().click(); await sleep(600);
  }
  await a.p.waitForSelector("#submit"); await a.p.click("#submit");
  await a.p.locator(".sheet .btn.primary, .sheet button.primary").first().click();
  await a.p.waitForSelector(".champ h2");
  ok(true, "Alex voted Thiccest through and submitted");
  const tokA = a.p.url().split("/i/")[1].split(/[#/]/)[0];
  const stB = await (await fetch(`http://127.0.0.1:8771/api/i/${tokA}/c/${B.id}?focus=r0m0`)).json();
  const card = (stB.match || stB.current || {}).entrants || [];
  const el = (stB.rounds || []).flatMap((r) => r.matches || []);
  sawFixed = JSON.stringify(stB).includes(`"id": ${fixedB}`) || JSON.stringify(stB).includes(`"id":${fixedB}`) || JSON.stringify(stB).includes(`/v/${fixedB}`);
  ok(sawFixed, "voters see Elizabeth A's chosen video in Thiccest");
  // re-open the group link on the same phone: back to own place, progress kept
  await a.p.goto(link); await a.p.waitForSelector(".comp");
  ok(a.p.url().includes(tokA), "opening the group link again on the same phone goes back to the same person");
  ok(/submitted|done|✓/i.test(await a.p.locator(".comp", { hasText: "Thiccest" }).textContent()), "and their finished vote is still there");
  // a second phone is a different person
  const b = await phone("Pixel 7", "Bri");
  ok(!b.p.url().includes(tokA), "another phone becomes a different person");
  const plist = (await j("/api/participants")).participants;
  ok(plist.filter((p) => p.label === "group link").length === 2 && plist.some((p) => p.name === "Alex") && plist.some((p) => p.name === "Bri"), "both show by name in Invite people / results");
  // close to new people
  await o.goto(ORG + "/#participants"); await o.waitForSelector("#gopen"); await o.uncheck("#gopen"); await sleep(600);
  const c3 = await browser.newContext({ ...devices["iPhone SE"] }); const p3 = await c3.newPage();
  await p3.goto(link); await p3.waitForSelector(".screen"); await sleep(500);
  ok(/closed this link to new people/.test(await p3.textContent("body")), "with 'Let new people join' off, a new phone is told the link is closed");
  await a.p.goto(link); await a.p.waitForSelector(".comp");
  ok(a.p.url().includes(tokA), "…but someone who already joined still gets in");
  // new link: old one stops
  await o.check("#gopen"); await sleep(400);
  await o.click("#grot"); await o.click("#cb1"); await sleep(800);
  const st2 = await j("/api/status");
  ok(st2.group.url !== link, "'Make a new link' gives a different link");
  await p3.goto("about:blank"); await p3.goto(link); await sleep(1500);
  const t3 = await p3.textContent("body");
  ok(/expired/.test(t3), "the old group link now says it has expired" + (/expired/.test(t3) ? "" : ": " + t3.replace(/\s+/g, " ").slice(0, 160)));
  await p3.goto(st2.group.url); await p3.waitForSelector("#reg");
  ok(true, "the new link works");
  // personal links still work
  await j("/api/participants", { method: "POST", body: { lines: "Personal Pat", count: 0 } });
  const pat = (await j("/api/participants")).participants.find((p) => p.label === "Personal Pat");
  await p3.goto(pat.link); await p3.waitForSelector("#reg");
  ok(true, "personal invitation links still work alongside");
  await o.goto(ORG + "/"); await o.waitForSelector("#herostate");
  await o.screenshot({ path: `${OUT}/v13_5_home.png` });

  // long PC videos stream: the phone gets the start of the file straight away (206 Partial Content)
  const big = (await j("/api/media")).find((m) => m.local && m.kind === "video");
  const rr = await fetch(`http://127.0.0.1:8771/v/${big.id}?t=${tokA}`, { headers: { Range: "bytes=0-999" } });
  ok(rr.status === 206 && (await rr.arrayBuffer()).byteLength === 1000, "PC videos are streamed in pieces (206), so long videos start right away");
  ok(errors.length === 0, "no page errors " + errors.join(" | "));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
