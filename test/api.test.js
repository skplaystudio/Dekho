import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";

import { PID, fakeD1, fakeR2, kp, token } from "./mocks.js";

const env = { DB: fakeD1(), MEDIA: fakeR2(), FIREBASE_PROJECT_ID: PID, MAX_VIDEO_MB: "1" };
async function call(method, path, { tok, json, raw, headers } = {}) {
  const h = { ...(headers || {}) };
  if (tok) h.authorization = "Bearer " + tok;
  let body;
  if (json) { body = JSON.stringify(json); h["content-type"] = "application/json"; } else if (raw) body = raw;
  const r = await worker.fetch(new Request("https://d.test" + path, { method, headers: h, body }), env);
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, headers: r.headers, data: ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}

const A = await token("alice-uid-1111"), B = await token("bob-uid-22222");
let vid;

test("auth rejects missing/forged/wrong-project tokens", async () => {
  assert.equal((await call("GET", "/api/me")).status, 401);
  const other = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])).privateKey;
  assert.equal((await call("GET", "/api/me", { tok: await token("evil", {}, other) })).status, 401);
  assert.equal((await call("GET", "/api/me", { tok: await token("x", { aud: "other" }) })).status, 401);
  assert.equal((await call("GET", "/api/me", { tok: await token("x", { exp: 1 }) })).status, 401);
});

test("login creates user with unique handle", async () => {
  const a = await call("GET", "/api/me", { tok: A });
  assert.equal(a.status, 200);
  assert.ok(a.data.user.handle);
  const b = await call("GET", "/api/me", { tok: B });
  assert.notEqual(a.data.user.handle, b.data.user.handle);
  const p = await call("PATCH", "/api/me", { tok: A, json: { handle: "@alice_yt", about: "hello" } });
  assert.equal(p.data.user.handle, "alice_yt");
  assert.equal((await call("PATCH", "/api/me", { tok: B, json: { handle: "alice_yt" } })).status, 409);
  assert.equal((await call("PATCH", "/api/me", { tok: B, json: { handle: "x" } })).status, 400);
});

test("chunked upload -> video record -> range streaming", async () => {
  assert.equal((await call("POST", "/api/upload/init", { tok: A, json: { mime: "application/pdf", size: 10 } })).status, 400);
  assert.equal((await call("POST", "/api/upload/init", { tok: A, json: { mime: "video/mp4", size: 5 * 1024 * 1024 } })).status, 400); // > 1MB limit
  const init = await call("POST", "/api/upload/init", { tok: A, json: { mime: "video/mp4", size: 300 } });
  assert.equal(init.status, 200);
  const id = init.data.id;
  const data = Buffer.from("0123456789".repeat(30));
  const p1 = await call("PUT", `/api/upload/${id}/part/1`, { tok: A, raw: data.subarray(0, 200) });
  const p2 = await call("PUT", `/api/upload/${id}/part/2`, { tok: A, raw: data.subarray(200) });
  assert.equal((await call("PUT", `/api/upload/${id}/part/1`, { tok: B, raw: data })).status, 404); // not owner
  assert.equal((await call("PUT", `/api/upload/${id}/thumb`, { tok: A, raw: Buffer.from("jpgdata"), headers: { "content-type": "image/jpeg" } })).status, 200);
  assert.equal((await call("PUT", `/api/upload/${id}/thumb`, { tok: A, raw: Buffer.from("x"), headers: { "content-type": "text/html" } })).status, 400);
  const bad = await call("POST", `/api/upload/${id}/complete`, { tok: A, json: { title: "", parts: [p1.data, p2.data] } });
  assert.equal(bad.status, 400);
  const done = await call("POST", `/api/upload/${id}/complete`, { tok: A, json: { title: "Meri pehli video", description: "d", kind: "video", duration: 42, parts: [p1.data, p2.data] } });
  assert.equal(done.status, 200);
  vid = done.data.id;
  const g = await call("GET", "/api/videos/" + vid);
  assert.equal(g.data.video.title, "Meri pehli video");
  assert.ok(g.data.video.thumb.startsWith("/media/t/"));
  const full = await call("GET", g.data.video.src);
  assert.equal(full.status, 200);
  assert.equal(full.data.toString(), data.toString());
  const rg = await call("GET", g.data.video.src, { headers: { range: "bytes=10-19" } });
  assert.equal(rg.status, 206);
  assert.equal(rg.data.toString(), "0123456789");
  assert.equal(rg.headers.get("content-range"), "bytes 10-19/300");
  const sf = await call("GET", g.data.video.src, { headers: { range: "bytes=290-" } });
  assert.equal(sf.data.toString(), "0123456789");
  assert.equal((await call("GET", "/media/../secret")).status, 404);
});

test("feed, search, kind filter", async () => {
  const list = await call("GET", "/api/videos");
  assert.equal(list.data.videos.length, 1);
  assert.equal((await call("GET", "/api/videos?q=pehli")).data.videos.length, 1);
  assert.equal((await call("GET", "/api/videos?q=zzz")).data.videos.length, 0);
  assert.equal((await call("GET", "/api/videos?q=%25")).data.videos.length, 0); // LIKE wildcard escaped
  assert.equal((await call("GET", "/api/videos?kind=short")).data.videos.length, 0);
});

test("like toggle, view count, subscribe toggle", async () => {
  assert.equal((await call("POST", `/api/videos/${vid}/like`)).status, 401);
  let r = await call("POST", `/api/videos/${vid}/like`, { tok: B });
  assert.deepEqual([r.data.liked, r.data.likes], [true, 1]);
  assert.equal((await call("GET", "/api/videos/" + vid, { tok: B })).data.video.liked, true);
  r = await call("POST", `/api/videos/${vid}/like`, { tok: B });
  assert.deepEqual([r.data.liked, r.data.likes], [false, 0]);
  await call("POST", `/api/videos/${vid}/view`);
  assert.equal((await call("GET", "/api/videos/" + vid)).data.video.views, 1);
  assert.equal((await call("POST", "/api/channels/alice-uid-1111/subscribe", { tok: A })).status, 400);
  r = await call("POST", "/api/channels/alice-uid-1111/subscribe", { tok: B });
  assert.deepEqual([r.data.subscribed, r.data.subscribers], [true, 1]);
  const ch = await call("GET", "/api/channels/@alice_yt", { tok: B });
  assert.equal(ch.data.channel.subscribed, true);
  assert.equal(ch.data.channel.videos, 1);
  const subs = await call("GET", "/api/subscriptions", { tok: B });
  assert.equal(subs.data.videos.length, 1);
  r = await call("POST", "/api/channels/alice-uid-1111/subscribe", { tok: B });
  assert.equal(r.data.subscribers, 0);
});

test("only owner can edit/delete; unlisted hidden from feed; delete cleans R2", async () => {
  assert.equal((await call("PATCH", "/api/videos/" + vid, { tok: B, json: { title: "hack" } })).status, 403);
  assert.equal((await call("DELETE", "/api/videos/" + vid, { tok: B })).status, 403);
  await call("PATCH", "/api/videos/" + vid, { tok: A, json: { visibility: "unlisted", title: "Naya naam" } });
  assert.equal((await call("GET", "/api/videos")).data.videos.length, 0);
  assert.equal((await call("GET", "/api/videos/" + vid)).data.video.title, "Naya naam");
  assert.equal((await call("GET", "/api/me/videos", { tok: A })).data.videos.length, 1);
  assert.equal((await call("DELETE", "/api/videos/" + vid, { tok: A })).status, 200);
  assert.equal((await call("GET", "/api/videos/" + vid)).status, 404);
  assert.equal(env.MEDIA.store.size, 0);
});
