import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
export const PID = "dekho-test";
// ---- fake D1 on node:sqlite
export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
    _run: () => db.prepare(sql).run(...args),
  });
  return { prepare: (s) => stmt(s), batch: async (l) => { for (const s of l) s._run(); return []; } };
}
// ---- fake R2
export function fakeR2() {
  const store = new Map(), mps = new Map();
  const mk = (buf, meta) => ({ body: new Blob([buf]).stream(), size: buf.length, httpMetadata: meta || {}, httpEtag: '"e"' });
  return {
    store,
    put: async (k, v, o) => store.set(k, { buf: Buffer.from(v), meta: o?.httpMetadata }),
    delete: async (k) => store.delete(k),
    head: async (k) => (store.has(k) ? { size: store.get(k).buf.length } : null),
    get: async (k, o) => {
      const e = store.get(k); if (!e) return null;
      const r = o?.range; if (!r) return mk(e.buf, e.meta);
      const off = r.suffix != null ? e.buf.length - r.suffix : r.offset ?? 0;
      const len = r.suffix != null ? r.suffix : r.length ?? e.buf.length - off;
      return { ...mk(e.buf.subarray(off, off + len), e.meta), size: e.buf.length, range: { offset: off, length: len } };
    },
    createMultipartUpload: async (k, o) => { const id = "mp" + mps.size; mps.set(id, { k, meta: o?.httpMetadata, parts: {} }); return { uploadId: id }; },
    resumeMultipartUpload: (k, id) => ({
      uploadPart: async (n, body) => { const b = Buffer.from(await new Response(body).arrayBuffer()); mps.get(id).parts[n] = b; return { partNumber: n, etag: "etag" + n }; },
      complete: async (parts) => { const m = mps.get(id); store.set(k, { buf: Buffer.concat(parts.map((p) => m.parts[p.partNumber])), meta: m.meta }); },
      abort: async () => mps.delete(id),
    }),
  };
}
// ---- fake Firebase tokens
export const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
export const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, ...r) => String(u).includes("securetoken") ? new Response(JSON.stringify({ keys: [jwk] })) : realFetch(u, ...r);
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
export async function token(sub, extra = {}, key = kp.privateKey) {
  const t = Math.floor(Date.now() / 1000);
  const p = b64({ alg: "RS256", kid: "k1", typ: "JWT" }) + "." + b64({ aud: PID, iss: "https://securetoken.google.com/" + PID, sub, iat: t, exp: t + 3600, name: "Test " + sub, email: sub + "@x.com", ...extra });
  const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(p))).toString("base64url");
  return p + "." + sig;
}

