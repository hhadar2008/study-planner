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
  getDoc,
  setDoc,
  Bytes,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { notify, dndActive } from "./notify.js";

/* ==================== צ'אט קבוצתי ====================
   teams/{teamId}/chat/{msgId} = { uid, name, text, createdAt }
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
const MAX_FILE = 5 * 1024 * 1024; // 5MB
const CHUNK = 700 * 1024; // מסמך ב-Firestore מוגבל ל-1MB, לכן מפצלים
const KEEP = 150; // כמה הודעות אחרונות נטענות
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
    toast(`${m.name || "חברה"} ב${team}: ${String(m.text).slice(0, 60)}`, "i-msg");
    notify("chat", `${m.name || "חברה"} · ${team}`, m.text, { tag: "chat-" + teamId });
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
  confirmDel = null;
  root.innerHTML = `<section class="panel chat-panel" aria-labelledby="chatTitle">
    <div class="chat-head">
      <h3 id="chatTitle"><svg class="ic"><use href="#i-msg"/></svg> צ'אט הקבוצה</h3>
      <span class="subtitle">${esc(T().name(teamId))} · רק חברות הקבוצה רואות</span>
    </div>
    <div class="chat-list" id="chatList" role="log" aria-live="polite" aria-label="הודעות"></div>
    <form class="chat-form" id="chatForm">
      <input type="file" id="chatFile" hidden />
      <button class="btn btn-ghost" type="button" id="chatAttach" aria-label="צירוף קובץ" title="צירוף קובץ (עד 5MB)">📎</button>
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
            <div class="chat-bubble">${m.file ? `<button type="button" class="chat-file" data-file="${esc(m.id)}" title="הורדה">📎 <span>${esc(m.file.name)}</span><small>${fmtSize(m.file.size)}</small></button>` : `<span class="chat-text">${esc(m.text)}</span>`}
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
  if (!text || !mountedTeam || !user) return;
  if (Date.now() - lastSend < 800) return;
  lastSend = Date.now();
  input.value = "";
  autosize(input);
  try {
    await addDoc(collection(db, "teams", mountedTeam, "chat"), {
      uid: user.uid,
      name: T().myName() || "חברה",
      text,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Chat send failed:", err);
    input.value = text;
    toast("ההודעה לא נשלחה. ודאי שכללי Firestore עודכנו", "i-lock");
  }
}

const fmtSize = (n) => (n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const chunkRef = (teamId, msgId, i) => doc(db, "teams", teamId, "chat", msgId, "chunks", String(i));

async function sendFile(file) {
  const teamId = mountedTeam;
  if (!file || !teamId || !user) return;
  if (!file.size) return toast("הקובץ ריק", "i-lock");
  if (file.size > MAX_FILE) return toast("הקובץ גדול מדי. אפשר עד 5MB", "i-lock");
  const btn = $("chatAttach");
  if (btn) btn.disabled = true;
  toast("מעלה את הקובץ…", "i-msg");
  try {
    const msg = doc(collection(db, "teams", teamId, "chat"));
    const data = new Uint8Array(await file.arrayBuffer());
    const chunks = Math.ceil(data.length / CHUNK);
    for (let i = 0; i < chunks; i++) {
      await setDoc(chunkRef(teamId, msg.id, i), {
        uid: user.uid,
        data: Bytes.fromUint8Array(data.subarray(i * CHUNK, (i + 1) * CHUNK)),
      });
    }
    const name = file.name.slice(-150);
    await setDoc(msg, {
      uid: user.uid,
      name: T().myName() || "חברה",
      text: `📎 ${name}`,
      file: { name, size: file.size, chunks },
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("File send failed:", err);
    toast("הקובץ לא נשלח. ודאי שכללי Firestore עודכנו", "i-lock");
  } finally {
    if ($("chatAttach")) $("chatAttach").disabled = false;
  }
}

async function downloadFile(teamId, m) {
  try {
    const parts = [];
    for (let i = 0; i < m.file.chunks; i++) {
      const snap = await getDoc(chunkRef(teamId, m.id, i));
      parts.push(snap.data().data.toUint8Array());
    }
    // תמיד כהורדה ולא לתצוגה, כדי שקובץ לא ירוץ בתוך האתר
    const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: m.file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    console.warn("File download failed:", err);
    toast("ההורדה לא הצליחה", "i-lock");
  }
}

document.addEventListener("change", (e) => {
  if (e.target?.id !== "chatFile") return;
  sendFile(e.target.files[0]);
  e.target.value = "";
});
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#chatAttach")) return $("chatFile")?.click();
  const f = e.target.closest?.("[data-file]");
  const m = f && (msgs[mountedTeam] || []).find((x) => x.id === f.dataset.file);
  if (m) downloadFile(mountedTeam, m);
});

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
    const m = (msgs[mountedTeam] || []).find((x) => x.id === id);
    for (let i = 0; i < (m?.file?.chunks || 0); i++) await deleteDoc(chunkRef(mountedTeam, id, i)).catch(() => {});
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
