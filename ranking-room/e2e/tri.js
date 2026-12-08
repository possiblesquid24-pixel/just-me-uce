const { chromium, devices } = require("playwright");
(async () => {
  const r = await (await fetch("http://127.0.0.1:8770/api/participants", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({lines:"Tri Tester"})})).json();
  const ps = (await (await fetch("http://127.0.0.1:8770/api/participants")).json()).participants;
  const link = ps.find(p => p.label === "Tri Tester" || p.name === "Tri Tester").link;
  const b = await chromium.launch(); const errs = [];
  for (const dev of ["iPhone SE", "iPhone 13"]) {
    const c = await b.newContext({ ...devices[dev] }); const p = await c.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.goto(link + "#c=2"); 
    if (await p.locator("#reg").count() || await p.waitForSelector("#reg", {timeout: 3000}).catch(()=>null)) { await p.fill("#nm","Tri"); await p.check("#notg"); await p.click("#go"); await p.waitForTimeout(800); await p.goto(link + "#c=2"); await p.reload(); }
    await p.waitForSelector(".pickbtn",{timeout:6000}).catch(async()=>{await p.screenshot({path:"shots/t_dbg.png"}); console.log(await p.locator("body").innerText()); process.exit(1)});
    console.log(dev, "triple cards:", await p.locator(".card").count());
    await p.screenshot({ path: `shots/t_${dev.replace(" ","")}_triple.png` });
    await p.goto(link + "#c=3"); await p.reload(); await p.waitForSelector(".pickbtn");
    console.log(dev,"rank cards:",await p.locator(".card").count()); await p.locator(".pickbtn").last().click(); await p.waitForTimeout(200);
    await p.screenshot({ path: `shots/t_${dev.replace(" ","")}_rank.png` });
    await p.locator(".pickbtn").nth(0).click(); await p.waitForTimeout(900);
    console.log(dev, "after rank pick:", await p.locator(".prog span").first().textContent());
    await c.close();
  }
  console.log("errors:", errs); await b.close();
})();
