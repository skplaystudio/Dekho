import { createRequire } from "node:module"; const { chromium } = createRequire(process.env.PW_ROOT + "/")("playwright");
import { start } from "./devserver.js";
const S = process.argv[2];
const srv = await start(8799);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
let pass = 0, fail = 0; const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "PASS" : "FAIL") + " - " + n); };
const base = "http://localhost:8799/";
await p.goto(base); await p.waitForSelector(".empty");
ok("empty home before uploads", (await p.textContent("#app")).includes("Abhi koi video nahi"));
await p.click("#loginb"); await p.waitForSelector("#who img, #who .av");
ok("alice logged in", (await p.locator("#loginb").count()) === 0);
// upload landscape video
await p.goto(base + "#/upload"); await p.waitForSelector("#uf");
await p.setInputFiles("#uf", S + "/land.webm"); await p.waitForTimeout(1500);
ok("title auto-filled", (await p.inputValue("#ut")) === "land");
ok("upload button disabled until rights tick", await p.locator("#ugo").isDisabled());
await p.fill("#ut", "Meri pehli video"); await p.fill("#ud", "Hello Dekho"); await p.check("#ur");
await p.click("#ugo"); await p.waitForURL(/#\/watch\//, { timeout: 15000 });
await p.waitForSelector("#pl");
const src = await p.getAttribute("#pl", "src");
ok("watch page has media src", src.startsWith("/media/v/"));
ok("poster thumbnail uploaded", (await p.getAttribute("#pl", "poster"))?.startsWith("/media/t/"));
const vid = p.url().split("/watch/")[1];
const mres = await p.evaluate(async (s) => { const r = await fetch(s, { headers: { range: "bytes=0-9" } }); return [r.status, (await r.arrayBuffer()).byteLength]; }, src);
ok("range request 206 / 10 bytes", mres[0] === 206 && mres[1] === 10);
// short upload
await p.goto(base + "#/upload"); await p.waitForSelector("#uf");
await p.setInputFiles("#uf", S + "/port.webm"); await p.waitForTimeout(1500);
ok("portrait short auto-detected", (await p.inputValue("#uk")) === "short");
await p.fill("#ut", "Meri short"); await p.check("#ur"); await p.click("#ugo"); await p.waitForURL(/#\/watch\//, { timeout: 15000 });
// home + search
await p.goto(base); await p.waitForSelector(".vc");
ok("home shows 1 video (short excluded)", (await p.locator(".vc").count()) === 1);
await p.click("#sbtn"); await p.fill("#q", "pehli"); await p.press("#q", "Enter"); await p.waitForSelector(".vc");
ok("search finds video", (await p.locator(".vc h3").first().textContent()).includes("pehli"));
// shorts feed
await p.goto(base + "#/shorts"); await p.waitForSelector(".sh");
ok("shorts feed has 1 short", (await p.locator(".sh").count()) === 1);
// bob: like + subscribe
await p.evaluate(() => { sessionStorage.setItem("fakeuser", "bob-uid-22222"); }); await p.goto(base + "#/watch/" + vid); await p.reload(); await p.waitForSelector("#likeb");
await p.click("#likeb"); await p.waitForTimeout(400);
ok("like counted", (await p.textContent("#likec")) === "1");
await p.click("#subb"); await p.waitForTimeout(400);
ok("subscribed", (await p.textContent("#subb")) === "Subscribed" && (await p.textContent("#subc")).startsWith("1"));
await p.goto(base + "#/subs"); await p.waitForSelector(".vc");
ok("subscriptions feed shows alice uploads (video + short)", (await p.locator(".vc").count()) === 2);
// logged out: like asks login
await p.evaluate(() => sessionStorage.removeItem("fakeuser")); await p.goto(base + "#/watch/" + vid); await p.reload(); await p.waitForSelector("#likeb");
await p.click("#likeb"); await p.waitForTimeout(500);
ok("logged-out like triggers login", (await p.locator("#loginb").count()) === 0);
// you page edit handle
await p.goto(base + "#/you"); await p.waitForSelector("#es");
await p.fill("#eh", "alice_yt"); await p.click("#es"); await p.waitForTimeout(400);
await p.goto(base + "#/channel/alice_yt"); await p.waitForSelector(".chead");
ok("channel by handle", (await p.textContent(".chead h2")).length > 0);
ok("no horizontal scroll", !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
ok("no JS errors", errs.length === 0); if (errs.length) console.log(errs);
console.log(pass + " pass " + fail + " fail");
await b.close(); srv.close(); process.exit(fail ? 1 : 0);
