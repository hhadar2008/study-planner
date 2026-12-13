import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* ==================== קבוצות: מבנה הנתונים ====================
   teams/{teamId}                 - שם, מנהלת הקבוצה וקוד הזמנה
   teams/{teamId}/members/{uid}   - "כרטיס הישגים" שכל חברה כותבת על עצמה
   teamInvites/{CODE}             - קוד הזמנה -> teamId (קריאה בודדת בלבד)
   users/{uid}.teamIds            - הקבוצות שלי
   המסמך הפרטי של המשתמשת לא נחשף; רק הכרטיס המשותף. */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const sp = () => window.__sp;
const toast = (text, icon = "i-check") => sp()?.showToast?.(text, icon);

const emitTeams = () => window.dispatchEvent(new Event("sp-teams-changed"));
const SHARE_KEY = "sp_team_share_tasks";
const ACTIVE_KEY = "sp_team_active";
const PENDING_JOIN_KEY = "sp_pending_join";
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

let user = null;
let teamIds = [];
let teams = {}; // id -> { id, name, ownerUid, inviteCode }
let members = {}; // id -> [ {uid, ...} ]
let memberUnsubs = {};
let activeTeam = localStorage.getItem(ACTIVE_KEY) || null;
let joinPreview = null; // { code, teamId, teamName }
let loading = false;
let lastRenderSig = "";
const openCards = new Set(); // כרטיסים פתוחים, כדי שלא ייסגרו בעדכון
let publishTimer = null;
let lastPublishedSig = "";

/* ==================== עזרים ==================== */
const shareTasks = () => localStorage.getItem(SHARE_KEY) !== "0";

function genCode() {
  const arr = new Uint32Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
}

function viewIsOpen() {
  const v = $("teamsView");
  return Boolean(v) && !v.classList.contains("hidden");
}

function firstName() {
  const n = (user?.displayName || user?.email || "משתמשת").trim();
  return n.split(/[\s@]/)[0].slice(0, 20);
}

function dayLabel(key) {
  const d = new Date(`${key}T00:00:00`);
  return d.toLocaleDateString("he-IL", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
  });
}

function fmtMin(m) {
  m = Number(m) || 0;
  if (m < 60) return `${m} דק׳`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} שע׳ ${r} דק׳` : `${h} שע׳`;
}

/* ==================== כרטיס ההישגים שלי ==================== */
function buildStats() {
  const s = sp();
  const d = s.getData();
  const share = shareTasks();
  const today = new Date();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    const k = s.formatDateKey(dt);
    const tasks = d.days[k]?.tasks || [];
    const done = tasks.filter((t) => s.calculateTaskProgress(t) === 100);
    days.push({
      k,
      total: tasks.length,
      done: done.length,
      titles: share
        ? done.slice(0, 12).map((t) => String(t.title || "").slice(0, 60))
        : [],
    });
  }
  const focusWeekMin = days.reduce(
    (a, x) => a + Math.round((d.focus?.[x.k] || 0) / 60),
    0,
  );
  const pointsWeek = days.reduce((a, x) => a + (d.pointsByDay?.[x.k] || 0), 0);
  return {
    uid: user.uid,
    name: firstName(),
    photoURL: user.photoURL || "",
    points: d.points || 0,
    pointsWeek,
    streak: s.calcStreak(),
    focusWeekMin,
    days,
    shareTasks: share,
  };
}

async function publishOne(teamId, stats, extra = {}) {
  await setDoc(
    doc(db, "teams", teamId, "members", user.uid),
    { ...stats, ...extra, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

async function publishAll(force = false) {
  if (!user || !teamIds.length || !sp()) return;
  const stats = buildStats();
  const sig = JSON.stringify(stats);
  if (!force && sig === lastPublishedSig) return;
  for (const id of [...teamIds]) {
    try {
      await publishOne(id, stats);
    } catch (err) {
      if (err?.code === "permission-denied") {
        await dropTeam(id, "הוסרת מהקבוצה או שהיא נמחקה");
      } else {
        console.warn("Team publish failed:", err);
      }
    }
  }
  lastPublishedSig = sig;
}

function schedulePublish(delay = 30000) {
  if (publishTimer) return;
  publishTimer = setTimeout(() => {
    publishTimer = null;
    publishAll();
  }, delay);
}

window.addEventListener("sp-synced", () => schedulePublish());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") publishAll();
});

/* ==================== טעינה והאזנה ==================== */
async function persistTeamIds(fn) {
  try {
    await setDoc(
      doc(db, "users", user.uid),
      { teamIds: fn },
      { merge: true },
    );
  } catch (err) {
    console.warn("teamIds update failed:", err);
  }
}

function stopMemberListener(id) {
  memberUnsubs[id]?.();
  delete memberUnsubs[id];
}

function listenMembers(id) {
  if (memberUnsubs[id]) return;
  memberUnsubs[id] = onSnapshot(
    collection(db, "teams", id, "members"),
    (snap) => {
      members[id] = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
      render();
    },
    (err) => {
      console.warn("Members listener failed:", err);
      if (err?.code === "permission-denied") dropTeam(id);
    },
  );
}

async function dropTeam(id, message) {
  stopMemberListener(id);
  teamIds = teamIds.filter((x) => x !== id);
  delete teams[id];
  delete members[id];
  if (activeTeam === id) activeTeam = teamIds[0] || null;
  if (user) await persistTeamIds(arrayRemove(id));
  if (message) toast(message, "i-lock");
  emitTeams();
  render();
}

async function loadTeams() {
  if (!user) return;
  loading = true;
  render();
  try {
    const uSnap = await getDoc(doc(db, "users", user.uid));
    const ids = Array.isArray(uSnap.data()?.teamIds) ? uSnap.data().teamIds : [];
    teamIds = [];
    for (const id of ids) {
      try {
        const t = await getDoc(doc(db, "teams", id));
        if (!t.exists()) throw new Error("gone");
        teams[id] = { id, ...t.data() };
        teamIds.push(id);
        listenMembers(id);
      } catch (_) {
        await persistTeamIds(arrayRemove(id)); // הקבוצה נמחקה או שהוסרתי ממנה
      }
    }
    if (!teamIds.includes(activeTeam)) activeTeam = teamIds[0] || null;
  } catch (err) {
    console.warn("Load teams failed:", err);
  }
  loading = false;
  render();
  emitTeams();
  schedulePublish(3000);
  checkPendingJoin();
}

onAuthStateChanged(auth, (u) => {
  user = u;
  Object.keys(memberUnsubs).forEach(stopMemberListener);
  teamIds = [];
  teams = {};
  members = {};
  joinPreview = null;
  lastPublishedSig = "";
  emitTeams();
  if (u) loadTeams();
  else render();
});

/* ==================== פעולות ==================== */
async function createTeam(name) {
  name = name.trim().slice(0, 40);
  if (!name) return toast("כתבי שם לקבוצה", "i-lock");
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = genCode();
    const teamRef = doc(collection(db, "teams"));
    try {
      const batch = writeBatch(db);
      batch.set(teamRef, {
        name,
        ownerUid: user.uid,
        inviteCode: code,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, "teamInvites", code), {
        teamId: teamRef.id,
        teamName: name,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, "teams", teamRef.id, "members", user.uid), {
        ...buildStats(),
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      teams[teamRef.id] = { id: teamRef.id, name, ownerUid: user.uid, inviteCode: code };
      teamIds.push(teamRef.id);
      activeTeam = teamRef.id;
      localStorage.setItem(ACTIVE_KEY, activeTeam);
      await persistTeamIds(arrayUnion(teamRef.id));
      listenMembers(teamRef.id);
      toast("הקבוצה נוצרה", "i-users");
      emitTeams();
      render();
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  console.warn("Create team failed:", lastErr);
  toast("לא הצלחנו ליצור את הקבוצה, נסי שוב", "i-lock");
}

async function lookupInvite(rawCode) {
  const code = String(rawCode || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) return toast("הקוד קצר מדי", "i-lock");
  try {
    const snap = await getDoc(doc(db, "teamInvites", code));
    if (!snap.exists()) return toast("לא מצאנו קבוצה עם הקוד הזה", "i-lock");
    const { teamId, teamName } = snap.data();
    if (teamIds.includes(teamId)) {
      activeTeam = teamId;
      toast("את כבר בקבוצה הזו", "i-check");
      return render();
    }
    joinPreview = { code, teamId, teamName };
    render();
  } catch (err) {
    console.warn("Invite lookup failed:", err);
    toast("לא הצלחנו לבדוק את הקוד, נסי שוב", "i-lock");
  }
}

async function confirmJoin() {
  if (!joinPreview) return;
  const { code, teamId } = joinPreview;
  try {
    await publishOne(teamId, buildStats(), {
      inviteCode: code,
      joinedAt: serverTimestamp(),
    });
    const t = await getDoc(doc(db, "teams", teamId));
    teams[teamId] = { id: teamId, ...t.data() };
    teamIds.push(teamId);
    activeTeam = teamId;
    localStorage.setItem(ACTIVE_KEY, teamId);
    await persistTeamIds(arrayUnion(teamId));
    listenMembers(teamId);
    joinPreview = null;
    toast("הצטרפת לקבוצה", "i-users");
    emitTeams();
    render();
  } catch (err) {
    console.warn("Join failed:", err);
    toast("ההצטרפות לא הצליחה, בדקי את הקוד ונסי שוב", "i-lock");
  }
}

async function leaveTeam(id) {
  const t = teams[id];
  const isOwner = t?.ownerUid === user.uid;
  const msg = isOwner
    ? `למחוק את הקבוצה "${t.name}" לכולן? אי אפשר לבטל.`
    : `לעזוב את הקבוצה "${t?.name}"?`;
  if (!confirm(msg)) return;
  try {
    if (isOwner) {
      const all = await getDocs(collection(db, "teams", id, "members"));
      const batch = writeBatch(db);
      all.forEach((d) => batch.delete(d.ref));
      if (t.inviteCode) batch.delete(doc(db, "teamInvites", t.inviteCode));
      batch.delete(doc(db, "teams", id));
      await batch.commit();
    } else {
      const batch = writeBatch(db);
      batch.delete(doc(db, "teams", id, "members", user.uid));
      await batch.commit();
    }
    await dropTeam(id, isOwner ? "הקבוצה נמחקה" : "עזבת את הקבוצה");
  } catch (err) {
    console.warn("Leave failed:", err);
    toast("הפעולה לא הצליחה, נסי שוב", "i-lock");
  }
}

async function removeMember(teamId, uid, name) {
  if (!confirm(`להסיר את ${name} מהקבוצה?`)) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "teams", teamId, "members", uid));
    await batch.commit();
  } catch (err) {
    console.warn("Remove member failed:", err);
    toast("ההסרה לא הצליחה", "i-lock");
  }
}

function checkPendingJoin() {
  const fromUrl = new URLSearchParams(location.search).get("join");
  const code = fromUrl || localStorage.getItem(PENDING_JOIN_KEY);
  if (!code) return;
  if (!user) {
    localStorage.setItem(PENDING_JOIN_KEY, code);
    return;
  }
  localStorage.removeItem(PENDING_JOIN_KEY);
  if (fromUrl) {
    const url = new URL(location.href);
    url.searchParams.delete("join");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  $("btnViewTeams")?.click();
  lookupInvite(code);
}

// הקישור נפתח כשלא מחוברות: שומרים את הקוד עד אחרי ההתחברות
(() => {
  const c = new URLSearchParams(location.search).get("join");
  if (c) localStorage.setItem(PENDING_JOIN_KEY, c);
})();

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg, "i-check");
  } catch (_) {
    window.prompt("העתיקי את הטקסט:", text);
  }
}

/* ==================== תצוגה ==================== */
function avatar(m) {
  if (m.photoURL) {
    return `<img class="member-avatar" src="${esc(m.photoURL)}" alt="" referrerpolicy="no-referrer" />`;
  }
  return `<span class="member-avatar member-avatar-letter">${esc((m.name || "?").slice(0, 1))}</span>`;
}

function memberCard(teamId, m, rank, isOwnerView) {
  const me = m.uid === user.uid;
  const days = Array.isArray(m.days) ? m.days : [];
  const today = days[0] || { done: 0, total: 0 };
  const weekDone = days.reduce((a, x) => a + (x.done || 0), 0);
  const key = `${teamId}:${m.uid}`;
  const detail = days
    .filter((x) => x.done > 0)
    .map((x) => {
      const items = x.titles?.length
        ? `<ul>${x.titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
        : `<p class="subtitle">${x.done} משימות הושלמו</p>`;
      return `<div class="member-day"><b>${esc(dayLabel(x.k))}</b> <span class="subtitle">(${x.done}/${x.total})</span>${items}</div>`;
    })
    .join("");
  const live = !me && window.__live?.isLive(teamId, m.uid);
  const watchBtn = live
    ? `<button class="btn btn-dark btn-sm" data-watch="${esc(m.uid)}" data-name="${esc(m.name || "")}">צפייה בשידור</button>`
    : "";
  const removeBtn =
    isOwnerView && !me
      ? `<button class="btn btn-ghost btn-sm" data-remove="${esc(m.uid)}" data-name="${esc(m.name || "")}">הסרה</button>`
      : "";
  return `<article class="panel member-card ${me ? "is-me" : ""}">
    <div class="member-top">
      <span class="member-rank">${rank}</span>
      ${avatar(m)}
      <div class="member-name"><strong>${esc(m.name || "חברה")}</strong>${me ? ' <span class="subtitle">(את)</span>' : ""}${live ? ' <span class="live-badge">● שידור חי</span>' : ""}</div>
      ${watchBtn}${removeBtn}
    </div>
    <div class="member-stats">
      <div><b>${(m.pointsWeek || 0).toLocaleString("he-IL")}</b><span>נקודות השבוע</span></div>
      <div><b>${(m.points || 0).toLocaleString("he-IL")}</b><span>נקודות סה״כ</span></div>
      <div><b>${m.streak || 0}</b><span>ימי רצף</span></div>
      <div><b>${fmtMin(m.focusWeekMin)}</b><span>מיקוד השבוע</span></div>
      <div><b>${today.done}/${today.total}</b><span>משימות היום</span></div>
      <div><b>${weekDone}</b><span>משימות השבוע</span></div>
    </div>
    <details class="member-details" data-key="${esc(key)}" ${openCards.has(key) ? "open" : ""}>
      <summary>מה הושלם בשבוע האחרון</summary>
      ${detail || '<p class="subtitle">עדיין לא הושלמו משימות השבוע.</p>'}
    </details>
  </article>`;
}

function emptyView() {
  return `<section class="teams-actions">
    <div class="panel team-box">
      <h3>יצירת קבוצה</h3>
      <p class="subtitle">פתחי קבוצה, הזמיני חברות בקוד או בקישור, וראו יחד את ההתקדמות של כולן.</p>
      <div class="team-form">
        <input class="team-input" id="teamNameInput" maxlength="40" placeholder="שם הקבוצה" />
        <button class="btn btn-dark" id="btnCreateTeam">יצירת קבוצה</button>
      </div>
    </div>
    <div class="panel team-box">
      <h3>הצטרפות עם קוד</h3>
      <p class="subtitle">קיבלת קוד הזמנה מחברה? הדביקי אותו כאן.</p>
      <div class="team-form">
        <input class="team-input team-code-input" id="teamCodeInput" maxlength="12" placeholder="קוד הזמנה" dir="ltr" />
        <button class="btn btn-ghost" id="btnJoinTeam">המשך</button>
      </div>
    </div>
  </section>`;
}

function joinPreviewView() {
  return `<section class="panel team-box team-join">
    <span class="kicker">הזמנה לקבוצה</span>
    <h2>${esc(joinPreview.teamName || "קבוצה")}</h2>
    <p class="subtitle">אם תצטרפי, חברות הקבוצה יראו את הנקודות, הרצף, זמן המיקוד והמשימות שהשלמת (אפשר להסתיר את שמות המשימות בכל רגע). המסמך הפרטי שלך לא נחשף.</p>
    <div class="team-form">
      <button class="btn btn-dark" id="btnConfirmJoin">הצטרפות</button>
      <button class="btn btn-ghost" id="btnCancelJoin">ביטול</button>
    </div>
  </section>`;
}

function teamView() {
  const t = teams[activeTeam];
  const list = [...(members[activeTeam] || [])].sort(
    (a, b) =>
      (b.pointsWeek || 0) - (a.pointsWeek || 0) ||
      (b.points || 0) - (a.points || 0),
  );
  const isOwnerView = t.ownerUid === user.uid;
  const link = `${location.origin}${location.pathname}?join=${t.inviteCode}`;
  const tabs =
    teamIds.length > 1
      ? `<div class="team-tabs">${teamIds
          .map(
            (id) =>
              `<button class="team-tab ${id === activeTeam ? "active" : ""}" data-team="${esc(id)}">${esc(teams[id]?.name || "קבוצה")}</button>`,
          )
          .join("")}</div>`
      : "";
  return `${tabs}
  <section class="panel team-box">
    <div class="team-head">
      <div>
        <h2>${esc(t.name)}</h2>
        <span class="subtitle">${list.length} חברות · הדירוג לפי נקודות ב-7 הימים האחרונים</span>
      </div>
      <div class="team-head-actions">
        <button class="btn btn-ghost btn-sm" id="btnStartShare">${window.__live?.isHosting() ? "את משדרת כעת" : "שיתוף מסך"}</button>
        <button class="btn btn-ghost btn-sm" id="btnLeaveTeam">${isOwnerView ? "מחיקת הקבוצה" : "עזיבת הקבוצה"}</button>
      </div>
    </div>
    <div class="team-invite">
      <span class="subtitle">קוד הזמנה:</span>
      <span class="team-code" dir="ltr">${esc(t.inviteCode)}</span>
      <button class="btn btn-ghost btn-sm" id="btnCopyCode">העתקת קוד</button>
      <button class="btn btn-ghost btn-sm" id="btnCopyLink" data-link="${esc(link)}">העתקת קישור הזמנה</button>
    </div>
    <label class="team-share">
      <input type="checkbox" id="chkShareTasks" ${shareTasks() ? "checked" : ""} />
      <span>להציג לחברות את שמות המשימות שהשלמתי (אם לא, יוצגו רק מספרים)</span>
    </label>
  </section>
  <section class="members-grid">
    ${list.map((m, i) => memberCard(activeTeam, m, i + 1, isOwnerView)).join("") || '<p class="subtitle">טוענות את החברות…</p>'}
  </section>
  <section class="panel team-box team-box-slim">
    <div class="team-form">
      <input class="team-input team-code-input" id="teamCodeInput" maxlength="12" placeholder="הצטרפות לקבוצה נוספת בקוד" dir="ltr" />
      <button class="btn btn-ghost" id="btnJoinTeam">המשך</button>
      <input class="team-input" id="teamNameInput" maxlength="40" placeholder="או שם לקבוצה חדשה" />
      <button class="btn btn-ghost" id="btnCreateTeam">יצירה</button>
    </div>
  </section>`;
}

function renderSignature() {
  return JSON.stringify([
    Boolean(user),
    loading,
    teamIds,
    activeTeam,
    joinPreview,
    shareTasks(),
    window.__live?.liveList?.() || "",
    teamIds.map((id) => [teams[id]?.name, members[id]]),
    [...openCards],
  ]);
}

function render() {
  const root = $("teamsRoot");
  if (!root || !viewIsOpen()) return;
  const sig = renderSignature();
  if (sig === lastRenderSig) return; // בלי ציור מחדש כשלא השתנה כלום
  lastRenderSig = sig;

  const head = `<header class="teams-hero">
    <span class="kicker"><svg class="ic"><use href="#i-users" /></svg> ביחד</span>
    <h2>הקבוצה שלי</h2>
    <p class="subtitle">לומדות יחד: רואות את ההישגים והמשימות של כולן.</p>
  </header>`;

  let body;
  if (!user) {
    body = `<section class="panel team-box"><p class="subtitle">כדי ליצור קבוצה או להצטרף לקבוצה צריך להתחבר עם Google.</p>
      <button class="btn btn-dark" id="btnTeamsLogin">התחברות עם Google</button></section>`;
  } else if (loading) {
    body = '<p class="subtitle">טוענות…</p>';
  } else if (joinPreview) {
    body = joinPreviewView();
  } else if (!teamIds.length) {
    body = emptyView();
  } else {
    body = teamView();
  }
  root.innerHTML = head + body;
}

/* ==================== אירועים (האזנה אחת על הקונטיינר) ==================== */
document.addEventListener("click", (e) => {
  const root = $("teamsRoot");
  if (!root || !root.contains(e.target)) return;
  const el = e.target.closest("button");
  if (!el) return;
  const val = (id) => $(id)?.value || "";
  switch (el.id) {
    case "btnTeamsLogin":
      return $("btnGoogleAuthTop")?.click();
    case "btnCreateTeam":
      return createTeam(val("teamNameInput"));
    case "btnJoinTeam":
      return lookupInvite(val("teamCodeInput"));
    case "btnConfirmJoin":
      return confirmJoin();
    case "btnCancelJoin":
      joinPreview = null;
      return render();
    case "btnStartShare":
      return window.__live?.start(activeTeam);
    case "btnLeaveTeam":
      return leaveTeam(activeTeam);
    case "btnCopyCode":
      return copyText(teams[activeTeam].inviteCode, "הקוד הועתק");
    case "btnCopyLink":
      return copyText(el.dataset.link, "הקישור הועתק");
  }
  if (el.dataset.watch) {
    return window.__live?.watch(activeTeam, el.dataset.watch, el.dataset.name || "חברה");
  }
  if (el.dataset.team) {
    activeTeam = el.dataset.team;
    localStorage.setItem(ACTIVE_KEY, activeTeam);
    return render();
  }
  if (el.dataset.remove) {
    return removeMember(activeTeam, el.dataset.remove, el.dataset.name || "החברה");
  }
});

document.addEventListener(
  "toggle",
  (e) => {
    const d = e.target;
    if (!(d instanceof HTMLElement) || !d.classList.contains("member-details"))
      return;
    const k = d.dataset.key;
    if (d.open) openCards.add(k);
    else openCards.delete(k);
    lastRenderSig = renderSignature(); // שינוי תצוגה בלבד, אין צורך לצייר שוב
  },
  true,
);

document.addEventListener("change", (e) => {
  if (e.target?.id !== "chkShareTasks") return;
  localStorage.setItem(SHARE_KEY, e.target.checked ? "1" : "0");
  lastRenderSig = "";
  publishAll(true);
});

window.addEventListener("sp-view-teams", () => {
  lastRenderSig = "";
  render();
});

window.__teams = { ids: () => [...teamIds] };
window.addEventListener("sp-live-changed", () => {
  lastRenderSig = "";
  render();
});
