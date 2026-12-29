// Local test server: serves public/ + API through the real worker with fake D1/R2 and a fake Firebase SDK.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import worker from "../src/worker.js";
import { PID, fakeD1, fakeR2, token } from "./mocks.js";

const env = { DB: fakeD1(), MEDIA: fakeR2(), FIREBASE_PROJECT_ID: PID, MAX_VIDEO_MB: "50" };
const pub = new URL("../public/", import.meta.url).pathname;
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
env.ASSETS = { fetch: async (req) => {
  let p = new URL(req.url).pathname; if (p === "/") p = "/index.html";
  const f = join(pub, p);
  if (!existsSync(f)) return new Response("nf", { status: 404 });
  let body = readFileSync(f);
  if (p === "/config.js") body = Buffer.from(`window.DEKHO_CONFIG={firebase:{projectId:"${PID}"},sdk:"/__fb"};`);
  return new Response(body, { headers: { "content-type": mime[extname(f)] || "application/octet-stream" } });
} };

// fake firebase modules: user chosen via ?as=<name> stored in sessionStorage
const FB_APP = `export const initializeApp=()=>({});`;
const FB_AUTH = `
let cb=null,user=null;const load=()=>{const n=sessionStorage.getItem("fakeuser");user=n?{uid:n,displayName:"Test "+n,photoURL:null,getIdToken:async()=>(await (await fetch("/__token?u="+n)).text())}:null};
export const getAuth=()=>({});export class GoogleAuthProvider{}
export const onAuthStateChanged=(a,f)=>{cb=f;load();setTimeout(()=>f(user),0)};
export const signInWithPopup=async()=>{sessionStorage.setItem("fakeuser",window.__nextUser||"alice-uid-1111");load();cb&&cb(user)};
export const signInWithRedirect=signInWithPopup;export const signOut=async()=>{sessionStorage.removeItem("fakeuser");user=null;cb&&cb(null)};`;

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, type, body) => { res.writeHead(code, { "content-type": type }); res.end(body); };
  if (u.pathname === "/__fb/firebase-app.js") return send(200, "text/javascript", FB_APP);
  if (u.pathname === "/__fb/firebase-auth.js") return send(200, "text/javascript", FB_AUTH);
  if (u.pathname === "/__token") return send(200, "text/plain", await token(u.searchParams.get("u")));
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = new Request("http://localhost" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const out = await worker.fetch(r, env);
  const h = {}; out.headers.forEach((v, k) => (h[k] = v));
  res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer()));
});
export const start = (port = 8799) => new Promise((ok) => srv.listen(port, () => ok(srv)));
if (process.argv[1].endsWith("devserver.js")) start().then(() => console.log("up"));
