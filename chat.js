import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limitToLast,
  serverTimestamp,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { notify, dndActive } from "./notify.js";

/* ==================== צ'אט קבוצתי ====================
   teams/{teamId}/chat/{msgId} = { uid, name, text, createdAt, file? }
   file = { name, type, size, data } : תמונה (מכווצת) או קובץ קטן, נשמרים בתוך ההודעה כ-data URL (בלי Firebase Storage)
   רק חברות הקבוצה קוראות וכותבות. כל אחת מוחקת את ההודעות שלה,
   ומנהלת הקבוצה יכולה למחוק כל הודעה. */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const toast = (t, ic = "i-msg") => window.__sp?.showToast?.(t, ic);
const T = () => window.__teams;

const MAX_LEN = 500;
const KEEP = 60; // כמה הודעות אחרונות נטענות (הודעות עם קבצים כבדות יותר)
const MAX_FILE_BYTES = 500 * 1024; // קובץ שאינו תמונה: עד 500KB
const IMG_MAX_SIDE = 1280; // תמונות מכווצות לרוחב/גובה מרבי
const IMG_MAX_CHARS = 700000; // אחרי כיווץ, התמונה לא חורגת מזה (מגבלת Firestore: 1MB להודעה)
const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|js|mjs|vbs|ps1|apk|jar|sh|html?|svgz?|dll|lnk)$/i;
let staged = null; // קובץ שנבחר וממתין לשליחה: { name, type, size, data }
const isImg = (f) => /^data:image\/(jpeg|png|webp|gif);base64,/.test(f?.data || "");
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
const msgLabel = (m) => (m.text ? String(m.text) : m.file ? (isImg(m.file) ? "📷 תמונה" : "📎 " + (m.file.name || "קובץ")) : "");
const READ_KEY = "sp_chat_read_";

let user = null;
const msgs = {}; // teamId -> [{id, ...}]
const unsubs = {}; // teamId -> fn
const firstLoad = {}; // teamId -> true אחרי הטעינה הראשונה
let mountedTeam = null;
let lastSend = 0;
let confirmDel = null;
let cloudMutedCount = 0; // מונה סמכותי מהשרת, כולל הודעות שהגיעו כשהאפליקציה הייתה סגורה
let userSummaryUnsub = null;
let userSummaryReady = false;
let summaryTimer = null;
let summaryInFlight = false;

const viewOpen = () => !$("teamsView")?.classList.contains("hidden");
const chatVisible = (teamId) =>
  viewOpen() && document.visibilityState === "visible" && mountedTeam === teamId;

const msgTime = (m) => m.createdAt?.toMillis?.() ?? (m.pending ? Date.now() : 0);
const lastRead = (teamId) => Number(localStorage.getItem(READ_KEY + teamId) || 0);
function markRead(teamId) {
  const list = msgs[teamId] || [];
  const last = list.length ? msgTime(list[list.length - 1]) : Date.now();
  localStorage.setItem(READ_KEY + teamId, String(Math.max(last, lastRead(teamId))));
  updateBadge();
}
function unreadCount(teamId) {
  const since = lastRead(teamId);
  return (msgs[teamId] || []).filter((m) => m.uid !== user?.uid && msgTime(m) > since).length;
}
function updateBadge() {
  const total = (T()?.ids() || []).reduce((a, id) => a + unreadCount(id), 0);
  const b = $("chatBadge");
  if (!b) return;
  b.textContent = total > 99 ? "99+" : String(total);
  b.classList.toggle("hidden", !total);
}

function queueDndSummary(delay = 900) {
  if (!user || window.__sp?.timer?.running()) return;
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(flushDndSummary, delay);
}

async function flushDndSummary() {
  if (!user || summaryInFlight || window.__sp?.timer?.running()) return;
  if (!userSummaryReady || cloudMutedCount <= 0) return;
  summaryInFlight = true;
  let total = 0;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "users", user.uid);
      const snap = await tx.get(ref);
      total = Math.max(0, Number(snap.data()?.dndPendingChat) || 0);
      if (total > 0) {
        tx.set(ref, {
          dndPendingChat: 0,
          dndPendingChatClearedAt: serverTimestamp(),
        }, { merge: true });
      }
    });
    cloudMutedCount = 0;
  } catch (err) {
    // לא מאפסים את המונה המקומי במקרה של כשל, כדי שהסיכום לא יאבד.
    console.warn("Could not clear deferred chat count:", err);
    summaryInFlight = false;
    return;
  }
  summaryInFlight = false;
  if (total > 0) toast(`בזמן הלמידה הגיעו ${total} הודעות`, "i-msg");
}

function watchDeferredChatCount(nextUser) {
  if (userSummaryUnsub) userSummaryUnsub();
  userSummaryUnsub = null;
  userSummaryReady = false;
  cloudMutedCount = 0;
  if (!nextUser) return;
  userSummaryUnsub = onSnapshot(
    doc(db, "users", nextUser.uid),
    (snap) => {
      cloudMutedCount = Math.max(0, Number(snap.data()?.dndPendingChat) || 0);
      userSummaryReady = true;
      if (cloudMutedCount > 0 && !window.__sp?.timer?.running()) queueDndSummary();
    },
    (err) => console.warn("Deferred chat count listener failed:", err),
  );
}

/* ---------- האזנה לכל הקבוצות שלי ---------- */
function syncListeners() {
  const ids = user ? T()?.ids() || [] : [];
  Object.keys(unsubs).forEach((id) => {
    if (ids.includes(id)) return;
    unsubs[id]();
    delete unsubs[id];
    delete msgs[id];
    delete firstLoad[id];
  });
  ids.forEach((id) => {
    if (unsubs[id]) return;
    unsubs[id] = onSnapshot(
      query(collection(db, "teams", id, "chat"), orderBy("createdAt"), limitToLast(KEEP)),
      { includeMetadataChanges: false },
      (snap) => onMessages(id, snap),
      (err) => console.warn("Chat listener failed:", err),
    );
  });
  updateBadge();
  mount();
}

function onMessages(teamId, snap) {
  const fresh = [];
  if (firstLoad[teamId]) {
    snap.docChanges().forEach((ch) => {
      if (ch.type === "added") fresh.push({ id: ch.doc.id, ...ch.doc.data() });
    });
  }
  msgs[teamId] = snap.docs.map((d) => ({
    id: d.id,
    pending: d.metadata.hasPendingWrites,
    ...d.data(),
  }));
  firstLoad[teamId] = true;

  const others = fresh.filter((m) => m.uid !== user?.uid);
  if (others.length && dndActive()) {
    // לא מקפיצים toast או Notification בזמן למידה.
    // Cloud Function מונה את ההודעות בשרת, גם כשהאפליקציה סגורה.
  } else if (others.length && !chatVisible(teamId)) {
    const m = others[others.length - 1];
    const team = T()?.name(teamId) || "הקבוצה";
    toast(`${m.name || "חברה"} ב${team}: ${msgLabel(m).slice(0, 60)}`, "i-msg");
    notify("chat", `${m.name || "חברה"} · ${team}`, msgLabel(m), { tag: "chat-" + teamId });
  }
  if (chatVisible(teamId)) markRead(teamId);
  updateBadge();
  if (mountedTeam === teamId) renderMessages();
}

/* ---------- תצוגה ---------- */
function mount() {
  const root = $("teamChatRoot");
  if (!root) return;
  const teamId = user ? T()?.active() : null;
  if (!teamId) {
    root.innerHTML = "";
    mountedTeam = null;
    return;
  }
  if (mountedTeam === teamId && root.firstChild) {
    renderMessages();
    return;
  }
  mountedTeam = teamId;
  staged = null;
  confirmDel = null;
  root.innerHTML = `<section class="panel chat-panel" aria-labelledby="chatTitle">
    <div class="chat-head">
      <h3 id="chatTitle"><svg class="ic"><use href="#i-msg"/></svg> צ'אט הקבוצה</h3>
      <span class="subtitle">${esc(T().name(teamId))} · רק חברות הקבוצה רואות</span>
    </div>
    <div class="chat-list" id="chatList" role="log" aria-live="polite" aria-label="הודעות"></div>
    <div class="chat-staged hidden" id="chatStaged"></div>
    <form class="chat-form" id="chatForm">
      <button class="btn btn-ghost chat-attach" type="button" id="chatAttach" aria-label="צירוף תמונה או קובץ" title="צירוף תמונה או קובץ">📎</button>
      <input type="file" id="chatFile" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.csv,.zip" />
      <textarea id="chatInput" class="chat-input" rows="1" maxlength="${MAX_LEN}" placeholder="כתבי הודעה… (Enter לשליחה, Shift+Enter לשורה חדשה)" aria-label="הודעה חדשה"></textarea>
      <button class="btn btn-dark" type="submit" aria-label="שליחה"><svg class="ic"><use href="#i-send"/></svg></button>
    </form>
  </section>`;
  renderMessages(true);
  if (viewOpen()) markRead(teamId);
}

function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayTitle(ms) {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (dayKey(ms) === dayKey(today.getTime())) return "היום";
  if (dayKey(ms) === dayKey(y.getTime())) return "אתמול";
  return d.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" });
}

function renderMessages(forceBottom = false) {
  const list = $("chatList");
  if (!list || !mountedTeam) return;
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const items = msgs[mountedTeam] || [];
  const canModerate = T()?.isOwner(mountedTeam);
  let prevDay = "";
  let prevUid = "";
  list.innerHTML = items.length
    ? items
        .map((m) => {
          const t = msgTime(m);
          const dk = dayKey(t);
          const sep = dk !== prevDay ? `<div class="chat-day"><span>${esc(dayTitle(t))}</span></div>` : "";
          const mine = m.uid === user?.uid;
          const grouped = !sep && prevUid === m.uid;
          prevDay = dk;
          prevUid = m.uid;
          const time = new Date(t).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
          const del =
            mine || canModerate
              ? `<button type="button" class="chat-del" data-del="${esc(m.id)}" aria-label="מחיקת הודעה" title="מחיקה">${confirmDel === m.id ? "למחוק?" : "×"}</button>`
              : "";
          return `${sep}<div class="chat-msg ${mine ? "mine" : ""} ${grouped ? "grouped" : ""}">
            ${!mine && !grouped ? `<span class="chat-name">${esc(m.name || "חברה")}</span>` : ""}
            <div class="chat-bubble">${attachmentHtml(m.file)}${m.text ? `<span class="chat-text">${esc(m.text)}</span>` : ""}
              <span class="chat-meta">${m.pending ? "שולחת…" : time}${del}</span></div>
          </div>`;
        })
        .join("")
    : `<p class="chat-empty">עוד אין הודעות. אפשר לפתוח בברכה, בשאלה, או בתיאום זמן למידה משותף.</p>`;
  if (forceBottom || nearBottom) list.scrollTop = list.scrollHeight;
}

async function send() {
  const input = $("chatInput");
  const text = (input?.value || "").trim().slice(0, MAX_LEN);
  if ((!text && !staged) || !mountedTeam || !user) return;
  if (Date.now() - lastSend < 800) return;
  lastSend = Date.now();
  const file = staged;
  input.value = "";
  autosize(input);
  setStaged(null);
  try {
    await addDoc(collection(db, "teams", mountedTeam, "chat"), {
      uid: user.uid,
      name: T().myName() || "חברה",
      text,
      ...(file ? { file } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Chat send failed:", err);
    input.value = text;
    if (file) setStaged(file);
    toast("ההודעה לא נשלחה. ודאי שכללי Firestore עודכנו", "i-lock");
  }
}

/* ---------- קבצים ותמונות ---------- */
function attachmentHtml(f) {
  if (!f || typeof f.data !== "string" || !f.data.startsWith("data:")) return "";
  if (isImg(f)) return `<img class="chat-img" src="${esc(f.data)}" alt="${esc(f.name || "תמונה")}" data-zoom loading="lazy" />`;
  return `<a class="chat-file" href="${esc(f.data)}" download="${esc(f.name || "קובץ")}"><span aria-hidden="true">📎</span><span class="chat-file-name">${esc(f.name || "קובץ")}</span><small>${fmtSize(Number(f.size) || 0)}</small></a>`;
}

const readAsDataUrl = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("קריאת הקובץ נכשלה"));
    r.readAsDataURL(file);
  });

// תמונה: חיתוך לגודל סביר וכיווץ ל-JPEG, כך שתיכנס בהודעה אחת
async function compressImage(file) {
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, IMG_MAX_SIDE / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 5; attempt++) {
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.82, 0.7, 0.55]) {
      const url = c.toDataURL("image/jpeg", q);
      if (url.length <= IMG_MAX_CHARS) {
        bmp.close?.();
        const base = (file.name || "תמונה").replace(/\.[^.]+$/, "");
        return { name: base.slice(0, 100) + ".jpg", type: "image/jpeg", size: Math.round((url.length * 3) / 4), data: url };
      }
    }
    scale *= 0.75;
  }
  bmp.close?.();
  throw new Error("התמונה גדולה מדי גם אחרי כיווץ");
}

async function prepareFile(file) {
  if (!file) return null;
  if (BLOCKED_EXT.test(file.name || "")) throw new Error("אי אפשר לשלוח סוג קובץ כזה");
  if (/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return compressImage(file);
  if (file.size > MAX_FILE_BYTES) throw new Error(`הקובץ גדול מדי (עד ${fmtSize(MAX_FILE_BYTES)}). אפשר לשלוח קישור ל-Drive במקום`);
  const data = await readAsDataUrl(file);
  if (data.length > IMG_MAX_CHARS + 150000) throw new Error("הקובץ גדול מדי");
  return { name: String(file.name || "קובץ").slice(0, 110), type: String(file.type || "application/octet-stream").slice(0, 90), size: file.size, data };
}

function setStaged(f) {
  staged = f;
  const box = $("chatStaged");
  if (!box) return;
  box.classList.toggle("hidden", !f);
  box.innerHTML = f
    ? `${isImg(f) ? `<img src="${esc(f.data)}" alt="" />` : `<span aria-hidden="true">📎</span>`}<span class="chat-staged-name">${esc(f.name)} · ${fmtSize(f.size)}</span><button type="button" class="chat-staged-x" id="chatStagedX" aria-label="הסרת הקובץ" title="הסרה">×</button>`
    : "";
}

async function stageFromFile(file) {
  if (!file) return;
  try {
    toast("מכינה את הקובץ…", "i-msg");
    setStaged(await prepareFile(file));
    $("chatInput")?.focus();
  } catch (err) {
    console.warn("Chat attach failed:", err);
    toast(err?.message || "צירוף הקובץ נכשל", "i-lock");
  }
}

function zoomImage(src) {
  const o = document.createElement("div");
  o.className = "chat-zoom";
  o.innerHTML = `<img src="${esc(src)}" alt="" />`;
  const close = () => {
    o.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && close();
  o.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  document.body.appendChild(o);
}

function autosize(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(140, el.scrollHeight) + "px";
}

/* ---------- אירועים ---------- */
document.addEventListener("submit", (e) => {
  if (e.target?.id !== "chatForm") return;
  e.preventDefault();
  send();
});
document.addEventListener("keydown", (e) => {
  if (e.target?.id !== "chatInput") return;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});
document.addEventListener("input", (e) => {
  if (e.target?.id === "chatInput") autosize(e.target);
});
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#chatAttach")) $("chatFile")?.click();
  else if (e.target.closest?.("#chatStagedX")) setStaged(null);
  else if (e.target.matches?.(".chat-img[data-zoom]")) zoomImage(e.target.src);
});
document.addEventListener("change", (e) => {
  if (e.target?.id !== "chatFile") return;
  const f = e.target.files?.[0];
  e.target.value = "";
  stageFromFile(f);
});
// הדבקת תמונה (Ctrl+V) בשדה ההודעה
document.addEventListener("paste", (e) => {
  if (e.target?.id !== "chatInput") return;
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/"));
  if (f) {
    e.preventDefault();
    stageFromFile(f);
  }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-del]");
  if (!b || !mountedTeam || !$("chatList")?.contains(b)) return;
  const id = b.dataset.del;
  if (confirmDel !== id) {
    confirmDel = id;
    renderMessages();
    setTimeout(() => {
      if (confirmDel === id) {
        confirmDel = null;
        renderMessages();
      }
    }, 3000);
    return;
  }
  confirmDel = null;
  try {
    await deleteDoc(doc(db, "teams", mountedTeam, "chat", id));
  } catch (err) {
    console.warn("Chat delete failed:", err);
    toast("המחיקה לא הצליחה", "i-lock");
  }
});

window.addEventListener("sp-teams-changed", syncListeners);
window.addEventListener("sp-timer-changed", () => {
  if (window.__sp?.timer?.running()) return;
  queueDndSummary(1200);
});
window.addEventListener("sp-view-teams", () => {
  mount();
  if (mountedTeam) markRead(mountedTeam);
  renderMessages(true);
});
document.addEventListener("visibilitychange", () => {
  if (mountedTeam && chatVisible(mountedTeam)) markRead(mountedTeam);
});
// מעבר בין המסכים: כשהקבוצות לא בתצוגה, לא מסמנים כנקרא
setInterval(() => {
  if (mountedTeam && chatVisible(mountedTeam) && unreadCount(mountedTeam)) markRead(mountedTeam);
}, 3000);

onAuthStateChanged(auth, (u) => {
  user = u;
  syncListeners();
  watchDeferredChatCount(u);
});
