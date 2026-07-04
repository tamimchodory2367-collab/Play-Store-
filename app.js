/* =========================================================================
   AppHub — Single Page App Store (Vanilla JS + Firebase v10 modular SDK)
   ========================================================================= */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc,
  collection, query, where, orderBy, limit, getDocs, increment,
  serverTimestamp, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

/* ---------------------------------------------------------------------
   1. Firebase init
   --------------------------------------------------------------------- */
const firebaseConfig = {
  apiKey: "AIzaSyAKGi-rQGGidLosqQri4WvSR7UgD-v9upc",
  authDomain: "playstore-d83a1.firebaseapp.com",
  projectId: "playstore-d83a1",
  storageBucket: "playstore-d83a1.firebasestorage.app",
  messagingSenderId: "594443091558",
  appId: "1:594443091558:web:56c6fba9e8ebf13d5ef7a7",
  measurementId: "G-6016P3EY5E"
};
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);
const storage = getStorage(fb);

const DEFAULT_CATEGORIES = [
  "Apps","Games","Communication","Entertainment","Education","Photography",
  "Tools","Social","Music & Audio","Health & Fitness","Business","Productivity"
];
const MAX_APK_MB = 300;      // soft limit
const MAX_IMAGE_MB = 5;

/* ---------------------------------------------------------------------
   2. Global state
   --------------------------------------------------------------------- */
const state = {
  user: null,          // firebase auth user
  profile: null,       // firestore users/{uid} doc
  categories: [],
  appsCache: null,      // cache of approved apps (array)
  authReady: false
};

/* ---------------------------------------------------------------------
   3. Utility helpers
   --------------------------------------------------------------------- */
function escapeHtml(str = "") {
  return String(str).replace(/[&<>"']/g, s => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[s]));
}
function slugify(text) {
  return String(text).toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "app";
}
function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
function formatDate(ts) {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString("bn-BD", { year: "numeric", month: "short", day: "numeric" });
}
function timeAgo(ts) {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "কিছুক্ষণ আগে";
  if (s < 3600) return `${Math.floor(s / 60)} মিনিট আগে`;
  if (s < 86400) return `${Math.floor(s / 3600)} ঘণ্টা আগে`;
  return `${Math.floor(s / 86400)} দিন আগে`;
}
function toast(msg, type = "info") {
  const root = document.getElementById("toast-root");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function qs(sel, root = document) { return root.querySelector(sel); }
function qsa(sel, root = document) { return [...root.querySelectorAll(sel)]; }

/* ---------------------------------------------------------------------
   4. Router (path-based, uses History API — needs Netlify SPA redirect)
   --------------------------------------------------------------------- */
const routes = [];
function route(pattern, handler) { routes.push({ pattern, handler }); }
function matchRoute(path) {
  for (const r of routes) {
    const paramNames = [];
    const regexStr = "^" + r.pattern.replace(/:[^/]+/g, m => { paramNames.push(m.slice(1)); return "([^/]+)"; }) + "$";
    const match = path.match(new RegExp(regexStr));
    if (match) {
      const params = {};
      paramNames.forEach((n, i) => params[n] = decodeURIComponent(match[i + 1]));
      return { handler: r.handler, params };
    }
  }
  return null;
}
function navigate(path) {
  if (location.pathname + location.search === path) { router(); return; }
  history.pushState({}, "", path);
  router();
  window.scrollTo({ top: 0, behavior: "instant" });
}
async function router() {
  const path = location.pathname;
  const found = matchRoute(path);
  const app = document.getElementById("app");
  renderTopbar();
  if (!found) { app.innerHTML = render404(); return; }
  app.innerHTML = `<div class="center-loader"><div class="spinner dark"></div></div>`;
  try {
    await found.handler(found.params);
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="empty-state"><h3>কিছু একটা সমস্যা হয়েছে</h3><p>${escapeHtml(e.message || "")}</p></div>`;
  }
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (a) {
    e.preventDefault();
    navigate(a.getAttribute("href"));
  }
});
window.addEventListener("popstate", router);

/* ---------------------------------------------------------------------
   5. Auth helpers
   --------------------------------------------------------------------- */
function requireAuth() {
  if (!state.user) { navigate("/login?next=" + encodeURIComponent(location.pathname)); return false; }
  return true;
}
function isAdmin() { return state.profile && state.profile.role === "admin"; }

async function ensureUserProfile(user) {
  const ref_ = doc(db, "users", user.uid);
  const snap = await getDoc(ref_);
  if (!snap.exists()) {
    const profile = {
      uid: user.uid, name: user.displayName || user.email.split("@")[0],
      email: user.email, role: "user", blocked: false, createdAt: serverTimestamp()
    };
    await setDoc(ref_, profile);
    state.profile = profile;
  } else {
    state.profile = snap.data();
  }
}

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  state.profile = null;
  if (user) { try { await ensureUserProfile(user); } catch (e) { console.error(e); } }
  state.authReady = true;
  renderTopbar();
  document.dispatchEvent(new CustomEvent("authchanged"));
});

/* ---------------------------------------------------------------------
   6. Data access layer (Firestore)
   --------------------------------------------------------------------- */
async function loadCategories() {
  const snap = await getDocs(query(collection(db, "categories"), orderBy("name")));
  state.categories = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  if (state.categories.length === 0) state.categories = DEFAULT_CATEGORIES.map(n => ({ id: n, name: n }));
  return state.categories;
}

async function seedDefaultCategories() {
  for (const name of DEFAULT_CATEGORIES) {
    await setDoc(doc(collection(db, "categories")), { name, createdAt: serverTimestamp() });
  }
}

async function fetchApprovedApps(force = false) {
  if (state.appsCache && !force) return state.appsCache;
  const snap = await getDocs(query(collection(db, "apps"), where("status", "==", "approved"), orderBy("updatedAt", "desc"), limit(200)));
  state.appsCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  return state.appsCache;
}

async function fetchAppBySlug(slug) {
  const snap = await getDocs(query(collection(db, "apps"), where("slug", "==", slug), limit(1)));
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

async function fetchAppVersions(appId) {
  const snap = await getDocs(query(collection(db, "apps", appId, "versions"), orderBy("createdAt", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function incrementView(appId) {
  try { await updateDoc(doc(db, "apps", appId), { viewCount: increment(1) }); } catch (e) { /* ignore */ }
}
async function incrementDownload(appId) {
  try { await updateDoc(doc(db, "apps", appId), { downloadCount: increment(1) }); } catch (e) { /* ignore */ }
}

async function createAppDoc({ name, slug, shortDescription, description, category }) {
  const appRef = doc(collection(db, "apps"));
  const payload = {
    name, slug, shortDescription, description, category,
    developerId: state.user.uid, developerName: state.profile?.name || state.user.email,
    icon: "", screenshots: [],
    latestVersion: "", latestApkUrl: "", latestApkSize: 0,
    status: "pending",
    downloadCount: 0, viewCount: 0,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp()
  };
  await setDoc(appRef, payload);
  return appRef.id;
}

async function updateAppMeta(appId, patch) {
  await updateDoc(doc(db, "apps", appId), { ...patch, updatedAt: serverTimestamp() });
}

async function addAppVersion(appId, { version, apkUrl, size, notes }) {
  await addDoc(collection(db, "apps", appId, "versions"), {
    version, apkUrl, size, notes: notes || "", createdAt: serverTimestamp()
  });
  await updateDoc(doc(db, "apps", appId), {
    latestVersion: version, latestApkUrl: apkUrl, latestApkSize: size, updatedAt: serverTimestamp()
  });
}

async function fetchMyApps() {
  const snap = await getDocs(query(collection(db, "apps"), where("developerId", "==", state.user.uid), orderBy("createdAt", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function fetchPendingApps() {
  const snap = await getDocs(query(collection(db, "apps"), where("status", "==", "pending"), orderBy("createdAt", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function fetchAllAppsAdmin() {
  const snap = await getDocs(query(collection(db, "apps"), orderBy("createdAt", "desc"), limit(300)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function setAppStatus(appId, status) {
  await updateDoc(doc(db, "apps", appId), { status, updatedAt: serverTimestamp() });
}
async function deleteAppDoc(appId) {
  await deleteDoc(doc(db, "apps", appId));
}

async function fetchAllUsers() {
  const snap = await getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(300)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function setUserRole(uid, role) { await updateDoc(doc(db, "users", uid), { role }); }
async function setUserBlocked(uid, blocked) { await updateDoc(doc(db, "users", uid), { blocked }); }

async function addCategoryDb(name) {
  await addDoc(collection(db, "categories"), { name, createdAt: serverTimestamp() });
}
async function deleteCategoryDb(id) { await deleteDoc(doc(db, "categories", id)); }

async function submitReport(appId, appName, reason) {
  await addDoc(collection(db, "reports"), {
    appId, appName, reason,
    reporterId: state.user.uid, reporterEmail: state.user.email,
    status: "open", createdAt: serverTimestamp()
  });
}
async function fetchReports() {
  const snap = await getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(300)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function resolveReport(id) { await updateDoc(doc(db, "reports", id), { status: "resolved" }); }

/* ---------------------------------------------------------------------
   7. Resumable Upload Manager
   Handles: live % progress, speed (MB/s), ETA, pause/resume, cancel,
   auto-retry on network drop, manual retry on failure.
   --------------------------------------------------------------------- */
class UploadManager {
  constructor({ file, path, onProgress, onError, onComplete, onStateChange }) {
    this.file = file;
    this.path = path;
    this.onProgress = onProgress || (() => {});
    this.onError = onError || (() => {});
    this.onComplete = onComplete || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this.task = null;
    this.samples = [];       // {t, bytes}
    this.paused = false;
    this.cancelled = false;
    this._onlineHandler = () => this._handleOnline();
    this._offlineHandler = () => this._handleOffline();
    window.addEventListener("online", this._onlineHandler);
    window.addEventListener("offline", this._offlineHandler);
  }

  start() {
    this.cancelled = false;
    this.samples = [];
    const storageRef = ref(storage, this.path);
    this.task = uploadBytesResumable(storageRef, this.file, { contentType: this.file.type || "application/octet-stream" });
    this.task.on("state_changed",
      (snap) => this._handleProgress(snap),
      (err) => this._handleError(err),
      () => this._handleComplete()
    );
    this.onStateChange("uploading");
  }

  _handleProgress(snap) {
    const now = Date.now();
    this.samples.push({ t: now, bytes: snap.bytesTransferred });
    // keep last 6 samples for a moving-average speed estimate
    if (this.samples.length > 6) this.samples.shift();
    let speed = 0;
    if (this.samples.length >= 2) {
      const first = this.samples[0], last = this.samples[this.samples.length - 1];
      const dt = (last.t - first.t) / 1000;
      const db_ = last.bytes - first.bytes;
      speed = dt > 0 ? db_ / dt : 0;
    }
    const percent = snap.totalBytes ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
    const remaining = snap.totalBytes - snap.bytesTransferred;
    const eta = speed > 0 ? remaining / speed : null;
    this.onProgress({
      percent, bytesTransferred: snap.bytesTransferred, totalBytes: snap.totalBytes,
      speed, eta, state: snap.state
    });
  }

  _handleError(err) {
    if (this.cancelled) { this.onStateChange("cancelled"); return; }
    console.error("Upload error:", err);
    if (!navigator.onLine) {
      this.onStateChange("offline");
    } else {
      this.onStateChange("error");
      this.onError(err);
    }
  }

  async _handleComplete() {
    try {
      const url = await getDownloadURL(this.task.snapshot.ref);
      this.onStateChange("done");
      this.onComplete({ url, size: this.task.snapshot.totalBytes });
    } catch (e) {
      this.onError(e);
    }
    this._cleanup();
  }

  pause() { if (this.task) { this.task.pause(); this.paused = true; this.onStateChange("paused"); } }
  resume() { if (this.task) { this.task.resume(); this.paused = false; this.onStateChange("uploading"); } }
  cancel() { this.cancelled = true; if (this.task) this.task.cancel(); this.onStateChange("cancelled"); this._cleanup(); }
  retry() { this.start(); }

  _handleOffline() {
    if (this.task && !this.paused) this.onStateChange("offline");
  }
  _handleOnline() {
    // Firebase's resumable upload auto-reconnects; nudge UI state back.
    if (this.task && !this.paused && !this.cancelled) this.onStateChange("uploading");
  }
  _cleanup() {
    window.removeEventListener("online", this._onlineHandler);
    window.removeEventListener("offline", this._offlineHandler);
  }
}

function uploadProgressMarkup(id) {
  return `
  <div class="upload-progress-card" id="${id}">
    <div class="row1"><span class="fname">—</span><span class="pct">0%</span></div>
    <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
    <div class="upload-meta">
      <span class="speed">0 MB/s</span>
      <span class="eta">সময় বাকি: —</span>
      <span class="size">0 / 0</span>
    </div>
    <div class="status-line"></div>
    <div class="upload-actions"></div>
  </div>`;
}

function wireUploadUI(cardEl, manager, filename) {
  const pctEl = qs(".pct", cardEl), fillEl = qs(".progress-fill", cardEl),
    speedEl = qs(".speed", cardEl), etaEl = qs(".eta", cardEl), sizeEl = qs(".size", cardEl),
    statusEl = qs(".status-line", cardEl), actionsEl = qs(".upload-actions", cardEl),
    fnameEl = qs(".fname", cardEl);
  fnameEl.textContent = filename;

  function renderActions(mode) {
    if (mode === "uploading") {
      actionsEl.innerHTML = `<button class="btn btn-outline btn-sm act-pause">পজ</button><button class="btn btn-outline btn-sm act-cancel">বাতিল</button>`;
    } else if (mode === "paused") {
      actionsEl.innerHTML = `<button class="btn btn-primary btn-sm act-resume">রিজিউম</button><button class="btn btn-outline btn-sm act-cancel">বাতিল</button>`;
    } else if (mode === "error" || mode === "offline") {
      actionsEl.innerHTML = `<button class="btn btn-primary btn-sm act-retry">আবার চেষ্টা করুন</button><button class="btn btn-outline btn-sm act-cancel">বাতিল</button>`;
    } else {
      actionsEl.innerHTML = "";
    }
    actionsEl.querySelector(".act-pause")?.addEventListener("click", () => manager.pause());
    actionsEl.querySelector(".act-resume")?.addEventListener("click", () => manager.resume());
    actionsEl.querySelector(".act-cancel")?.addEventListener("click", () => manager.cancel());
    actionsEl.querySelector(".act-retry")?.addEventListener("click", () => manager.retry());
  }

  manager.onProgress = (p) => {
    pctEl.textContent = `${p.percent}%`;
    fillEl.style.width = `${p.percent}%`;
    speedEl.textContent = `${formatBytes(p.speed)}/s`;
    sizeEl.textContent = `${formatBytes(p.bytesTransferred)} / ${formatBytes(p.totalBytes)}`;
    etaEl.textContent = p.eta != null ? `সময় বাকি: ${Math.ceil(p.eta)} সেকেন্ড` : "সময় বাকি: হিসাব হচ্ছে...";
  };
  manager.onStateChange = (s) => {
    if (s === "uploading") { statusEl.className = "status-line"; statusEl.textContent = "আপলোড হচ্ছে..."; fillEl.classList.remove("error", "done"); }
    if (s === "paused") { statusEl.className = "status-line"; statusEl.textContent = "পজ করা হয়েছে"; }
    if (s === "offline") { statusEl.className = "status-line offline"; statusEl.textContent = "ইন্টারনেট সংযোগ বিচ্ছিন্ন — সংযোগ ফিরলে আপলোড আবার শুরু হবে"; }
    if (s === "error") { statusEl.className = "status-line error"; statusEl.textContent = "আপলোড ব্যর্থ হয়েছে"; fillEl.classList.add("error"); }
    if (s === "cancelled") { statusEl.className = "status-line error"; statusEl.textContent = "আপলোড বাতিল করা হয়েছে"; }
    if (s === "done") { statusEl.className = "status-line success"; statusEl.textContent = "✓ Upload Successful"; fillEl.classList.add("done"); fillEl.style.width = "100%"; pctEl.textContent = "100%"; }
    renderActions(s);
  };
}

/* ---------------------------------------------------------------------
   8. Shared UI fragments
   --------------------------------------------------------------------- */
function renderTopbar() {
  const bar = document.getElementById("topbar");
  const initials = (state.profile?.name || state.user?.email || "?").trim().charAt(0).toUpperCase();
  bar.innerHTML = `
    <div class="topbar-inner">
      <a href="/" data-link class="brand">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 20V4l14 8-14 8z"/></svg>
        AppHub
      </a>
      <form class="search-box" id="global-search-form">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="search" id="global-search-input" placeholder="অ্যাপ ও গেম খুঁজুন" value="${escapeHtml(new URLSearchParams(location.search).get("q") || "")}">
      </form>
      <div class="topbar-actions">
        ${state.user ? `
          <a href="/upload" data-link class="btn btn-outline btn-sm" style="display:none" id="upload-btn-desktop">অ্যাপ আপলোড</a>
          <a href="/dashboard" data-link class="icon-btn" title="আমার অ্যাপ">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
          </a>
          ${isAdmin() ? `<a href="/admin" data-link class="icon-btn" title="অ্যাডমিন প্যানেল"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4z"/></svg></a>` : ""}
          <button class="avatar" id="logout-btn" title="লগ-আউট">${initials}</button>
        ` : `
          <a href="/login" data-link class="btn btn-outline btn-sm">লগ-ইন</a>
        `}
      </div>
    </div>`;
  qs("#global-search-form", bar).addEventListener("submit", (e) => {
    e.preventDefault();
    const v = qs("#global-search-input", bar).value.trim();
    navigate(`/search?q=${encodeURIComponent(v)}`);
  });
  qs("#logout-btn", bar)?.addEventListener("click", async () => {
    await signOut(auth);
    toast("আপনি লগ-আউট হয়েছেন", "success");
    navigate("/");
  });
}

function render404() {
  return `<div class="empty-state">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
    <h3>পেজটি খুঁজে পাওয়া যায়নি</h3>
    <a href="/" data-link class="btn btn-primary" style="margin-top:12px">হোমে ফিরে যান</a>
  </div>`;
}

function appCardHtml(app) {
  const badge = app.status === "pending" ? `<span class="pending-badge">রিভিউ চলছে</span>`
    : app.status === "rejected" ? `<span class="rejected-badge">প্রত্যাখ্যাত</span>` : "";
  return `
  <a href="/app/${encodeURIComponent(app.slug)}" data-link class="app-card">
    <div class="icon-wrap">${app.icon ? `<img src="${app.icon}" alt="${escapeHtml(app.name)} icon" loading="lazy">` : ""}</div>
    <div class="name">${escapeHtml(app.name)}</div>
    <div class="dev">${escapeHtml(app.developerName || "")}</div>
    <div class="meta-row"><span class="star">★</span><span>${app.category || ""}</span></div>
    ${badge}
  </a>`;
}

function skeletonGrid(n = 10) {
  return `<div class="app-grid">${Array.from({ length: n }).map(() => `
    <div class="app-card"><div class="icon-wrap skeleton"></div><div class="skeleton" style="height:12px;width:80%"></div><div class="skeleton" style="height:10px;width:50%"></div></div>`).join("")}</div>`;
}

/* ---------------------------------------------------------------------
   9. Home / Category / Search
   --------------------------------------------------------------------- */
async function homeView() {
  const app = document.getElementById("app");
  app.innerHTML = skeletonGrid();
  await loadCategories();
  const apps = await fetchApprovedApps();
  const activeCat = new URLSearchParams(location.search).get("cat") || "";
  const filtered = activeCat ? apps.filter(a => a.category === activeCat) : apps;
  const chips = [{ name: "" , label: "সব" }, ...state.categories.map(c => ({ name: c.name, label: c.name }))];

  app.innerHTML = `
    <div class="chip-row">${chips.map(c => `<a href="/${c.name ? "?cat=" + encodeURIComponent(c.name) : ""}" data-link class="chip ${activeCat === c.name ? "active" : ""}">${escapeHtml(c.label)}</a>`).join("")}</div>
    ${filtered.length === 0 ? `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
        <h3>এখনো কোনো অ্যাপ নেই</h3><p>এই ক্যাটাগরিতে এখনো কোনো অ্যাপ পাবলিশ হয়নি।</p>
      </div>` : `
      <div class="section-head"><h2>${activeCat ? escapeHtml(activeCat) : "জনপ্রিয় অ্যাপ ও গেম"}</h2></div>
      <div class="app-grid">${filtered.map(appCardHtml).join("")}</div>
    `}
  `;
}

async function searchView() {
  const app = document.getElementById("app");
  const q = (new URLSearchParams(location.search).get("q") || "").trim().toLowerCase();
  app.innerHTML = skeletonGrid();
  const apps = await fetchApprovedApps();
  const results = q ? apps.filter(a =>
    a.name.toLowerCase().includes(q) ||
    (a.shortDescription || "").toLowerCase().includes(q) ||
    (a.category || "").toLowerCase().includes(q)
  ) : [];
  app.innerHTML = `
    <div class="section-head"><h2>"${escapeHtml(q)}" এর জন্য ফলাফল (${results.length})</h2></div>
    ${results.length === 0 ? `<div class="empty-state"><h3>কোনো অ্যাপ পাওয়া যায়নি</h3><p>ভিন্ন কীওয়ার্ড দিয়ে চেষ্টা করুন।</p></div>` : `<div class="app-grid">${results.map(appCardHtml).join("")}</div>`}
  `;
}

/* ---------------------------------------------------------------------
   10. App detail page
   --------------------------------------------------------------------- */
async function appDetailView({ slug }) {
  const app = document.getElementById("app");
  const data = await fetchAppBySlug(slug);
  if (!data) { app.innerHTML = render404(); return; }
  if (data.status !== "approved" && !(state.user && (state.user.uid === data.developerId || isAdmin()))) {
    app.innerHTML = `<div class="empty-state"><h3>এই অ্যাপটি এখনো পাবলিশ হয়নি</h3><p>অ্যাডমিন অনুমোদনের অপেক্ষায় আছে।</p></div>`;
    return;
  }
  incrementView(data.id);
  const versions = await fetchAppVersions(data.id);

  document.title = `${data.name} — AppHub`;
  const relatedAll = await fetchApprovedApps();
  const related = relatedAll.filter(a => a.category === data.category && a.id !== data.id).slice(0, 8);

  app.innerHTML = `
    <div class="detail-hero">
      <div class="icon-wrap">${data.icon ? `<img src="${data.icon}" alt="${escapeHtml(data.name)}">` : ""}</div>
      <div>
        <h1>${escapeHtml(data.name)}</h1>
        <div class="dev-link">${escapeHtml(data.developerName || "")}</div>
        <div class="helper-text">${escapeHtml(data.category || "")} · v${escapeHtml(data.latestVersion || "—")}</div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" id="download-btn">ডাউনলোড করুন (${formatBytes(data.latestApkSize)})</button>
          ${data.status !== "approved" ? `<span class="pending-badge">স্ট্যাটাস: ${data.status === "pending" ? "রিভিউ চলছে" : "প্রত্যাখ্যাত"}</span>` : ""}
          ${state.user ? `<button class="btn btn-outline" id="report-btn">রিপোর্ট করুন</button>` : ""}
        </div>
      </div>
    </div>
    <div class="stat-strip">
      <div class="stat"><b>${data.downloadCount || 0}</b><span>ডাউনলোড</span></div>
      <div class="stat"><b>${data.viewCount || 0}</b><span>ভিউ</span></div>
      <div class="stat"><b>${formatBytes(data.latestApkSize)}</b><span>সাইজ</span></div>
      <div class="stat"><b>${formatDate(data.updatedAt)}</b><span>সর্বশেষ আপডেট</span></div>
    </div>
    ${data.screenshots?.length ? `<div class="screenshot-slider">${data.screenshots.map(s => `<img src="${s}" alt="screenshot" loading="lazy">`).join("")}</div>` : ""}
    <div class="detail-section">
      <h3>অ্যাপ সম্পর্কে</h3>
      <p>${escapeHtml(data.description || data.shortDescription || "")}</p>
    </div>
    ${versions.length ? `
    <div class="detail-section">
      <h3>ভার্সন হিস্টোরি</h3>
      <ul class="version-history">${versions.map(v => `<li><b>v${escapeHtml(v.version)}</b> — ${formatBytes(v.size)} — ${formatDate(v.createdAt)} ${v.notes ? "— " + escapeHtml(v.notes) : ""}</li>`).join("")}</ul>
    </div>` : ""}
    ${related.length ? `
    <div class="detail-section">
      <h3>সম্পর্কিত অ্যাপ</h3>
      <div class="related-scroll">${related.map(appCardHtml).join("")}</div>
    </div>` : ""}
  `;

  qs("#download-btn").addEventListener("click", async () => {
    if (!data.latestApkUrl) { toast("ডাউনলোড লিংক পাওয়া যায়নি", "error"); return; }
    await incrementDownload(data.id);
    const a = document.createElement("a");
    a.href = data.latestApkUrl; a.download = `${data.slug}.apk`; a.target = "_blank";
    document.body.appendChild(a); a.click(); a.remove();
  });
  qs("#report-btn")?.addEventListener("click", () => openReportModal(data));
}

function openReportModal(app) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-card">
      <h3>অ্যাপ রিপোর্ট করুন</h3>
      <p>"${escapeHtml(app.name)}" নিয়ে সমস্যা কী?</p>
      <div class="field"><textarea id="report-reason" placeholder="বিস্তারিত লিখুন..."></textarea></div>
      <div class="modal-actions">
        <button class="btn btn-outline" id="report-cancel">বাতিল</button>
        <button class="btn btn-danger" id="report-submit">সাবমিট করুন</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#report-cancel").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#report-submit").addEventListener("click", async () => {
    const reason = overlay.querySelector("#report-reason").value.trim();
    if (!reason) { toast("কারণ লিখুন", "error"); return; }
    await submitReport(app.id, app.name, reason);
    toast("রিপোর্ট সাবমিট হয়েছে, ধন্যবাদ", "success");
    overlay.remove();
  });
}

/* ---------------------------------------------------------------------
   11. Login / Signup
   --------------------------------------------------------------------- */
async function loginView() {
  const app = document.getElementById("app");
  if (state.user) { navigate("/"); return; }
  app.innerHTML = `
    <div class="form-card">
      <h2>লগ-ইন করুন</h2>
      <p class="sub">অ্যাপ আপলোড ও ম্যানেজ করতে লগ-ইন করুন</p>
      <form id="login-form">
        <div class="field"><label>ইমেইল</label><input type="email" id="email" required></div>
        <div class="field"><label>পাসওয়ার্ড</label><input type="password" id="password" required></div>
        <div class="field-error" id="login-error"></div>
        <button class="btn btn-primary btn-block" type="submit" id="login-submit">লগ-ইন</button>
      </form>
      <p class="form-footer-link"><a href="#" id="forgot-link">পাসওয়ার্ড ভুলে গেছেন?</a></p>
      <p class="form-footer-link">অ্যাকাউন্ট নেই? <a href="/signup" data-link>সাইন-আপ করুন</a></p>
    </div>`;
  qs("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = qs("#login-submit"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>`;
    try {
      await signInWithEmailAndPassword(auth, qs("#email").value.trim(), qs("#password").value);
      toast("সফলভাবে লগ-ইন হয়েছে", "success");
      const next = new URLSearchParams(location.search).get("next") || "/";
      navigate(next);
    } catch (err) {
      qs("#login-error").textContent = friendlyAuthError(err);
      btn.disabled = false; btn.textContent = "লগ-ইন";
    }
  });
  qs("#forgot-link").addEventListener("click", async (e) => {
    e.preventDefault();
    const email = qs("#email").value.trim();
    if (!email) { toast("প্রথমে ইমেইল লিখুন", "error"); return; }
    try { await sendPasswordResetEmail(auth, email); toast("পাসওয়ার্ড রিসেট ইমেইল পাঠানো হয়েছে", "success"); }
    catch (err) { toast(friendlyAuthError(err), "error"); }
  });
}

async function signupView() {
  const app = document.getElementById("app");
  if (state.user) { navigate("/"); return; }
  app.innerHTML = `
    <div class="form-card">
      <h2>অ্যাকাউন্ট তৈরি করুন</h2>
      <p class="sub">নাম, ইমেইল ও পাসওয়ার্ড দিয়ে সাইন-আপ করুন</p>
      <form id="signup-form">
        <div class="field"><label>পূর্ণ নাম</label><input type="text" id="name" required></div>
        <div class="field"><label>ইমেইল</label><input type="email" id="email" required></div>
        <div class="field"><label>পাসওয়ার্ড (কমপক্ষে ৬ ডিজিট)</label><input type="password" id="password" minlength="6" required></div>
        <div class="field-error" id="signup-error"></div>
        <button class="btn btn-primary btn-block" type="submit" id="signup-submit">সাইন-আপ</button>
      </form>
      <p class="form-footer-link">অ্যাকাউন্ট আছে? <a href="/login" data-link>লগ-ইন করুন</a></p>
    </div>`;
  qs("#signup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = qs("#signup-submit"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>`;
    try {
      const cred = await createUserWithEmailAndPassword(auth, qs("#email").value.trim(), qs("#password").value);
      await updateProfile(cred.user, { displayName: qs("#name").value.trim() });
      await setDoc(doc(db, "users", cred.user.uid), {
        uid: cred.user.uid, name: qs("#name").value.trim(), email: cred.user.email,
        role: "user", blocked: false, createdAt: serverTimestamp()
      });
      toast("অ্যাকাউন্ট তৈরি হয়েছে!", "success");
      navigate("/");
    } catch (err) {
      qs("#signup-error").textContent = friendlyAuthError(err);
      btn.disabled = false; btn.textContent = "সাইন-আপ";
    }
  });
}

function friendlyAuthError(err) {
  const map = {
    "auth/invalid-email": "ইমেইল ঠিকানা সঠিক নয়",
    "auth/user-not-found": "এই ইমেইলে কোনো অ্যাকাউন্ট নেই",
    "auth/wrong-password": "পাসওয়ার্ড সঠিক নয়",
    "auth/invalid-credential": "ইমেইল বা পাসওয়ার্ড সঠিক নয়",
    "auth/email-already-in-use": "এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট আছে",
    "auth/weak-password": "পাসওয়ার্ড খুব দুর্বল"
  };
  const code = err.code || "";
  return map[code] || (err.message || "একটি সমস্যা হয়েছে");
}

/* ---------------------------------------------------------------------
   12. Upload view — new app publishing
   --------------------------------------------------------------------- */
function uploadFormTemplate() {
  const catOptions = state.categories.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  return `
  <div class="form-card" style="max-width:640px">
    <h2>নতুন অ্যাপ পাবলিশ করুন</h2>
    <p class="sub">তথ্য পূরণ করুন — অ্যাডমিন অনুমোদনের পর অ্যাপটি সবাই দেখতে পাবে</p>
    <div class="role-note">আইকন, স্ক্রিনশট ও APK সিলেক্ট করার সাথে সাথেই আপলোড শুরু হয়ে যাবে।</div>
    <form id="upload-form">
      <div class="field"><label>অ্যাপের নাম *</label><input type="text" id="f-name" required></div>
      <div class="field"><label>সংক্ষিপ্ত বর্ণনা (Short Description) *</label><input type="text" id="f-short" maxlength="120" required></div>
      <div class="field"><label>বিস্তারিত বর্ণনা *</label><textarea id="f-desc" required></textarea></div>
      <div class="field"><label>ক্যাটাগরি *</label><select id="f-cat" required>${catOptions}</select></div>
      <div class="field"><label>ভার্সন নাম্বার *</label><input type="text" id="f-version" placeholder="যেমনঃ 1.0.0" required></div>

      <div class="field">
        <label>অ্যাপ আইকন *</label>
        <div class="dropzone" id="icon-drop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 20h16"/></svg><div>আইকন সিলেক্ট করুন (512x512 png/jpg)</div></div>
        <input type="file" id="f-icon" accept="image/*" hidden>
        <div id="icon-upload-slot"></div>
      </div>

      <div class="field">
        <label>স্ক্রিনশট (একাধিক নির্বাচন করা যাবে) *</label>
        <div class="shot-grid" id="shot-grid"><button type="button" class="shot-add" id="shot-add-btn">+</button></div>
        <input type="file" id="f-shots" accept="image/*" multiple hidden>
      </div>

      <div class="field">
        <label>APK ফাইল *</label>
        <div class="dropzone" id="apk-drop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 20h16"/></svg><div>APK ফাইল সিলেক্ট করুন (সর্বোচ্চ ${MAX_APK_MB}MB)</div></div>
        <input type="file" id="f-apk" accept=".apk" hidden>
        <div id="apk-upload-slot"></div>
      </div>

      <div class="field-error" id="upload-error"></div>
      <button class="btn btn-primary btn-block" type="submit" id="publish-btn" disabled>পাবলিশ করুন</button>
    </form>
  </div>`;
}

async function uploadView() {
  if (!requireAuth()) return;
  const app = document.getElementById("app");
  await loadCategories();
  app.innerHTML = uploadFormTemplate();

  const uploaded = { icon: null, screenshots: [], apk: null }; // {url,size}
  const tmpId = `${state.user.uid}_${Date.now()}`;
  let shotCount = 0;

  function checkReady() {
    const ready = uploaded.icon && uploaded.screenshots.length > 0 && uploaded.apk;
    qs("#publish-btn").disabled = !ready;
  }

  // Icon upload
  qs("#icon-drop").addEventListener("click", () => qs("#f-icon").click());
  qs("#f-icon").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) { toast(`ছবি ${MAX_IMAGE_MB}MB এর কম হতে হবে`, "error"); return; }
    const slot = qs("#icon-upload-slot");
    const cardId = "icon-progress"; slot.innerHTML = uploadProgressMarkup(cardId);
    const cardEl = qs("#" + cardId);
    const mgr = new UploadManager({
      file, path: `uploads/tmp/${tmpId}/icon-${Date.now()}-${file.name}`,
      onComplete: ({ url, size }) => { uploaded.icon = { url, size }; checkReady(); }
    });
    wireUploadUI(cardEl, mgr, file.name);
    mgr.start();
  });

  // Screenshots upload
  qs("#shot-add-btn").addEventListener("click", () => qs("#f-shots").click());
  qs("#f-shots").addEventListener("change", (e) => {
    const files = [...e.target.files];
    for (const file of files) {
      if (file.size > MAX_IMAGE_MB * 1024 * 1024) { toast(`ছবি ${MAX_IMAGE_MB}MB এর কম হতে হবে`, "error"); continue; }
      shotCount++;
      const grid = qs("#shot-grid");
      const wrap = document.createElement("div");
      wrap.className = "shot-thumb";
      wrap.innerHTML = `<div class="skeleton" style="width:100%;height:100%"></div>`;
      grid.insertBefore(wrap, qs("#shot-add-btn"));
      const mgr = new UploadManager({
        file, path: `uploads/tmp/${tmpId}/shot-${Date.now()}-${file.name}`,
        onProgress: () => {}, onError: () => { wrap.innerHTML = `<div style="color:red;font-size:11px;padding:4px">ব্যর্থ</div>`; },
        onComplete: ({ url, size }) => {
          uploaded.screenshots.push({ url, size });
          wrap.innerHTML = `<img src="${url}"><button type="button" class="rm">×</button>`;
          wrap.querySelector(".rm").addEventListener("click", () => {
            uploaded.screenshots = uploaded.screenshots.filter(s => s.url !== url);
            wrap.remove(); checkReady();
          });
          checkReady();
        }
      });
      mgr.start();
    }
  });

  // APK upload
  qs("#apk-drop").addEventListener("click", () => qs("#f-apk").click());
  qs("#f-apk").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (!file.name.toLowerCase().endsWith(".apk")) { toast("শুধুমাত্র .apk ফাইল আপলোড করা যাবে", "error"); return; }
    if (file.size > MAX_APK_MB * 1024 * 1024) { toast(`APK ফাইল ${MAX_APK_MB}MB এর কম হতে হবে`, "error"); return; }
    const slot = qs("#apk-upload-slot");
    const cardId = "apk-progress"; slot.innerHTML = uploadProgressMarkup(cardId);
    const cardEl = qs("#" + cardId);
    const mgr = new UploadManager({
      file, path: `uploads/tmp/${tmpId}/apk-${Date.now()}-${file.name}`,
      onComplete: ({ url, size }) => { uploaded.apk = { url, size }; checkReady(); }
    });
    wireUploadUI(cardEl, mgr, file.name);
    mgr.start();
  });

  qs("#upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!uploaded.icon || !uploaded.apk || uploaded.screenshots.length === 0) {
      qs("#upload-error").textContent = "আইকন, স্ক্রিনশট এবং APK আপলোড সম্পন্ন করুন";
      return;
    }
    const btn = qs("#publish-btn"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>`;
    try {
      const name = qs("#f-name").value.trim();
      let slug = slugify(name);
      const existing = await fetchAppBySlug(slug);
      if (existing) slug = `${slug}-${Math.floor(Math.random() * 9000 + 1000)}`;
      const appId = await createAppDoc({
        name, slug,
        shortDescription: qs("#f-short").value.trim(),
        description: qs("#f-desc").value.trim(),
        category: qs("#f-cat").value
      });
      await updateAppMeta(appId, { icon: uploaded.icon.url, screenshots: uploaded.screenshots.map(s => s.url) });
      await addAppVersion(appId, { version: qs("#f-version").value.trim(), apkUrl: uploaded.apk.url, size: uploaded.apk.size, notes: "প্রথম রিলিজ" });
      toast("অ্যাপ সাবমিট হয়েছে! অ্যাডমিন অনুমোদনের অপেক্ষায় আছে।", "success");
      navigate(`/app/${slug}`);
    } catch (err) {
      console.error(err);
      qs("#upload-error").textContent = err.message || "সাবমিট করতে সমস্যা হয়েছে";
      btn.disabled = false; btn.textContent = "পাবলিশ করুন";
    }
  });
}

/* ---------------------------------------------------------------------
   13. Dashboard — "আমার অ্যাপসমূহ"
   --------------------------------------------------------------------- */
async function dashboardView() {
  if (!requireAuth()) return;
  const app = document.getElementById("app");
  app.innerHTML = `<div class="center-loader"><div class="spinner dark"></div></div>`;
  const myApps = await fetchMyApps();
  app.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h2 class="page-title">আমার অ্যাপসমূহ</h2>
      <a href="/upload" data-link class="btn btn-primary btn-sm">+ নতুন অ্যাপ</a>
    </div>
    ${myApps.length === 0 ? `<div class="empty-state"><h3>আপনি এখনো কোনো অ্যাপ পাবলিশ করেননি</h3><p>নতুন অ্যাপ আপলোড করে শুরু করুন।</p></div>` :
      myApps.map(a => `
      <div class="list-row">
        <div class="icon-wrap">${a.icon ? `<img src="${a.icon}">` : ""}</div>
        <div class="info">
          <div class="name">${escapeHtml(a.name)}</div>
          <div class="dev">v${escapeHtml(a.latestVersion || "—")} · ${formatBytes(a.latestApkSize)} · ${a.downloadCount || 0} ডাউনলোড</div>
          <span class="badge ${a.status}">${a.status === "approved" ? "অনুমোদিত" : a.status === "pending" ? "রিভিউ চলছে" : "প্রত্যাখ্যাত"}</span>
        </div>
        <div class="row-actions">
          <a href="/app/${a.slug}" data-link class="btn btn-outline btn-sm">দেখুন</a>
          <button class="btn btn-outline btn-sm act-edit" data-id="${a.id}">এডিট</button>
          <button class="btn btn-outline btn-sm act-newver" data-id="${a.id}">নতুন ভার্সন</button>
        </div>
      </div>`).join("")}
  `;
  qsa(".act-edit").forEach(b => b.addEventListener("click", () => openEditAppModal(myApps.find(a => a.id === b.dataset.id))));
  qsa(".act-newver").forEach(b => b.addEventListener("click", () => openNewVersionModal(myApps.find(a => a.id === b.dataset.id))));
}

function openEditAppModal(a) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  const catOptions = state.categories.map(c => `<option value="${escapeHtml(c.name)}" ${c.name === a.category ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
  overlay.innerHTML = `
    <div class="modal-card" style="max-width:480px">
      <h3>অ্যাপ এডিট করুন</h3>
      <div class="field"><label>অ্যাপের নাম</label><input id="e-name" value="${escapeHtml(a.name)}"></div>
      <div class="field"><label>সংক্ষিপ্ত বর্ণনা</label><input id="e-short" value="${escapeHtml(a.shortDescription || "")}"></div>
      <div class="field"><label>বিস্তারিত বর্ণনা</label><textarea id="e-desc">${escapeHtml(a.description || "")}</textarea></div>
      <div class="field"><label>ক্যাটাগরি</label><select id="e-cat">${catOptions}</select></div>
      <div class="modal-actions">
        <button class="btn btn-outline" id="e-cancel">বাতিল</button>
        <button class="btn btn-primary" id="e-save">সেভ করুন</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#e-cancel").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#e-save").addEventListener("click", async () => {
    await updateAppMeta(a.id, {
      name: overlay.querySelector("#e-name").value.trim(),
      shortDescription: overlay.querySelector("#e-short").value.trim(),
      description: overlay.querySelector("#e-desc").value.trim(),
      category: overlay.querySelector("#e-cat").value
    });
    toast("আপডেট হয়েছে", "success");
    overlay.remove();
    dashboardView();
  });
}

function openNewVersionModal(a) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-card" style="max-width:480px">
      <h3>নতুন ভার্সন আপলোড করুন — ${escapeHtml(a.name)}</h3>
      <div class="field"><label>ভার্সন নাম্বার</label><input id="v-version" placeholder="যেমনঃ 1.1.0"></div>
      <div class="field"><label>পরিবর্তন নোট (ঐচ্ছিক)</label><textarea id="v-notes"></textarea></div>
      <div class="dropzone" id="v-drop"><div>নতুন APK ফাইল সিলেক্ট করুন</div></div>
      <input type="file" id="v-file" accept=".apk" hidden>
      <div id="v-progress-slot"></div>
      <div class="modal-actions">
        <button class="btn btn-outline" id="v-cancel">বন্ধ করুন</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  let uploadedApk = null;
  overlay.querySelector("#v-cancel").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#v-drop").addEventListener("click", () => overlay.querySelector("#v-file").click());
  overlay.querySelector("#v-file").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (!file.name.toLowerCase().endsWith(".apk")) { toast("শুধুমাত্র .apk ফাইল আপলোড করা যাবে", "error"); return; }
    const slot = overlay.querySelector("#v-progress-slot");
    const cardId = "v-progress-card"; slot.innerHTML = uploadProgressMarkup(cardId);
    const cardEl = overlay.querySelector("#" + cardId);
    const mgr = new UploadManager({
      file, path: `apps/${a.id}/apk/${Date.now()}-${file.name}`,
      onComplete: async ({ url, size }) => {
        uploadedApk = { url, size };
        const version = overlay.querySelector("#v-version").value.trim() || `${Date.now()}`;
        await addAppVersion(a.id, { version, apkUrl: url, size, notes: overlay.querySelector("#v-notes").value.trim() });
        toast("নতুন ভার্সন যুক্ত হয়েছে ও ডাউনলোড লিংক আপডেট হয়েছে", "success");
        setTimeout(() => { overlay.remove(); dashboardView(); }, 1200);
      }
    });
    wireUploadUI(cardEl, mgr, file.name);
    mgr.start();
  });
}

/* ---------------------------------------------------------------------
   14. Admin Panel
   --------------------------------------------------------------------- */
async function adminView() {
  if (!requireAuth()) return;
  if (!isAdmin()) {
    document.getElementById("app").innerHTML = `<div class="empty-state"><h3>অনুমতি নেই</h3><p>এই পেজটি শুধুমাত্র অ্যাডমিনদের জন্য।</p></div>`;
    return;
  }
  const tab = new URLSearchParams(location.search).get("tab") || "overview";
  const app = document.getElementById("app");
  app.innerHTML = `
    <h2 class="page-title">অ্যাডমিন প্যানেল</h2>
    <div class="admin-tabs">
      ${["overview:ড্যাশবোর্ড", "pending:অ্যাপ অনুমোদন", "apps:সব অ্যাপ", "users:ইউজার ম্যানেজমেন্ট", "categories:ক্যাটাগরি", "reports:রিপোর্ট"].map(t => {
        const [key, label] = t.split(":");
        return `<a href="/admin?tab=${key}" data-link class="admin-tab ${tab === key ? "active" : ""}">${label}</a>`;
      }).join("")}
    </div>
    <div id="admin-body"><div class="center-loader"><div class="spinner dark"></div></div></div>
  `;
  const body = qs("#admin-body");
  if (tab === "overview") return renderAdminOverview(body);
  if (tab === "pending") return renderAdminPending(body);
  if (tab === "apps") return renderAdminApps(body);
  if (tab === "users") return renderAdminUsers(body);
  if (tab === "categories") return renderAdminCategories(body);
  if (tab === "reports") return renderAdminReports(body);
}

async function renderAdminOverview(body) {
  const [allApps, users, reports] = await Promise.all([fetchAllAppsAdmin(), fetchAllUsers(), fetchReports()]);
  const totalDownloads = allApps.reduce((s, a) => s + (a.downloadCount || 0), 0);
  const pending = allApps.filter(a => a.status === "pending").length;
  body.innerHTML = `
    <div class="stat-cards">
      <div class="stat-card"><div class="num">${allApps.length}</div><div class="lbl">মোট অ্যাপ</div></div>
      <div class="stat-card"><div class="num">${pending}</div><div class="lbl">অনুমোদনের অপেক্ষায়</div></div>
      <div class="stat-card"><div class="num">${users.length}</div><div class="lbl">মোট ইউজার</div></div>
      <div class="stat-card"><div class="num">${totalDownloads}</div><div class="lbl">মোট ডাউনলোড</div></div>
    </div>
    <div class="stat-cards">
      <div class="stat-card"><div class="num">${reports.filter(r => r.status === "open").length}</div><div class="lbl">খোলা রিপোর্ট</div></div>
      <div class="stat-card"><div class="num">${allApps.filter(a => a.status === "approved").length}</div><div class="lbl">লাইভ অ্যাপ</div></div>
      <div class="stat-card"><div class="num">${allApps.filter(a => a.status === "rejected").length}</div><div class="lbl">প্রত্যাখ্যাত</div></div>
      <div class="stat-card"><div class="num">${users.filter(u => u.role === "admin").length}</div><div class="lbl">অ্যাডমিন</div></div>
    </div>`;
}

async function renderAdminPending(body) {
  const pending = await fetchPendingApps();
  if (pending.length === 0) { body.innerHTML = `<div class="empty-state"><h3>অনুমোদনের অপেক্ষায় কোনো অ্যাপ নেই</h3></div>`; return; }
  body.innerHTML = pending.map(a => `
    <div class="list-row">
      <div class="icon-wrap">${a.icon ? `<img src="${a.icon}">` : ""}</div>
      <div class="info">
        <div class="name">${escapeHtml(a.name)}</div>
        <div class="dev">${escapeHtml(a.developerName || "")} · ${escapeHtml(a.category || "")} · v${escapeHtml(a.latestVersion || "-")}</div>
      </div>
      <div class="row-actions">
        <a href="/app/${a.slug}" data-link class="btn btn-outline btn-sm">প্রিভিউ</a>
        <button class="btn btn-primary btn-sm act-approve" data-id="${a.id}">অনুমোদন</button>
        <button class="btn btn-danger btn-sm act-reject" data-id="${a.id}">প্রত্যাখ্যান</button>
      </div>
    </div>`).join("");
  qsa(".act-approve", body).forEach(b => b.addEventListener("click", async () => { await setAppStatus(b.dataset.id, "approved"); toast("অ্যাপ অনুমোদিত হয়েছে", "success"); state.appsCache = null; renderAdminPending(body); }));
  qsa(".act-reject", body).forEach(b => b.addEventListener("click", async () => { await setAppStatus(b.dataset.id, "rejected"); toast("অ্যাপ প্রত্যাখ্যান করা হয়েছে", "success"); renderAdminPending(body); }));
}

async function renderAdminApps(body) {
  const apps = await fetchAllAppsAdmin();
  body.innerHTML = `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>নাম</th><th>ডেভেলপার</th><th>স্ট্যাটাস</th><th>ডাউনলোড</th><th>একশন</th></tr></thead>
      <tbody>${apps.map(a => `
        <tr>
          <td>${escapeHtml(a.name)}</td>
          <td>${escapeHtml(a.developerName || "")}</td>
          <td><span class="badge ${a.status}">${a.status}</span></td>
          <td>${a.downloadCount || 0}</td>
          <td class="row-actions">
            <a href="/app/${a.slug}" data-link class="btn btn-outline btn-sm">দেখুন</a>
            ${a.status !== "approved" ? `<button class="btn btn-primary btn-sm act-approve" data-id="${a.id}">অনুমোদন</button>` : ""}
            ${a.status !== "rejected" ? `<button class="btn btn-outline btn-sm act-reject" data-id="${a.id}">প্রত্যাখ্যান</button>` : ""}
            <button class="btn btn-danger btn-sm act-delete" data-id="${a.id}">ডিলিট</button>
          </td>
        </tr>`).join("")}</tbody>
    </table></div>`;
  qsa(".act-approve", body).forEach(b => b.addEventListener("click", async () => { await setAppStatus(b.dataset.id, "approved"); state.appsCache = null; renderAdminApps(body); }));
  qsa(".act-reject", body).forEach(b => b.addEventListener("click", async () => { await setAppStatus(b.dataset.id, "rejected"); renderAdminApps(body); }));
  qsa(".act-delete", body).forEach(b => b.addEventListener("click", () => confirmModal("অ্যাপ ডিলিট করবেন?", "এই কাজটি ফিরিয়ে নেওয়া যাবে না।", async () => {
    await deleteAppDoc(b.dataset.id); toast("অ্যাপ ডিলিট হয়েছে", "success"); state.appsCache = null; renderAdminApps(body);
  })));
}

async function renderAdminUsers(body) {
  const users = await fetchAllUsers();
  body.innerHTML = `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>নাম</th><th>ইমেইল</th><th>রোল</th><th>স্ট্যাটাস</th><th>একশন</th></tr></thead>
      <tbody>${users.map(u => `
        <tr>
          <td>${escapeHtml(u.name || "")}</td>
          <td>${escapeHtml(u.email || "")}</td>
          <td><span class="badge ${u.role === "admin" ? "admin" : "user"}">${u.role}</span></td>
          <td>${u.blocked ? '<span class="badge rejected">ব্লকড</span>' : '<span class="badge approved">সক্রিয়</span>'}</td>
          <td class="row-actions">
            <button class="btn btn-outline btn-sm act-role" data-id="${u.id}" data-role="${u.role === "admin" ? "user" : "admin"}">${u.role === "admin" ? "অ্যাডমিন বাতিল" : "অ্যাডমিন করুন"}</button>
            <button class="btn btn-outline btn-sm act-block" data-id="${u.id}" data-block="${!u.blocked}">${u.blocked ? "আনব্লক" : "ব্লক"}</button>
          </td>
        </tr>`).join("")}</tbody>
    </table></div>`;
  qsa(".act-role", body).forEach(b => b.addEventListener("click", async () => { await setUserRole(b.dataset.id, b.dataset.role); renderAdminUsers(body); }));
  qsa(".act-block", body).forEach(b => b.addEventListener("click", async () => { await setUserBlocked(b.dataset.id, b.dataset.block === "true"); renderAdminUsers(body); }));
}

async function renderAdminCategories(body) {
  const snap = await getDocs(query(collection(db, "categories"), orderBy("name")));
  const cats = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  body.innerHTML = `
    <div class="inline-form">
      <input type="text" id="new-cat-name" placeholder="নতুন ক্যাটাগরির নাম">
      <button class="btn btn-primary" id="add-cat-btn">যুক্ত করুন</button>
      ${cats.length === 0 ? `<button class="btn btn-outline" id="seed-cat-btn">ডিফল্ট ক্যাটাগরি লোড করুন</button>` : ""}
    </div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>নাম</th><th>একশন</th></tr></thead>
      <tbody>${cats.map(c => `<tr><td>${escapeHtml(c.name)}</td><td><button class="btn btn-danger btn-sm act-del-cat" data-id="${c.id}">ডিলিট</button></td></tr>`).join("")}</tbody>
    </table></div>`;
  qs("#add-cat-btn", body).addEventListener("click", async () => {
    const val = qs("#new-cat-name", body).value.trim();
    if (!val) return;
    await addCategoryDb(val); toast("ক্যাটাগরি যুক্ত হয়েছে", "success"); renderAdminCategories(body);
  });
  qs("#seed-cat-btn", body)?.addEventListener("click", async () => { await seedDefaultCategories(); renderAdminCategories(body); });
  qsa(".act-del-cat", body).forEach(b => b.addEventListener("click", async () => { await deleteCategoryDb(b.dataset.id); renderAdminCategories(body); }));
}

async function renderAdminReports(body) {
  const reports = await fetchReports();
  if (reports.length === 0) { body.innerHTML = `<div class="empty-state"><h3>কোনো রিপোর্ট নেই</h3></div>`; return; }
  body.innerHTML = `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>অ্যাপ</th><th>কারণ</th><th>রিপোর্টার</th><th>স্ট্যাটাস</th><th>একশন</th></tr></thead>
      <tbody>${reports.map(r => `
        <tr>
          <td>${escapeHtml(r.appName || "")}</td>
          <td>${escapeHtml(r.reason || "")}</td>
          <td>${escapeHtml(r.reporterEmail || "")}</td>
          <td><span class="badge ${r.status === "open" ? "pending" : "approved"}">${r.status}</span></td>
          <td class="row-actions">${r.status === "open" ? `<button class="btn btn-outline btn-sm act-resolve" data-id="${r.id}">সমাধান হয়েছে</button>` : ""}</td>
        </tr>`).join("")}</tbody>
    </table></div>`;
  qsa(".act-resolve", body).forEach(b => b.addEventListener("click", async () => { await resolveReport(b.dataset.id); renderAdminReports(body); }));
}

function confirmModal(title, msg, onConfirm) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-card">
      <h3>${escapeHtml(title)}</h3><p>${escapeHtml(msg)}</p>
      <div class="modal-actions">
        <button class="btn btn-outline" id="cm-cancel">বাতিল</button>
        <button class="btn btn-danger" id="cm-ok">নিশ্চিত করুন</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#cm-cancel").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#cm-ok").addEventListener("click", () => { overlay.remove(); onConfirm(); });
}

/* ---------------------------------------------------------------------
   15. Routes & bootstrap
   --------------------------------------------------------------------- */
route("/", homeView);
route("/search", searchView);
route("/category/:name", async ({ name }) => { history.replaceState({}, "", `/?cat=${encodeURIComponent(name)}`); await homeView(); });
route("/app/:slug", appDetailView);
route("/login", loginView);
route("/signup", signupView);
route("/upload", uploadView);
route("/dashboard", dashboardView);
route("/admin", adminView);

document.getElementById("year").textContent = new Date().getFullYear();

// Wait for first auth state resolution before first render so the topbar
// and any protected route checks reflect the real login state immediately.
function boot() {
  if (state.authReady) { router(); }
  else document.addEventListener("authchanged", () => router(), { once: true });
}
boot();
