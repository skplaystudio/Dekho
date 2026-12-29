// Dekho frontend (Phase 1): hash router, Firebase Google login, API calls
const CFG = window.DEKHO_CONFIG;
const $ = (s, r = document) => r.querySelector(s);
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n) => (n >= 1e7 ? (n / 1e7).toFixed(1) + " Cr" : n >= 1e5 ? (n / 1e5).toFixed(1) + " lakh" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n));
const dur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
const ago = (t) => { const d = Date.now() / 1000 - t; if (d < 3600) return Math.max(1, Math.floor(d / 60)) + " min pehle"; if (d < 86400) return Math.floor(d / 3600) + " ghante pehle"; if (d < 2592000) return Math.floor(d / 86400) + " din pehle"; if (d < 31536000) return Math.floor(d / 2592000) + " mahine pehle"; return Math.floor(d / 31536000) + " saal pehle"; };
let toastT;
const toast = (m) => { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); };

// ------------------------------------------------------------ auth (Firebase)
let fb = null, fbUser = null, me = null, authReady;
async function initAuth() {
  try {
    const [appM, authM] = await Promise.all([import(CFG.sdk + "/firebase-app.js"), import(CFG.sdk + "/firebase-auth.js")]);
    const a = appM.initializeApp(CFG.firebase);
    const auth = authM.getAuth(a);
    fb = { auth, m: authM };
    await new Promise((res) => authM.onAuthStateChanged(auth, (u) => { fbUser = u; res(); renderWho(); }));
    if (fbUser) loadMe();
  } catch (e) {
    console.error("firebase init", e);
    fb = null;
  }
}
async function token() { return fbUser ? fbUser.getIdToken() : null; }
async function api(path, opt = {}) {
  const h = { ...(opt.headers || {}) };
  const t = await token();
  if (t) h.authorization = "Bearer " + t;
  let body = opt.body;
  if (opt.json !== undefined) { body = JSON.stringify(opt.json); h["content-type"] = "application/json"; }
  const r = await fetch(path, { method: opt.method || "GET", headers: h, body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || "Error"); e.status = r.status; throw e; }
  return data;
}
async function loadMe() { try { me = (await api("/api/me")).user; } catch { me = null; } renderWho(); }
async function login() {
  if (!fb) return toast("Firebase set nahi hai. config.js mein keys daalein.");
  const p = new fb.m.GoogleAuthProvider();
  try { await fb.m.signInWithPopup(fb.auth, p); } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") return fb.m.signInWithRedirect(fb.auth, p);
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") toast("Login nahi ho paya");
    return false;
  }
  await loadMe(); route(); return true;
}
async function logout() { await fb.m.signOut(fb.auth); me = null; fbUser = null; renderWho(); location.hash = "#/"; }
async function need() { if (fbUser) return true; toast("Pehle Google se login karein"); return login(); }
const avatar = (c, s = 34) => c.photo ? `<img class="av" style="width:${s}px;height:${s}px" src="${esc(c.photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="av" style="width:${s}px;height:${s}px;font-size:${s * .45}px">${esc((c.name || "?")[0])}</span>`;
function renderWho() {
  const w = $("#who");
  w.innerHTML = fbUser ? `<a href="#/you" aria-label="Aapka account">${avatar(me || { name: fbUser.displayName || "?", photo: fbUser.photoURL })}</a>` : `<button class="btn pri" id="loginb">Login</button>`;
  const b = $("#loginb"); if (b) b.onclick = login;
}

// ------------------------------------------------------------ views
const card = (v) => `<div class="vc"><a href="#/watch/${v.id}"><div class="thumb" style="${v.thumb ? `background-image:url(${esc(v.thumb)})` : ""}"><span class="d">${v.kind === "short" ? "Short" : dur(v.duration)}</span></div></a><div class="vm"><a href="#/channel/${esc(v.channel.handle)}">${avatar(v.channel)}</a><a href="#/watch/${v.id}" style="min-width:0"><h3>${esc(v.title)}</h3><small>${esc(v.channel.name)}</small><small>${nf(v.views)} views · ${ago(v.created)}</small></a></div></div>`;
const grid = (l, empty) => l.length ? `<div class="grid">${l.map(card).join("")}</div>` : `<div class="empty">${empty || "Abhi koi video nahi hai."}</div>`;
const loading = () => (app.innerHTML = `<div class="empty">Load ho raha hai...</div>`);

async function vHome() {
  loading();
  const { videos } = await api("/api/videos?kind=video");
  app.innerHTML = grid(videos, "Abhi koi video nahi hai. Pehli video aap upload karo! (+ dabao)");
}
async function vSearch(q) {
  loading();
  const { videos } = await api("/api/videos?q=" + encodeURIComponent(q));
  app.innerHTML = `<h2 style="margin-bottom:12px">"${esc(q)}" ke results</h2>` + grid(videos, "Kuch nahi mila.");
}
async function vWatch(id) {
  loading();
  const [{ video: v }, { videos: rel }] = await Promise.all([api("/api/videos/" + id), api("/api/videos?limit=12")]);
  document.title = v.title + " - Dekho";
  const own = me && me.uid === v.channel.uid;
  app.innerHTML = `<div class="watch"><div>
   <video class="player" id="pl" src="${esc(v.src)}" ${v.thumb ? `poster="${esc(v.thumb)}"` : ""} controls playsinline preload="metadata"></video>
   <h2 style="margin:12px 0 6px;font-size:19px">${esc(v.title)}</h2>
   <div class="row sp wrap" style="margin-bottom:12px"><div class="row"><a href="#/channel/${esc(v.channel.handle)}">${avatar(v.channel, 40)}</a><div><a href="#/channel/${esc(v.channel.handle)}"><b>${esc(v.channel.name)}</b></a><small style="display:block;color:var(--mute)" id="subc">${nf(v.subscribers)} subscribers</small></div>${own ? "" : `<button class="btn sub ${v.subscribed ? "on" : ""}" id="subb">${v.subscribed ? "Subscribed" : "Subscribe"}</button>`}</div>
   <div class="row"><button class="pill ${v.liked ? "on" : ""}" id="likeb">&#128077; <span id="likec">${nf(v.likes)}</span></button><button class="pill" id="shareb">Share</button>${own ? `<button class="pill" id="delb">Delete</button>` : ""}</div></div>
   <div class="desc"><b>${nf(v.views)} views · ${ago(v.created)}</b>\n${esc(v.description)}</div></div>
   <div><h3 style="margin-bottom:10px">Aur videos</h3>${grid(rel.filter((x) => x.id !== v.id && x.kind === "video"), "Koi aur video nahi.")}</div></div>`;
  let counted = false;
  $("#pl").addEventListener("timeupdate", (e) => { if (!counted && e.target.currentTime > 3) { counted = true; const k = "seen-" + v.id; if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, "1"); api(`/api/videos/${v.id}/view`, { method: "POST" }).catch(() => {}); } } });
  const lb = $("#likeb"); lb.onclick = async () => { if (!(await need())) return; const r = await api(`/api/videos/${v.id}/like`, { method: "POST" }); lb.classList.toggle("on", r.liked); $("#likec").textContent = nf(r.likes); };
  const sb = $("#subb"); if (sb) sb.onclick = async () => { if (!(await need())) return; const r = await api(`/api/channels/${v.channel.uid}/subscribe`, { method: "POST" }); sb.classList.toggle("on", r.subscribed); sb.textContent = r.subscribed ? "Subscribed" : "Subscribe"; $("#subc").textContent = nf(r.subscribers) + " subscribers"; };
  $("#shareb").onclick = async () => { const u = location.href; try { if (navigator.share) await navigator.share({ title: v.title, url: u }); else { await navigator.clipboard.writeText(u); toast("Link copy ho gaya"); } } catch {} };
  const db = $("#delb"); if (db) db.onclick = async () => { if (db.dataset.s !== "1") { db.dataset.s = "1"; db.textContent = "Pakka delete?"; return; } await api("/api/videos/" + v.id, { method: "DELETE" }); toast("Video delete ho gayi"); location.hash = "#/you"; };
}
async function vChannel(h) {
  loading();
  let c;
  try { c = (await api("/api/channels/" + encodeURIComponent(h))).channel; } catch { app.innerHTML = `<div class="empty">Channel nahi mila.</div>`; return; }
  const { videos } = await api("/api/videos?uid=" + c.uid);
  const own = me && me.uid === c.uid;
  app.innerHTML = `<div class="chead">${avatar(c, 84)}<div><h2>${esc(c.name)}</h2><small style="color:var(--mute);display:block">@${esc(c.handle)} · ${nf(c.subscribers)} subscribers · ${c.videos} videos</small><p style="margin:6px 0;color:var(--mute)">${esc(c.about)}</p>${own ? `<a class="btn sec" href="#/you">Channel edit karein</a>` : `<button class="btn sub ${c.subscribed ? "on" : ""}" id="subb">${c.subscribed ? "Subscribed" : "Subscribe"}</button>`}</div></div>${grid(videos, "Is channel par abhi koi video nahi.")}`;
  const sb = $("#subb"); if (sb) sb.onclick = async () => { if (!(await need())) return; const r = await api(`/api/channels/${c.uid}/subscribe`, { method: "POST" }); sb.classList.toggle("on", r.subscribed); sb.textContent = r.subscribed ? "Subscribed" : "Subscribe"; };
}
async function vSubs() {
  if (!fbUser) { app.innerHTML = `<div class="empty">Subscriptions dekhne ke liye login karein.<br><br><button class="btn pri" id="lg">Google se login</button></div>`; $("#lg").onclick = login; return; }
  loading();
  const { channels, videos } = await api("/api/subscriptions");
  app.innerHTML = `<div class="tabs">${channels.map((c) => `<a class="pill" href="#/channel/${esc(c.handle)}">${esc(c.name)}</a>`).join("")}</div>` + grid(videos, "Kisi channel ko subscribe karo, unki naye videos yahan dikhengi.");
}
async function vYou() {
  if (!fbUser) { app.innerHTML = `<div class="empty">Apna account dekhne ke liye login karein.<br><br><button class="btn pri" id="lg">Google se login</button></div>`; $("#lg").onclick = login; return; }
  loading();
  if (!me) await loadMe();
  const [mine, liked, mm] = await Promise.all([api("/api/me/videos"), api("/api/me/likes"), api("/api/me")]);
  app.innerHTML = `<div class="chead">${avatar(me, 84)}<div><h2>${esc(me.name)}</h2><small style="color:var(--mute);display:block">@${esc(me.handle)} · ${nf(mm.subscribers)} subscribers</small><div class="row" style="margin-top:8px"><a class="btn sec" href="#/channel/${esc(me.handle)}">Channel dekhein</a><button class="btn sec" id="outb">Logout</button></div></div></div>
  <div class="card form" style="margin-bottom:20px"><h3>Channel edit karein</h3><label>Naam<input id="en" maxlength="60" value="${esc(me.name)}"></label><label>Handle<input id="eh" maxlength="30" value="${esc(me.handle)}"></label><label>About<textarea id="ea" rows="3" maxlength="500">${esc(me.about)}</textarea></label><button class="btn pri" id="es">Save</button></div>
  <h3 style="margin-bottom:10px">Aapki videos</h3>${grid(mine.videos, "Aapne abhi koi video upload nahi ki.")}
  <h3 style="margin:20px 0 10px">Liked videos</h3>${grid(liked.videos, "Koi liked video nahi.")}`;
  $("#outb").onclick = logout;
  $("#es").onclick = async () => { try { const r = await api("/api/me", { method: "PATCH", json: { name: $("#en").value, handle: $("#eh").value, about: $("#ea").value } }); me = r.user; renderWho(); toast("Save ho gaya"); } catch (e) { toast(e.message); } };
}

// ---- Shorts feed
async function vShorts() {
  loading();
  const { videos } = await api("/api/videos?kind=short&limit=30");
  if (!videos.length) { app.innerHTML = `<div class="empty">Abhi koi Short nahi hai. Upload mein "Short" chuno.</div>`; return; }
  document.body.insertAdjacentHTML("beforeend", `<div class="shs" id="shs">${videos.map((v) => `<section class="sh" data-id="${v.id}"><video loop playsinline preload="metadata" src="${esc(v.src)}"></video><div class="shade"></div><div class="info"><b>${esc(v.channel.name)}</b><p style="margin:6px 0 0">${esc(v.title)}</p></div><div class="side"><div><button data-like="${v.id}">&#128077;</button><span>${nf(v.likes)}</span></div><div><button data-share="${v.id}">&#8599;</button><span>Share</span></div></div></section>`).join("")}</div>`);
  app.innerHTML = "";
  const s = $("#shs");
  const io = new IntersectionObserver((es) => es.forEach((e) => { const v = e.target.querySelector("video"); if (e.isIntersecting && e.intersectionRatio > .6) { v.play().catch(() => {}); const id = e.target.dataset.id, k = "seen-" + id; if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, "1"); api(`/api/videos/${id}/view`, { method: "POST" }).catch(() => {}); } } else v.pause(); }), { root: s, threshold: [.6] });
  s.querySelectorAll(".sh").forEach((x) => io.observe(x));
  s.onclick = async (e) => {
    const lk = e.target.closest("[data-like]"), sh = e.target.closest("[data-share]");
    if (lk) { if (!(await need())) return; const r = await api(`/api/videos/${lk.dataset.like}/like`, { method: "POST" }); lk.classList.toggle("on", r.liked); lk.nextElementSibling.textContent = nf(r.likes); return; }
    if (sh) { const u = location.origin + "/#/watch/" + sh.dataset.share; try { if (navigator.share) await navigator.share({ url: u }); else { await navigator.clipboard.writeText(u); toast("Link copy ho gaya"); } } catch {} return; }
    const v = e.target.closest(".sh")?.querySelector("video"); if (v) v.paused ? v.play() : v.pause();
  };
}

// ---- Upload
function probe(file) {
  return new Promise((res) => {
    const v = document.createElement("video"); v.preload = "metadata"; v.muted = true; v.playsInline = true;
    const u = URL.createObjectURL(file); v.src = u;
    const fail = () => { URL.revokeObjectURL(u); res({ duration: 0, thumb: null, portrait: false }); };
    v.onerror = fail;
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 1) / 2); };
    v.onseeked = () => {
      try {
        const w = 640, h = Math.round((w * v.videoHeight) / v.videoWidth) || 360, c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d").drawImage(v, 0, 0, w, h);
        c.toBlob((b) => { URL.revokeObjectURL(u); res({ duration: Math.round(v.duration) || 0, thumb: b, portrait: v.videoHeight > v.videoWidth }); }, "image/jpeg", .8);
      } catch { fail(); }
    };
    setTimeout(fail, 15000);
  });
}
function xhrPut(url, blob, tok, ctype, onp) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest(); x.open("PUT", url);
    x.setRequestHeader("authorization", "Bearer " + tok);
    if (ctype) x.setRequestHeader("content-type", ctype);
    x.upload.onprogress = (e) => onp && onp(e.loaded);
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status < 300 ? res(d) : rej(new Error(d.error || "Upload fail (" + x.status + ")")); };
    x.onerror = () => rej(new Error("Network error"));
    x.send(blob);
  });
}
async function vUpload() {
  if (!fbUser) { app.innerHTML = `<div class="empty">Video upload karne ke liye login karein.<br><br><button class="btn pri" id="lg">Google se login</button></div>`; $("#lg").onclick = login; return; }
  const cfg = await api("/api/config");
  app.innerHTML = `<div class="form"><h2>Video upload karein</h2>
   <label>Video file (MP4, WebM, MOV · max ${cfg.maxVideoMB} MB)<input type="file" id="uf" accept="video/mp4,video/webm,video/quicktime"></label>
   <label>Title<input id="ut" maxlength="100"></label>
   <label>Description<textarea id="ud" rows="4" maxlength="5000"></textarea></label>
   <label>Type<select id="uk"><option value="video">Video</option><option value="short">Short (60 sec tak, vertical)</option></select></label>
   <label>Visibility<select id="uv"><option value="public">Public</option><option value="unlisted">Unlisted (sirf link se)</option></select></label>
   <label style="font-weight:400"><span><input type="checkbox" id="ur"> Ye video meri apni hai ya mere paas iske rights hain.</span></label>
   <div class="bar" id="ubar" hidden><i></i></div><small id="ust" style="color:var(--mute)"></small>
   <button class="btn pri" id="ugo" disabled>Upload karein</button></div>`;
  let info = null;
  const ugo = $("#ugo"), chk = () => (ugo.disabled = !($("#uf").files[0] && $("#ut").value.trim() && $("#ur").checked));
  $("#uf").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > cfg.maxVideoMB * 1048576) { toast("Video " + cfg.maxVideoMB + " MB se badi hai"); e.target.value = ""; return chk(); }
    if (!$("#ut").value) $("#ut").value = f.name.replace(/\.[^.]+$/, "").slice(0, 100);
    $("#ust").textContent = "Video check ho rahi hai...";
    info = await probe(f);
    if (info.duration && info.duration <= 60 && info.portrait) $("#uk").value = "short";
    $("#ust").textContent = info.duration ? "Length: " + dur(info.duration) : "";
    chk();
  };
  $("#ut").oninput = chk; $("#ur").onchange = chk;
  ugo.onclick = async () => {
    const f = $("#uf").files[0]; ugo.disabled = true; $("#ubar").hidden = false;
    const bar = $("#ubar i"), st = $("#ust");
    let id = null;
    try {
      const t0 = await token();
      const init = await api("/api/upload/init", { method: "POST", json: { mime: f.type, size: f.size } });
      id = init.id; const ps = init.partSize, parts = []; let done = 0;
      for (let n = 1, off = 0; off < f.size; n++, off += ps) {
        const blob = f.slice(off, off + ps), base = done;
        const r = await xhrPut(`/api/upload/${id}/part/${n}`, blob, await token(), null, (l) => { const p = Math.round(((base + l) / f.size) * 100); bar.style.width = p + "%"; st.textContent = "Upload ho raha hai... " + p + "%"; });
        parts.push(r); done += blob.size;
      }
      if (info && info.thumb) await xhrPut(`/api/upload/${id}/thumb`, info.thumb, await token(), "image/jpeg");
      const r = await api(`/api/upload/${id}/complete`, { method: "POST", json: { title: $("#ut").value, description: $("#ud").value, kind: $("#uk").value, visibility: $("#uv").value, duration: info ? info.duration : 0, parts } });
      toast("Video upload ho gayi!"); location.hash = "#/watch/" + r.id;
    } catch (e) {
      toast(e.message); st.textContent = "Fail: " + e.message; ugo.disabled = false;
      if (id) api("/api/upload/" + id, { method: "DELETE" }).catch(() => {});
    }
  };
}

// ------------------------------------------------------------ router
function cleanup() { const s = $("#shs"); if (s) s.remove(); document.title = "Dekho"; }
async function route() {
  cleanup();
  const h = location.hash.replace(/^#\/?/, ""), [p, a] = h.split("/");
  $("#top").classList.remove("s");
  document.querySelectorAll("#bnav a").forEach((x) => x.classList.toggle("on", x.dataset.r === (p || "home")));
  window.scrollTo(0, 0);
  try {
    if (!p) await vHome();
    else if (p === "watch") await vWatch(a);
    else if (p === "channel") await vChannel(decodeURIComponent(a || ""));
    else if (p === "search") await vSearch(decodeURIComponent(a || ""));
    else if (p === "shorts") await vShorts();
    else if (p === "subs") await vSubs();
    else if (p === "you") await vYou();
    else if (p === "upload") await vUpload();
    else app.innerHTML = `<div class="empty">Page nahi mila.</div>`;
  } catch (e) { console.error(e); app.innerHTML = `<div class="empty">${esc(e.message || "Kuch gadbad ho gayi")}</div>`; }
}
$("#sbtn").onclick = () => { $("#top").classList.add("s"); $("#q").focus(); };
$("#sform").onsubmit = (e) => { e.preventDefault(); const q = $("#q").value.trim(); if (q) { location.hash = "#/search/" + encodeURIComponent(q); $("#top").classList.remove("s"); } };
$("#theme").onclick = () => { const d = document.documentElement, dark = d.dataset.theme ? d.dataset.theme === "dark" : matchMedia("(prefers-color-scheme:dark)").matches; d.dataset.theme = dark ? "light" : "dark"; try { localStorage.setItem("dekho-theme", d.dataset.theme); } catch {} };
try { const t = localStorage.getItem("dekho-theme"); if (t) document.documentElement.dataset.theme = t; } catch {}
window.addEventListener("hashchange", route);
renderWho();
authReady = initAuth().then(route);
