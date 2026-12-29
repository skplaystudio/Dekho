// Dekho API (Cloudflare Worker) - Phase 1
// Auth: Firebase ID token (Google login). DB: D1. Video/thumbnails: R2.

const J = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const err = (status, message) => J({ error: message }, status);

const now = () => Math.floor(Date.now() / 1000);
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function rid(n = 11) {
  const a = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const b of a) s += B62[b % 62];
  return s;
}
const clip = (s, n) => String(s ?? "").trim().slice(0, n);

// ---------------------------------------------------------------- Firebase JWT
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwksCache = { keys: null, exp: 0 };

async function getJwks() {
  if (jwksCache.keys && jwksCache.exp > Date.now()) return jwksCache.keys;
  const r = await fetch(JWKS_URL);
  if (!r.ok) throw new Error("jwks fetch failed");
  const j = await r.json();
  jwksCache = { keys: j.keys, exp: Date.now() + 60 * 60 * 1000 };
  return j.keys;
}
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const b64uJson = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));

export async function verifyFirebaseToken(token, projectId) {
  const p = String(token || "").split(".");
  if (p.length !== 3) throw new Error("bad token");
  const header = b64uJson(p[0]);
  const claims = b64uJson(p[1]);
  if (header.alg !== "RS256" || !header.kid) throw new Error("bad alg");
  const keys = await getJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("unknown key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(p[2]), new TextEncoder().encode(p[0] + "." + p[1]));
  if (!ok) throw new Error("bad signature");
  const t = now();
  if (claims.aud !== projectId) throw new Error("bad aud");
  if (claims.iss !== "https://securetoken.google.com/" + projectId) throw new Error("bad iss");
  if (!claims.sub || typeof claims.sub !== "string") throw new Error("bad sub");
  if (claims.exp < t) throw new Error("expired");
  if (claims.iat > t + 300) throw new Error("future iat");
  return claims;
}

async function authUser(req, env, { required }) {
  const h = req.headers.get("authorization") || "";
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return required ? { fail: err(401, "Login karein") } : { user: null };
  let claims;
  try {
    claims = await verifyFirebaseToken(m[1], env.FIREBASE_PROJECT_ID);
  } catch (e) {
    return required ? { fail: err(401, "Login expire ho gaya, dobara login karein") } : { user: null };
  }
  const uid = claims.sub;
  let u = await env.DB.prepare("SELECT * FROM users WHERE uid=?").bind(uid).first();
  if (!u) {
    const name = clip(claims.name || (claims.email || "").split("@")[0] || "Dekho user", 60);
    const base = (name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "user").slice(0, 20);
    let handle = base;
    for (let i = 0; i < 8; i++) {
      const taken = await env.DB.prepare("SELECT 1 FROM users WHERE handle=?").bind(handle).first();
      if (!taken) break;
      handle = base + Math.floor(1000 + Math.random() * 9000);
    }
    await env.DB.prepare("INSERT OR IGNORE INTO users (uid,name,email,photo,handle,created) VALUES (?,?,?,?,?,?)")
      .bind(uid, name, claims.email || null, claims.picture || null, handle, now())
      .run();
    u = await env.DB.prepare("SELECT * FROM users WHERE uid=?").bind(uid).first();
  }
  return { user: u };
}

// ---------------------------------------------------------------- helpers
const pubUser = (u) => ({ uid: u.uid, name: u.name, handle: u.handle, photo: u.photo, about: u.about || "" });

function videoOut(r) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    kind: r.kind,
    views: r.views,
    likes: r.likes,
    duration: r.duration,
    created: r.created,
    visibility: r.visibility,
    src: "/media/" + r.media_key,
    thumb: r.thumb_key ? "/media/" + r.thumb_key : null,
    channel: { uid: r.uid, name: r.cname, handle: r.chandle, photo: r.cphoto },
  };
}
const VSEL = `SELECT v.*, u.name AS cname, u.handle AS chandle, u.photo AS cphoto
  FROM videos v JOIN users u ON u.uid=v.uid`;

async function subCount(env, uid) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM subs WHERE channel=?").bind(uid).first();
  return r ? r.n : 0;
}

async function body(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- routes
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    if (path.startsWith("/media/")) return media(req, env, decodeURIComponent(path.slice(7)));
    if (!path.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(req) : err(404, "Not found");

    try {
      return await route(req, env, url, path, method);
    } catch (e) {
      console.error("api error", e && e.stack ? e.stack : e);
      return err(500, "Server error, thodi der baad try karein");
    }
  },
};

async function route(req, env, url, path, method) {
  let m;

  if (path === "/api/config" && method === "GET") {
    return J({ maxVideoMB: Number(env.MAX_VIDEO_MB || 500) });
  }

  // ---- me
  if (path === "/api/me") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    if (method === "GET") return J({ user: pubUser(a.user), subscribers: await subCount(env, a.user.uid) });
    if (method === "PATCH") {
      const b = await body(req);
      const name = clip(b.name ?? a.user.name, 60) || a.user.name;
      const about = clip(b.about ?? a.user.about, 500);
      let handle = a.user.handle;
      if (b.handle !== undefined) {
        const h = String(b.handle).toLowerCase().replace(/^@/, "");
        if (!/^[a-z0-9_]{3,30}$/.test(h)) return err(400, "Handle 3-30 letters, numbers ya _ ka hona chahiye");
        const taken = await env.DB.prepare("SELECT uid FROM users WHERE handle=?").bind(h).first();
        if (taken && taken.uid !== a.user.uid) return err(409, "Ye handle pehle se liya hua hai");
        handle = h;
      }
      await env.DB.prepare("UPDATE users SET name=?,about=?,handle=? WHERE uid=?").bind(name, about, handle, a.user.uid).run();
      const u = await env.DB.prepare("SELECT * FROM users WHERE uid=?").bind(a.user.uid).first();
      return J({ user: pubUser(u) });
    }
  }

  if (path === "/api/me/videos" && method === "GET") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const { results } = await env.DB.prepare(VSEL + " WHERE v.uid=? ORDER BY v.created DESC LIMIT 100").bind(a.user.uid).all();
    return J({ videos: results.map(videoOut) });
  }

  if (path === "/api/me/likes" && method === "GET") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const { results } = await env.DB.prepare(
      VSEL + " JOIN likes l ON l.vid=v.id WHERE l.uid=? AND v.visibility!='private' ORDER BY l.created DESC LIMIT 100"
    ).bind(a.user.uid).all();
    return J({ videos: results.map(videoOut) });
  }

  if (path === "/api/subscriptions" && method === "GET") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const ch = await env.DB.prepare(
      "SELECT u.* FROM subs s JOIN users u ON u.uid=s.channel WHERE s.uid=? ORDER BY s.created DESC LIMIT 200"
    ).bind(a.user.uid).all();
    const vids = await env.DB.prepare(
      VSEL + " JOIN subs s ON s.channel=v.uid WHERE s.uid=? AND v.visibility='public' ORDER BY v.created DESC LIMIT 40"
    ).bind(a.user.uid).all();
    return J({ channels: ch.results.map(pubUser), videos: vids.results.map(videoOut) });
  }

  // ---- videos list / search
  if (path === "/api/videos" && method === "GET") {
    const kind = url.searchParams.get("kind");
    const q = clip(url.searchParams.get("q"), 80);
    const uid = url.searchParams.get("uid");
    const before = Number(url.searchParams.get("before") || 0);
    const limit = Math.min(Number(url.searchParams.get("limit") || 24), 50);
    const where = ["v.visibility='public'"];
    const args = [];
    if (kind === "video" || kind === "short") { where.push("v.kind=?"); args.push(kind); }
    if (uid) { where.push("v.uid=?"); args.push(uid); }
    if (before) { where.push("v.created<?"); args.push(before); }
    if (q) {
      const like = "%" + q.replace(/[%_\\]/g, (c) => "\\" + c) + "%";
      where.push("(v.title LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
    const { results } = await env.DB.prepare(VSEL + " WHERE " + where.join(" AND ") + " ORDER BY v.created DESC LIMIT ?")
      .bind(...args, limit).all();
    return J({ videos: results.map(videoOut) });
  }

  // ---- single video
  if ((m = /^\/api\/videos\/([A-Za-z0-9]{6,20})$/.exec(path))) {
    const id = m[1];
    const a = await authUser(req, env, { required: method !== "GET" });
    if (a.fail) return a.fail;
    const r = await env.DB.prepare(VSEL + " WHERE v.id=?").bind(id).first();
    if (!r) return err(404, "Video nahi mili");
    if (method === "GET") {
      const out = videoOut(r);
      out.subscribers = await subCount(env, r.uid);
      out.liked = false;
      out.subscribed = false;
      if (a.user) {
        out.liked = !!(await env.DB.prepare("SELECT 1 FROM likes WHERE uid=? AND vid=?").bind(a.user.uid, id).first());
        out.subscribed = !!(await env.DB.prepare("SELECT 1 FROM subs WHERE uid=? AND channel=?").bind(a.user.uid, r.uid).first());
      }
      return J({ video: out });
    }
    if (r.uid !== a.user.uid) return err(403, "Ye video aapki nahi hai");
    if (method === "DELETE") {
      await env.MEDIA.delete(r.media_key);
      if (r.thumb_key) await env.MEDIA.delete(r.thumb_key);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM videos WHERE id=?").bind(id),
        env.DB.prepare("DELETE FROM likes WHERE vid=?").bind(id),
      ]);
      return J({ ok: true });
    }
    if (method === "PATCH") {
      const b = await body(req);
      const title = clip(b.title ?? r.title, 100) || r.title;
      const description = clip(b.description ?? r.description, 5000);
      const vis = b.visibility === "unlisted" ? "unlisted" : b.visibility === "public" ? "public" : r.visibility;
      await env.DB.prepare("UPDATE videos SET title=?,description=?,visibility=? WHERE id=?").bind(title, description, vis, id).run();
      return J({ ok: true });
    }
  }

  if ((m = /^\/api\/videos\/([A-Za-z0-9]{6,20})\/view$/.exec(path)) && method === "POST") {
    await env.DB.prepare("UPDATE videos SET views=views+1 WHERE id=?").bind(m[1]).run();
    return J({ ok: true });
  }

  if ((m = /^\/api\/videos\/([A-Za-z0-9]{6,20})\/like$/.exec(path)) && method === "POST") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const id = m[1];
    const v = await env.DB.prepare("SELECT id FROM videos WHERE id=?").bind(id).first();
    if (!v) return err(404, "Video nahi mili");
    const had = await env.DB.prepare("SELECT 1 FROM likes WHERE uid=? AND vid=?").bind(a.user.uid, id).first();
    if (had) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM likes WHERE uid=? AND vid=?").bind(a.user.uid, id),
        env.DB.prepare("UPDATE videos SET likes=MAX(likes-1,0) WHERE id=?").bind(id),
      ]);
    } else {
      await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO likes (uid,vid,created) VALUES (?,?,?)").bind(a.user.uid, id, now()),
        env.DB.prepare("UPDATE videos SET likes=likes+1 WHERE id=?").bind(id),
      ]);
    }
    const r = await env.DB.prepare("SELECT likes FROM videos WHERE id=?").bind(id).first();
    return J({ liked: !had, likes: r.likes });
  }

  // ---- channels
  if ((m = /^\/api\/channels\/([A-Za-z0-9_@-]{3,64})$/.exec(path)) && method === "GET") {
    const key = m[1].replace(/^@/, "").toLowerCase();
    const a = await authUser(req, env, { required: false });
    let u = await env.DB.prepare("SELECT * FROM users WHERE handle=?").bind(key).first();
    if (!u) u = await env.DB.prepare("SELECT * FROM users WHERE uid=?").bind(m[1]).first();
    if (!u) return err(404, "Channel nahi mila");
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM videos WHERE uid=? AND visibility='public'").bind(u.uid).first();
    let subscribed = false;
    if (a.user) subscribed = !!(await env.DB.prepare("SELECT 1 FROM subs WHERE uid=? AND channel=?").bind(a.user.uid, u.uid).first());
    return J({ channel: { ...pubUser(u), created: u.created, subscribers: await subCount(env, u.uid), videos: n.n, subscribed } });
  }

  if ((m = /^\/api\/channels\/([A-Za-z0-9_-]{6,64})\/subscribe$/.exec(path)) && method === "POST") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const ch = m[1];
    if (ch === a.user.uid) return err(400, "Apne channel ko subscribe nahi kar sakte");
    const exists = await env.DB.prepare("SELECT 1 FROM users WHERE uid=?").bind(ch).first();
    if (!exists) return err(404, "Channel nahi mila");
    const had = await env.DB.prepare("SELECT 1 FROM subs WHERE uid=? AND channel=?").bind(a.user.uid, ch).first();
    if (had) await env.DB.prepare("DELETE FROM subs WHERE uid=? AND channel=?").bind(a.user.uid, ch).run();
    else await env.DB.prepare("INSERT OR IGNORE INTO subs (uid,channel,created) VALUES (?,?,?)").bind(a.user.uid, ch, now()).run();
    return J({ subscribed: !had, subscribers: await subCount(env, ch) });
  }

  // ---- upload (chunked multipart to R2)
  if (path === "/api/upload/init" && method === "POST") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const b = await body(req);
    const mime = String(b.mime || "");
    const size = Number(b.size || 0);
    const maxMB = Number(env.MAX_VIDEO_MB || 500);
    if (!["video/mp4", "video/webm", "video/quicktime", "video/x-matroska"].includes(mime)) return err(400, "Sirf MP4, WebM ya MOV video chalegi");
    if (!(size > 0) || size > maxMB * 1024 * 1024) return err(400, `Video ${maxMB} MB se chhoti honi chahiye`);
    const id = rid(12);
    const ext = mime === "video/webm" ? "webm" : mime === "video/quicktime" ? "mov" : mime === "video/x-matroska" ? "mkv" : "mp4";
    const media_key = `v/${a.user.uid.slice(0, 8)}-${id}.${ext}`;
    const mp = await env.MEDIA.createMultipartUpload(media_key, { httpMetadata: { contentType: mime } });
    await env.DB.prepare("INSERT INTO uploads (id,uid,media_key,upload_id,mime,created) VALUES (?,?,?,?,?,?)")
      .bind(id, a.user.uid, media_key, mp.uploadId, mime, now()).run();
    return J({ id, partSize: 16 * 1024 * 1024 });
  }

  if ((m = /^\/api\/upload\/([A-Za-z0-9]{12})\/part\/(\d{1,5})$/.exec(path)) && method === "PUT") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const up = await env.DB.prepare("SELECT * FROM uploads WHERE id=? AND uid=?").bind(m[1], a.user.uid).first();
    if (!up) return err(404, "Upload nahi mila");
    const n = Number(m[2]);
    if (n < 1 || n > 10000) return err(400, "Bad part");
    const mp = env.MEDIA.resumeMultipartUpload(up.media_key, up.upload_id);
    const part = await mp.uploadPart(n, req.body);
    return J({ partNumber: part.partNumber, etag: part.etag });
  }

  if ((m = /^\/api\/upload\/([A-Za-z0-9]{12})\/thumb$/.exec(path)) && method === "PUT") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const up = await env.DB.prepare("SELECT * FROM uploads WHERE id=? AND uid=?").bind(m[1], a.user.uid).first();
    if (!up) return err(404, "Upload nahi mila");
    const buf = await req.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) return err(400, "Thumbnail 2 MB se chhota hona chahiye");
    const ct = req.headers.get("content-type") || "";
    if (!["image/jpeg", "image/png", "image/webp"].includes(ct)) return err(400, "Thumbnail JPG, PNG ya WebP honi chahiye");
    await env.MEDIA.put(`t/${up.id}.jpg`, buf, { httpMetadata: { contentType: ct } });
    return J({ ok: true });
  }

  if ((m = /^\/api\/upload\/([A-Za-z0-9]{12})\/complete$/.exec(path)) && method === "POST") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const up = await env.DB.prepare("SELECT * FROM uploads WHERE id=? AND uid=?").bind(m[1], a.user.uid).first();
    if (!up) return err(404, "Upload nahi mila");
    const b = await body(req);
    const title = clip(b.title, 100);
    if (!title) return err(400, "Title likhna zaroori hai");
    const parts = Array.isArray(b.parts) ? b.parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })) : [];
    if (!parts.length) return err(400, "Video ke parts nahi mile");
    const mp = env.MEDIA.resumeMultipartUpload(up.media_key, up.upload_id);
    await mp.complete(parts);
    const head = await env.MEDIA.head(up.media_key);
    const maxBytes = Number(env.MAX_VIDEO_MB || 500) * 1024 * 1024;
    if (!head || head.size > maxBytes) {
      if (head) await env.MEDIA.delete(up.media_key);
      return err(400, "Video size limit se zyada hai");
    }
    const hasThumb = await env.MEDIA.head(`t/${up.id}.jpg`);
    const kind = b.kind === "short" ? "short" : "video";
    const duration = Math.max(0, Math.min(Number(b.duration) || 0, 86400)) | 0;
    const vis = b.visibility === "unlisted" ? "unlisted" : "public";
    const vid = rid(11);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO videos (id,uid,title,description,kind,media_key,thumb_key,mime,size,duration,visibility,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(vid, a.user.uid, title, clip(b.description, 5000), kind, up.media_key, hasThumb ? `t/${up.id}.jpg` : null, up.mime, head.size, duration, vis, now()),
      env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(up.id),
    ]);
    return J({ id: vid });
  }

  if ((m = /^\/api\/upload\/([A-Za-z0-9]{12})$/.exec(path)) && method === "DELETE") {
    const a = await authUser(req, env, { required: true });
    if (a.fail) return a.fail;
    const up = await env.DB.prepare("SELECT * FROM uploads WHERE id=? AND uid=?").bind(m[1], a.user.uid).first();
    if (up) {
      try { await env.MEDIA.resumeMultipartUpload(up.media_key, up.upload_id).abort(); } catch {}
      await env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(up.id).run();
    }
    return J({ ok: true });
  }

  return err(404, "Not found");
}

// ---------------------------------------------------------------- media (R2) with Range
async function media(req, env, key) {
  if (!/^(v|t)\/[A-Za-z0-9._-]+$/.test(key)) return err(404, "Not found");
  if (req.method !== "GET" && req.method !== "HEAD") return err(405, "Method not allowed");
  const rh = req.headers.get("range");
  let range;
  if (rh) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rh);
    if (m && (m[1] || m[2])) {
      if (!m[1]) range = { suffix: Number(m[2]) };
      else if (!m[2]) range = { offset: Number(m[1]) };
      else range = { offset: Number(m[1]), length: Number(m[2]) - Number(m[1]) + 1 };
    }
  }
  const obj = await env.MEDIA.get(key, range ? { range } : undefined);
  if (!obj) return err(404, "Not found");
  const h = new Headers();
  h.set("content-type", (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream");
  h.set("accept-ranges", "bytes");
  h.set("cache-control", "public, max-age=86400");
  h.set("etag", obj.httpEtag || "");
  if (range && obj.range) {
    const off = obj.range.offset ?? 0;
    const len = obj.range.length ?? obj.size - off;
    h.set("content-range", `bytes ${off}-${off + len - 1}/${obj.size}`);
    h.set("content-length", String(len));
    return new Response(req.method === "HEAD" ? null : obj.body, { status: 206, headers: h });
  }
  h.set("content-length", String(obj.size));
  return new Response(req.method === "HEAD" ? null : obj.body, { status: 200, headers: h });
}
