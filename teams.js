import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { notify } from "./notify.js";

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
let classIds = []; // כיתות (פורום): נטענות כמו קבוצות אבל לא מוצגות בלשונית "הקבוצה שלי"
let joinPreview = null; // { code, teamId, teamName }
let joinError = ""; // הודעת שגיאה שנשארת מתחת לשדה הקוד (לא נעלמת כמו הודעה קופצת)
let codeDraft = ""; // הקוד שהוקלד, כדי שלא יימחק בציור מחדש
let loading = false;
let lastRenderSig = "";
const openCards = new Set(); // כרטיסים פתוחים, כדי שלא ייסגרו בעדכון
let publishTimer = null;
let lastPublishedSig = "";
let rooms = {}; // teamId -> חדר לימוד משותף (teams/{id}/room/timer)
const extraUnsubs = {}; // teamId -> [מאזינים למסמך הקבוצה ולחדר]
const roomInit = {};
let editingGoal = false;
let editingName = false; // שינוי שם הקבוצה (למנהלת בלבד)
let nameDraft = null;
let spaceDay = null; // היום שמוצג בכרטיסי החברות (null = היום)
let goalDraft = null;
const PRESENCE_STALE = 5 * 60000;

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
  const chosen = window.__profile?.nickname; // השם שהיא בחרה בפרופיל
  if (chosen) return chosen.slice(0, 20);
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

function dayKeys() {
  const out = [];
  const fmt = sp()?.formatDateKey;
  const today = new Date();
  for (let i = 0; i < 7; i++) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    out.push(fmt ? fmt(dt) : dt.toISOString().slice(0, 10));
  }
  return out;
}
function dayName(k) {
  const keys = dayKeys();
  if (k === keys[0]) return "היום";
  if (k === keys[1]) return "אתמול";
  return dayLabel(k);
}
function dayPicker() {
  const cur = spaceDay && dayKeys().includes(spaceDay) ? spaceDay : dayKeys()[0];
  return `<div class="day-picker" role="group" aria-label="בחירת יום">
    <span class="subtitle">איזה יום להציג?</span>
    ${dayKeys()
      .map((k) => `<button type="button" class="day-chip ${k === cur ? "active" : ""}" data-space-day="${esc(k)}" aria-pressed="${k === cur}">${esc(dayName(k))}</button>`)
      .join("")}
  </div>`;
}

function fmtMin(m) {
  m = Number(m) || 0;
  if (m < 60) return `${m} דק׳`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} שע׳ ${r} דק׳` : `${h} שע׳`;
}

/* ==================== כרטיס ההישגים שלי ==================== */
// כרטיס חבר/ה בכיתה: רק שם ותמונה (בלי משימות ובלי נקודות, כדי לשמור על הפרטיות בקבוצה גדולה)
function statsFor(kind) {
  if (kind === "class") return { uid: user.uid, name: firstName(), ...profileFields() };
  return buildStats();
}

// תמונה/אייקון/סטטוס מהפרופיל, ובלעדיהם התמונה של החשבון
function profileFields() {
  const p = window.__profile || {};
  return { photoURL: p.avatar || user?.photoURL || "", icon: p.icon || "", status: p.status || "" };
}

const STUDY_CATEGORIES = new Set(["study", "write", "practice"]);

function buildStats(forMe = false) {
  const s = sp();
  const d = s?.getData?.() || {};
  const share = forMe || shareTasks(); // בכרטיס שלי אני תמיד רואה את המשימות
  const today = new Date();
  const days = [];
  const prog = (t) => (s?.calculateTaskProgress ? s.calculateTaskProgress(t) : 0);
  for (let i = 0; i < 7; i++) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    const k = s?.formatDateKey ? s.formatDateKey(dt) : dt.toISOString().slice(0, 10);
    // בקבוצה רואים רק משימות לימוד: לימוד, סיכום וכתיבה, תרגול ומבחנים.
    // משימות אישיות, מנוחה ובריאות, ושיעורי בית מהפורום (שייכים לכיתה) לא נחשפים לחברות הקבוצה
    const tasks = (d.days?.[k]?.tasks || []).filter((t) => !t.hw && (!t.category || STUDY_CATEGORIES.has(t.category)));
    const done = tasks.filter((t) => prog(t) === 100);
    days.push({
      k,
      total: tasks.length,
      done: done.length,
      // כל המשימות של היום עם סטטוס וצבע (t=כותרת, d=הושלמה, p=אחוז, c=גוון)
      tasks: share
        ? tasks.slice(0, 25).map((t, idx) => ({
            id: String(t.id || "").slice(0, 60),
            t: String(t.title || "").slice(0, 60),
            d: prog(t) === 100,
            p: prog(t),
            c: Number.isInteger(t.tone) ? t.tone % 8 : idx % 8,
          }))
        : [],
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
    ...profileFields(),
    g: window.__gender?.isMale?.() ? "m" : "f",
    points: d.points || 0,
    pointsWeek,
    streak: s?.calcStreak ? s.calcStreak() : 0,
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

// בדיקה כפולה לפני שמסירים קבוצה מהרשימה שלי: שגיאה רגעית (רשת, רענון התחברות
// אחרי עדכון האתר) לא אמורה למחוק קבוצה. מסירים רק אם גם בניסיון חוזר אין גישה.
async function teamReallyGone(id) {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const t = await getDoc(doc(db, "teams", id));
      if (t.exists()) return false;
    } catch (err) {
      if (err?.code !== "permission-denied") return false; // שגיאת רשת וכד': לא מסירים
    }
  }
  return true;
}

let lastClassSig = "";
async function publishClassCards() {
  if (!user || !classIds.length) return;
  const card = statsFor("class");
  const sig = JSON.stringify([card.name, card.photoURL, card.icon, card.status, card.g, classIds]);
  if (sig === lastClassSig) return;
  lastClassSig = sig;
  for (const id of [...classIds]) {
    try {
      await publishOne(id, card);
    } catch (err) {
      if (err?.code === "permission-denied") {
        if (await teamReallyGone(id)) await dropTeam(id, "הוסרת מהכיתה או שהיא נמחקה");
      } else {
        console.warn("Class card publish failed:", err);
      }
    }
  }
}

async function publishAll(force = false) {
  if (!user || !sp()) return;
  await publishClassCards();
  if (!teamIds.length) return;
  const stats = buildStats();
  const sig = JSON.stringify(stats);
  if (!force && sig === lastPublishedSig) return;
  for (const id of [...teamIds]) {
    try {
      await publishOne(id, stats);
    } catch (err) {
      if (err?.code === "permission-denied") {
        if (await teamReallyGone(id)) await dropTeam(id, "הוסרת מהקבוצה או שהיא נמחקה");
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

window.addEventListener("sp-synced", () => schedulePublish(8000));
// שינוי בפרופיל (שם, תמונה, סטטוס) מתפרסם מחדש לכל הקבוצות והכיתות
window.addEventListener("sp-profile-changed", () => {
  lastPublishedSig = "";
  lastClassSig = "";
  schedulePublish(1500);
});
// כל שינוי במשימות (סימון, הוספה, מחיקה) מתפרסם לקבוצה תוך שניות ספורות
window.addEventListener("sp-data-changed", () => schedulePublish(1500));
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
  (extraUnsubs[id] || []).forEach((f) => f());
  delete extraUnsubs[id];
  delete rooms[id];
  delete roomInit[id];
}

function listenMembers(id) {
  if (memberUnsubs[id]) return;
  memberUnsubs[id] = onSnapshot(
    collection(db, "teams", id, "members"),
    (snap) => {
      const before = (members[id] || []).length;
      members[id] = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
      if (members[id].length !== before) window.dispatchEvent(new Event("sp-members-changed"));
      render();
    },
    (err) => {
      console.warn("Members listener failed:", err);
      if (err?.code === "permission-denied") {
        teamReallyGone(id).then((gone) => gone && dropTeam(id));
      }
    },
  );
  // מסמך הקבוצה (בשביל היעד השבועי) והחדר המשותף, בזמן אמת
  extraUnsubs[id] = [
    onSnapshot(
      doc(db, "teams", id),
      (s) => {
        if (!s.exists()) return;
        teams[id] = { id, ...s.data() };
        render();
      },
      () => {},
    ),
    onSnapshot(
      doc(db, "teams", id, "room", "timer"),
      (s) => {
        const d = s.data() || null;
        const prev = rooms[id];
        rooms[id] = d;
        if (
          roomInit[id] &&
          d &&
          d.byUid !== user?.uid &&
          d.endsAt > Date.now() &&
          d.startedAt !== prev?.startedAt
        ) {
          const where = teams[id]?.name || "הקבוצה";
          toast(`${d.byName || "חברה"} פתחה חדר לימוד ל-${d.minutes} דק׳ ב${where}. אפשר להצטרף מהקבוצה`, "i-users");
          notify("room", "חדר לימוד משותף", `${d.byName || "חברה"} התחילה סשן של ${d.minutes} דקות ב${where}. הצטרפי!`, { tag: "room-" + id });
        }
        roomInit[id] = true;
        render();
      },
      () => {},
    ),
  ];
}

/* ==================== "לומדת עכשיו" ==================== */
const isStudying = (m) =>
  Boolean(m.studyingSince) && Date.now() - (Number(m.studyBeat) || 0) < PRESENCE_STALE;

async function publishPresence() {
  if (!user || !teamIds.length) return;
  const t = sp()?.timer;
  const studying = Boolean(t?.running());
  const data = {
    uid: user.uid,
    studyingSince: studying ? t.since() || Date.now() : null,
    studyBeat: Date.now(),
  };
  teamIds.forEach((id) =>
    setDoc(doc(db, "teams", id, "members", user.uid), data, { merge: true }).catch(() => {}),
  );
}
window.addEventListener("sp-timer-changed", publishPresence);
setInterval(() => {
  if (sp()?.timer?.running()) publishPresence();
}, 120000);
// מצב "לומדת עכשיו" תלוי בזמן, אז מרעננות את התצוגה מדי דקה
setInterval(() => {
  if (!viewIsOpen()) return;
  lastRenderSig = "";
  render();
}, 60000);

/* ==================== חדר לימוד משותף ==================== */
const roomActive = (id) => Boolean(rooms[id]) && rooms[id].endsAt > Date.now();

async function startRoom(min) {
  min = Math.min(180, Math.max(5, Math.round(Number(min)) || 25));
  if (sp()?.timer?.running() && !confirm("הטיימר שלך כבר רץ. להתחיל מחדש עם הסשן המשותף?")) return;
  const now = Date.now();
  try {
    await setDoc(doc(db, "teams", activeTeam, "room", "timer"), {
      startedAt: now,
      endsAt: now + min * 60000,
      minutes: min,
      byUid: user.uid,
      byName: firstName(),
    });
    sp()?.timer?.startCountdown(min * 60);
    toast("הסשן המשותף התחיל. החברות קיבלו הודעה", "i-users");
  } catch (err) {
    console.warn("Room start failed:", err);
    toast("לא הצלחנו לפתוח חדר. ודאי שכללי Firestore עודכנו", "i-lock");
  }
}
function joinRoom() {
  const r = rooms[activeTeam];
  if (!r || r.endsAt <= Date.now()) return toast("הסשן כבר הסתיים", "i-lock");
  sp()?.timer?.startCountdown((r.endsAt - Date.now()) / 1000);
  toast("הצטרפת לסשן המשותף. בהצלחה!", "i-check");
}
async function endRoom() {
  const r = rooms[activeTeam];
  if (!r || !confirm("לסיים את הסשן המשותף לכולן?")) return;
  try {
    await setDoc(doc(db, "teams", activeTeam, "room", "timer"), {
      startedAt: r.startedAt,
      minutes: r.minutes,
      endsAt: Date.now(),
      byUid: user.uid,
      byName: firstName(),
    });
  } catch (err) {
    console.warn("Room end failed:", err);
  }
}
// ספירה לאחור חיה בלי לצייר מחדש את כל העמוד
setInterval(() => {
  document.querySelectorAll("[data-ends]").forEach((el) => {
    const left = Math.max(0, Number(el.dataset.ends) - Date.now());
    const s = Math.round(left / 1000);
    el.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    if (!left) {
      lastRenderSig = "";
      render();
    }
  });
}, 1000);

function roomView() {
  const t = teams[activeTeam];
  const r = rooms[activeTeam];
  const list = members[activeTeam] || [];
  const studying = list.filter(isStudying);
  const active = roomActive(activeTeam);
  const mineRunning = sp()?.timer?.running();
  const canEnd = active && (r.byUid === user.uid || t.ownerUid === user.uid);
  const chips = studying.length
    ? studying
        .map((m) => {
          const min = Math.max(1, Math.round((Date.now() - m.studyingSince) / 60000));
          return `<span class="study-chip"><span class="live-dot"></span>${esc(m.name || "חברה")}${m.uid === user.uid ? " (את)" : ""} · ${min} דק׳</span>`;
        })
        .join("")
    : '<span class="subtitle">כרגע אף אחת לא לומדת עם טיימר.</span>';
  const body = active
    ? `<div class="room-live">
        <div class="room-count" data-ends="${r.endsAt}" aria-label="זמן שנשאר">--:--</div>
        <div><b>${esc(r.byName || "חברה")}</b> פתחה סשן של ${r.minutes} דק׳</div>
        <div class="team-form">
          ${mineRunning ? '<span class="pill-soft">הטיימר שלך רץ</span>' : '<button class="btn btn-dark" id="btnRoomJoin">הצטרפות לסשן</button>'}
          ${canEnd ? '<button class="btn btn-ghost btn-sm" id="btnRoomEnd">סיום לכולן</button>' : ""}
        </div>
      </div>`
    : `<p class="subtitle">פותחות סשן אחד לכולן: הטיימר מתחיל אצלך, והחברות מקבלות הודעה ומצטרפות לאותו זמן סיום.</p>
      <div class="team-form">${[25, 45, 50]
        .map((m) => `<button class="btn btn-ghost" data-room-start="${m}">${m} דק׳</button>`)
        .join("")}</div>`;
  return `<section class="panel team-box room-box">
    <div class="team-head"><h3>חדר לימוד משותף</h3><span class="subtitle">לומדות עכשיו: ${studying.length}</span></div>
    <div class="study-chips">${chips}</div>
    ${body}
  </section>`;
}

/* ==================== יעד שבועי לקבוצה ==================== */
const GOAL_KINDS = {
  tasks: ["משימות שהושלמו", "משימות"],
  focus: ["שעות מיקוד", "שעות"],
  points: ["נקודות", "נקודות"],
};
function memberGoalValue(kind, m) {
  if (kind === "tasks") return (Array.isArray(m.days) ? m.days : []).reduce((a, d) => a + (d.done || 0), 0);
  if (kind === "focus") return (Number(m.focusWeekMin) || 0) / 60;
  return Number(m.pointsWeek) || 0;
}
const fmtGoal = (kind, v) => (kind === "focus" ? (Math.round(v * 10) / 10).toLocaleString("he-IL") : Math.round(v).toLocaleString("he-IL"));

function goalView() {
  const t = teams[activeTeam];
  const g = t.weeklyGoal;
  const owner = t.ownerUid === user.uid;
  const list = members[activeTeam] || [];
  if (owner && (editingGoal || !g)) {
    const d = goalDraft || { kind: g?.kind || "tasks", target: g?.target || 30 };
    return `<section class="panel team-box goal-box">
      <h3>יעד שבועי לקבוצה</h3>
      <p class="subtitle">יעד משותף ל-7 הימים האחרונים. כל אחת תורמת, וכולן רואות את ההתקדמות.</p>
      <div class="team-form">
        <select class="team-input" id="goalKind" aria-label="סוג היעד">
          ${Object.entries(GOAL_KINDS).map(([k, [l]]) => `<option value="${k}" ${d.kind === k ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <input class="team-input" id="goalTarget" type="number" min="1" max="100000" value="${esc(d.target)}" aria-label="היעד" />
        <button class="btn btn-dark" id="btnGoalSave">שמירה</button>
        ${g ? '<button class="btn btn-ghost" id="btnGoalCancel">ביטול</button><button class="btn btn-ghost btn-danger-text" id="btnGoalClear">הסרת היעד</button>' : ""}
      </div>
    </section>`;
  }
  if (!g) {
    return `<section class="panel team-box goal-box"><h3>יעד שבועי לקבוצה</h3>
      <p class="subtitle">מנהלת הקבוצה עוד לא קבעה יעד שבועי.</p></section>`;
  }
  const cur = list.reduce((a, m) => a + memberGoalValue(g.kind, m), 0);
  const pct = Math.min(100, Math.round((cur / g.target) * 100));
  const contrib = [...list]
    .map((m) => [m, memberGoalValue(g.kind, m)])
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([m, v]) => `<span class="goal-chip">${esc(m.name || "חברה")}: ${fmtGoal(g.kind, v)}</span>`)
    .join("");
  return `<section class="panel team-box goal-box">
    <div class="team-head">
      <h3>יעד שבועי: ${fmtGoal(g.kind, g.target)} ${GOAL_KINDS[g.kind]?.[1] || ""}</h3>
      ${owner ? '<button class="btn btn-ghost btn-sm" id="btnGoalEdit">עריכת היעד</button>' : ""}
    </div>
    <div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="התקדמות ליעד">
      <span style="width:${pct}%"></span>
    </div>
    <div class="goal-line"><b>${fmtGoal(g.kind, cur)} מתוך ${fmtGoal(g.kind, g.target)}</b>
      <span>${pct >= 100 ? "🎉 הגעתן ליעד! כל הכבוד לכולן" : `${pct}% · ב-7 הימים האחרונים`}</span></div>
    ${contrib ? `<div class="goal-chips">${contrib}</div>` : ""}
  </section>`;
}

async function saveTeamName() {
  const t = teams[activeTeam];
  const name = String($("teamRenameInput")?.value ?? nameDraft ?? "").trim().slice(0, 40);
  if (!t || t.ownerUid !== user?.uid) return;
  if (!name) return toast("צריך להקליד שם לקבוצה", "i-lock");
  if (name === t.name) return cancelRename();
  try {
    await setDoc(doc(db, "teams", activeTeam), { name }, { merge: true });
    teams[activeTeam] = { ...t, name };
    editingName = false;
    nameDraft = null;
    lastRenderSig = "";
    render();
    emitTeams();
    toast("שם הקבוצה עודכן", "i-check");
  } catch (err) {
    console.warn("Rename failed:", err);
    toast(`לא הצלחנו לשנות את השם${err?.code ? ` (${err.code})` : ""}`, "i-lock");
  }
}

function startRename() {
  editingName = true;
  nameDraft = teams[activeTeam]?.name || "";
  lastRenderSig = "";
  render();
  setTimeout(() => {
    const el = $("teamRenameInput");
    el?.focus();
    el?.select();
  }, 0);
}

function cancelRename() {
  editingName = false;
  nameDraft = null;
  lastRenderSig = "";
  render();
}

async function saveGoal(clear = false) {
  try {
    const weeklyGoal = clear
      ? null
      : {
          kind: GOAL_KINDS[$("goalKind")?.value] ? $("goalKind").value : "tasks",
          target: Math.min(100000, Math.max(1, Math.round(Number($("goalTarget")?.value)) || 1)),
        };
    await setDoc(doc(db, "teams", activeTeam), { weeklyGoal }, { merge: true });
    teams[activeTeam] = { ...teams[activeTeam], weeklyGoal };
    editingGoal = false;
    goalDraft = null;
    lastRenderSig = "";
    render();
    toast(clear ? "היעד הוסר" : "היעד נשמר", "i-check");
  } catch (err) {
    console.warn("Goal save failed:", err);
    toast("השמירה לא הצליחה", "i-lock");
  }
}

async function dropTeam(id, message) {
  stopMemberListener(id);
  teamIds = teamIds.filter((x) => x !== id);
  classIds = classIds.filter((x) => x !== id);
  delete teams[id];
  delete members[id];
  if (activeTeam === id) activeTeam = teamIds[0] || null;
  if (user) await persistTeamIds(arrayRemove(id));
  if (message) toast(message, "i-lock");
  emitTeams();
  render();
}

// שחזור: קבוצות שאני המנהלת שלהן וקיימות בענן, גם אם נשמטו מהרשימה שלי בעבר
async function recoverOwnedTeams() {
  try {
    const snap = await getDocs(query(collection(db, "teams"), where("ownerUid", "==", user.uid)));
    for (const d of snap.docs) {
      if (teamIds.includes(d.id) || classIds.includes(d.id)) continue;
      teams[d.id] = { id: d.id, ...d.data() };
      (d.data().kind === "class" ? classIds : teamIds).push(d.id);
      await persistTeamIds(arrayUnion(d.id));
      listenMembers(d.id);
    }
  } catch (err) {
    console.warn("Team recovery skipped:", err?.code || err);
  }
}

async function loadTeams() {
  if (!user) return;
  loading = true;
  render();
  try {
    const uSnap = await getDoc(doc(db, "users", user.uid));
    const ids = Array.isArray(uSnap.data()?.teamIds) ? uSnap.data().teamIds : [];
    teamIds = [];
    classIds = [];
    for (const id of ids) {
      try {
        const t = await getDoc(doc(db, "teams", id));
        if (!t.exists()) throw new Error("gone");
        teams[id] = { id, ...t.data() };
        (t.data().kind === "class" ? classIds : teamIds).push(id);
        listenMembers(id);
      } catch (err) {
        // מוחקים מהרשימה רק כשבטוח שהקבוצה נמחקה או שהוסרתי ממנה.
        // שגיאה אחרת (רשת, התחברות שעוד לא התייצבה) לא מוחקת כלום.
        if (err?.code === "permission-denied" || err?.message === "gone") {
          if (await teamReallyGone(id)) await persistTeamIds(arrayRemove(id));
        } else {
          console.warn("Team load failed, keeping it in the list:", id, err);
        }
      }
    }
    await recoverOwnedTeams();
    if (!teamIds.includes(activeTeam)) activeTeam = teamIds[0] || null;
  } catch (err) {
    console.warn("Load teams failed:", err);
  }
  loading = false;
  render();
  emitTeams();
  schedulePublish(3000);
  // בעת פתיחה מחדש, טיימר מקומי אינו ממשיך אוטומטית. מסנכרנים את נוכחות
  // הלמידה כדי לסיים מצב "לא להפריע" שנשאר פעיל מהמכשיר הקודם.
  publishPresence();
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
async function createTeam(name, kind = "team") {
  name = name.trim().slice(0, 40);
  if (!name) return toast(kind === "class" ? "כתבי שם לכיתה" : "כתבי שם לקבוצה", "i-lock");
  const isClassKind = kind === "class";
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
        ...(isClassKind ? { kind: "class" } : {}),
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, "teamInvites", code), {
        teamId: teamRef.id,
        teamName: name,
        ownerUid: user.uid,
        ...(isClassKind ? { kind: "class" } : {}),
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, "teams", teamRef.id, "members", user.uid), {
        ...statsFor(kind),
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      if (isClassKind) {
        teams[teamRef.id] = { id: teamRef.id, name, ownerUid: user.uid, inviteCode: code, kind: "class" };
        classIds.push(teamRef.id);
        await persistTeamIds(arrayUnion(teamRef.id));
        listenMembers(teamRef.id);
        toast("הכיתה נוצרה", "i-users");
        emitTeams();
        render();
        return teamRef.id;
      }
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
  toast(isClassKind ? "לא הצלחנו ליצור את הכיתה, נסי שוב" : "לא הצלחנו ליצור את הקבוצה, נסי שוב", "i-lock");
  return null;
}

function extractInviteCode(raw) {
  const str = String(raw || "").trim();
  const m = str.match(/[?&]join=([A-Za-z0-9]+)/i);
  const candidate = m ? m[1] : str;
  return candidate.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

let joiningInFlight = false;

function joinFail(text) {
  joinError = text;
  toast(text, "i-lock");
  lastRenderSig = "";
  render();
}

function joinErrorText(err, fallback) {
  const c = err?.code || "";
  if (c === "permission-denied")
    return "אין הרשאה (permission-denied). בדרך כלל זה אומר שחוקי האבטחה של האתר עוד לא פורסמו, או שההזמנה נמחקה. אפשר לבקש מיוצרת הקבוצה קוד חדש.";
  if (c === "unavailable" || c === "failed-precondition" || /network|offline/i.test(err?.message || ""))
    return "אין חיבור יציב לשרת. בדקי את האינטרנט (או שהחיבור חסום בסינון) ונסי שוב.";
  return `${fallback}${c ? ` (${c})` : ""}`;
}

async function lookupInvite(rawCode) {
  joinError = "";
  if (!user) return joinFail("צריך להתחבר קודם כדי להצטרף לקבוצה");
  const code = extractInviteCode(rawCode);
  codeDraft = code;
  if (code.length < 4) return joinFail("הקוד קצר מדי. הדביקי את כל הקוד או את הקישור שקיבלת.");
  try {
    const snap = await getDoc(doc(db, "teamInvites", code));
    if (!snap.exists())
      return joinFail("לא מצאנו קבוצה עם הקוד הזה. בדקי שהעתקת את כל הקוד (6 תווים) ושהוא לא נמחק.");
    const { teamId, teamName, kind } = snap.data();
    if (kind === "class") {
      // קוד של כיתה: ההצטרפות מתבצעת בלשונית "פורום"
      toast("זה קוד של כיתה. עוברת ללשונית הפורום", "i-users");
      sp()?.switchView?.("forum");
      window.dispatchEvent(new CustomEvent("sp-forum-join", { detail: code }));
      return;
    }
    if (teamIds.includes(teamId)) {
      activeTeam = teamId;
      localStorage.setItem(ACTIVE_KEY, activeTeam);
      toast("את כבר בקבוצה הזו", "i-check");
      lastRenderSig = "";
      return render();
    }
    joinPreview = { code, teamId, teamName };
    lastRenderSig = "";
    render();
  } catch (err) {
    console.warn("Invite lookup failed:", err);
    joinFail(joinErrorText(err, "לא הצלחנו לבדוק את הקוד, נסי שוב"));
  }
}

async function confirmJoin() {
  if (!joinPreview || !user || joiningInFlight) return;
  joiningInFlight = true;
  const btn = $("btnConfirmJoin");
  if (btn) btn.disabled = true;
  const { code, teamId, teamName } = joinPreview;
  try {
    await publishOne(teamId, buildStats(), {
      inviteCode: code,
      joinedAt: serverTimestamp(),
    });
    await setDoc(
      doc(db, "users", user.uid),
      { teamIds: arrayUnion(teamId) },
      { merge: true },
    );
    const tSnap = await getDoc(doc(db, "teams", teamId)).catch(() => null);
    teams[teamId] = tSnap?.exists()
      ? { id: teamId, ...tSnap.data() }
      : { id: teamId, name: teamName || "קבוצה", inviteCode: code };
    if (!teamIds.includes(teamId)) teamIds.push(teamId);
    activeTeam = teamId;
    localStorage.setItem(ACTIVE_KEY, activeTeam);
    listenMembers(teamId);
    joinPreview = null;
    joinError = "";
    codeDraft = "";
    toast("הצטרפת לקבוצה", "i-users");
    emitTeams();
    render();
  } catch (err) {
    console.warn("Join failed:", err);
    joinPreview = null;
    joinFail(joinErrorText(err, "ההצטרפות לא הצליחה, בדקי את הקוד ונסי שוב"));
  } finally {
    joiningInFlight = false;
    if ($("btnConfirmJoin")) $("btnConfirmJoin").disabled = false;
  }
}

// הצטרפות לכיתה מהפורום (הקוד עצמו הוא ההסכמה, בלי מסך אישור נוסף)
async function joinClassByCode(rawCode) {
  if (!user) return { error: "צריך להתחבר קודם כדי להצטרף לכיתה." };
  const code = extractInviteCode(rawCode);
  if (code.length < 4) return { error: "הקוד קצר מדי. הדביקי את כל הקוד או את הקישור שקיבלת." };
  try {
    const snap = await getDoc(doc(db, "teamInvites", code));
    if (!snap.exists()) return { error: "לא מצאנו כיתה עם הקוד הזה. בדקי שהעתקת את כל הקוד ושהוא לא נמחק." };
    const { teamId, teamName, kind } = snap.data();
    if (kind !== "class")
      return { error: "הקוד הזה שייך לקבוצת לימוד רגילה. כדי להצטרף אליה, השתמשי בלשונית \"הקבוצה שלי\"." };
    if (classIds.includes(teamId)) return { ok: true, teamId, name: teamName, already: true };
    await publishOne(teamId, statsFor("class"), { inviteCode: code, joinedAt: serverTimestamp() });
    await setDoc(doc(db, "users", user.uid), { teamIds: arrayUnion(teamId) }, { merge: true });
    const tSnap = await getDoc(doc(db, "teams", teamId)).catch(() => null);
    teams[teamId] = tSnap?.exists()
      ? { id: teamId, ...tSnap.data() }
      : { id: teamId, name: teamName || "כיתה", inviteCode: code, kind: "class" };
    if (!classIds.includes(teamId)) classIds.push(teamId);
    listenMembers(teamId);
    emitTeams();
    render();
    return { ok: true, teamId, name: teams[teamId].name };
  } catch (err) {
    console.warn("Class join failed:", err);
    return { error: joinErrorText(err, "ההצטרפות לא הצליחה, בדקי את הקוד ונסי שוב") };
  }
}

async function leaveTeam(id) {
  const t = teams[id];
  const isOwner = t?.ownerUid === user.uid;
  const noun = t?.kind === "class" ? "הכיתה" : "הקבוצה";
  const msg = isOwner
    ? `למחוק את ${noun} "${t.name}" לכולן? אי אפשר לבטל.`
    : `לעזוב את ${noun} "${t?.name}"?`;
  if (!confirm(msg)) return;
  try {
    if (isOwner) {
      // קודם מוחקים את הצ'אט (במנות), אחר כך את החברות ואת הקבוצה
      const chat = await getDocs(collection(db, "teams", id, "chat"));
      for (let i = 0; i < chat.docs.length; i += 400) {
        const b = writeBatch(db);
        chat.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
      const hwDocs = await getDocs(collection(db, "teams", id, "homework")).catch(() => ({ docs: [] }));
      for (let i = 0; i < hwDocs.docs.length; i += 400) {
        const b = writeBatch(db);
        hwDocs.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
      const all = await getDocs(collection(db, "teams", id, "members"));
      const batch = writeBatch(db);
      all.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, "teams", id, "forum", "schedule"));
      if (t.inviteCode) batch.delete(doc(db, "teamInvites", t.inviteCode));
      batch.delete(doc(db, "teams", id, "room", "timer"));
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
  if (sp()?.switchView) sp().switchView("teams");
  else $("btnViewTeams")?.click();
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
  if (m.icon) return `<span class="member-avatar member-avatar-letter member-avatar-icon" aria-hidden="true">${esc(m.icon)}</span>`;
  return `<span class="member-avatar member-avatar-letter">${esc((m.name || "?").slice(0, 1))}</span>`;
}

function memberCard(teamId, m, rank, isOwnerView) {
  const me = m.uid === user.uid;
  // בכרטיס שלי משתמשים בנתונים החיים, כדי שסימון יתעדכן מיד
  const days = me ? buildStats(true).days : Array.isArray(m.days) ? m.days : [];
  const today = days[0] || { done: 0, total: 0 };
  const weekDone = days.reduce((a, x) => a + (x.done || 0), 0);
  const key = `${teamId}:${m.uid}`;
  const dayKey = spaceDay && dayKeys().includes(spaceDay) ? spaceDay : dayKeys()[0];
  const sel = days.find((x) => x.k === dayKey);
  let tasksHtml;
  if (m.shareTasks === false && !me) {
    tasksHtml = `<p class="subtitle">${sel ? `${sel.done}/${sel.total} משימות הושלמו. ` : ""}החברה בחרה לא להציג שמות משימות.</p>`;
  } else if (!sel) {
    tasksHtml = '<p class="subtitle">אין נתונים ליום הזה.</p>';
  } else {
    // חברה שעוד לא עדכנה את האתר: מציגים לפחות את מה שהושלם
    const rawList = Array.isArray(sel.tasks) ? sel.tasks : (sel.titles || []).map((t, i) => ({ t, d: true, p: 100, c: i % 8 }));
    const list = [...rawList].sort((a, b) => Number(Boolean(a.d)) - Number(Boolean(b.d))); // שהושלמו למטה
    tasksHtml = list.length
      ? `<ul class="mt-list">${list
          .map(
            (x) => `<li class="mt tone-${Number(x.c) || 0} ${x.d ? "is-done" : x.p > 0 ? "is-part" : ""}">
              ${me && x.id ? `<button type="button" class="mt-dot mt-toggle" data-mt-id="${esc(x.id)}" data-mt-day="${esc(dayKey)}" role="checkbox" aria-checked="${x.d}" aria-label="סימון המשימה כהושלמה"></button>` : `<span class="mt-dot" role="img" aria-label="${x.d ? "הושלמה" : x.p > 0 ? "בתהליך" : "עדיין לא"}"></span>`}
              <span class="mt-title">${esc(x.t)}</span>
              ${!x.d && x.p > 0 ? `<span class="mt-pct">${x.p}%</span>` : ""}
            </li>`,
          )
          .join("")}</ul>`
      : '<p class="subtitle">אין משימות ליום הזה.</p>';
  }
  const live = !me && window.__live?.isLive(teamId, m.uid);
  const watchBtn = live
    ? `<button class="btn btn-dark btn-sm" data-watch="${esc(m.uid)}" data-name="${esc(m.name || "")}">צפייה בשידור</button>`
    : "";
  const removeBtn =
    isOwnerView && !me
      ? `<button class="btn btn-ghost btn-sm" data-remove="${esc(m.uid)}" data-name="${esc(m.name || "")}">הסרה</button>`
      : "";
  const studyingBadge = isStudying(m) ? ` <span class="study-badge">● ${m.g === "m" ? "לומד" : "לומדת"} עכשיו</span>` : "";
  return `<article class="panel member-card ${me ? "is-me" : ""}">
    <div class="member-top">
      <span class="member-rank">${rank}</span>
      ${avatar(m)}
      <div class="member-name"><strong>${esc(m.name || "חברה")}</strong>${me ? ' <span class="subtitle">(את)</span>' : ""}${m.status ? `<small class="member-status">${esc(m.status)}</small>` : ""}${live ? ' <span class="live-badge">● שידור חי</span>' : ""}${studyingBadge}</div>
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
    <div class="member-tasks">
      <div class="member-tasks-head"><b>המשימות שלה ב${esc(dayName(dayKey))}</b>${sel ? `<span class="subtitle">${sel.done}/${sel.total} הושלמו</span>` : ""}</div>
      ${tasksHtml}
    </div>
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
        <input class="team-input team-code-input" id="teamCodeInput" maxlength="200" placeholder="קוד הזמנה" dir="ltr" value="${esc(codeDraft)}" />
        <button class="btn btn-ghost" id="btnJoinTeam">המשך</button>
      </div>
      ${joinError ? `<p class="ai-error" role="alert">${esc(joinError)}</p>` : ""}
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
        ${
          isOwnerView && editingName
            ? `<div class="team-rename"><input class="team-input" id="teamRenameInput" maxlength="40" value="${esc(nameDraft ?? t.name)}" aria-label="שם הקבוצה" />
                <button class="btn btn-dark btn-sm" id="btnRenameSave">שמירה</button>
                <button class="btn btn-ghost btn-sm" id="btnRenameCancel">ביטול</button></div>`
            : `<h2>${esc(t.name)}${isOwnerView ? ` <button class="btn btn-ghost btn-sm" id="btnRename" title="שינוי שם הקבוצה" aria-label="שינוי שם הקבוצה">שינוי שם</button>` : ""}</h2>`
        }
        <span class="subtitle">${list.length} חברות · הדירוג לפי נקודות ב-7 הימים האחרונים</span>
      </div>
      <div class="team-head-actions">
        <button class="btn btn-ghost btn-sm" id="btnStartShare"><svg class="ic"><use href="#i-screen" /></svg> ${window.__live?.isHosting() ? "את משדרת כעת" : "שיתוף מסך לקבוצה"}</button>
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
      <span>להציג לחברות את שמות המשימות שלי ואת הסטטוס שלהן (אם לא, יוצגו רק מספרים)</span>
    </label>
  </section>
  ${roomView()}
  ${goalView()}
  ${dayPicker()}
  <section class="members-grid">
    ${list.map((m, i) => memberCard(activeTeam, m, i + 1, isOwnerView)).join("") || '<p class="subtitle">טוענות את החברות…</p>'}
  </section>
  <section class="panel team-box team-box-slim">
    <div class="team-form">
      <input class="team-input team-code-input" id="teamCodeInput" maxlength="200" placeholder="הצטרפות לקבוצה נוספת בקוד" dir="ltr" value="${esc(codeDraft)}" />
      <button class="btn btn-ghost" id="btnJoinTeam">המשך</button>
      <input class="team-input" id="teamNameInput" maxlength="40" placeholder="או שם לקבוצה חדשה" />
      <button class="btn btn-ghost" id="btnCreateTeam">יצירה</button>
    </div>
    ${joinError ? `<p class="ai-error" role="alert">${esc(joinError)}</p>` : ""}
  </section>`;
}

function renderSignature() {
  return JSON.stringify([
    Boolean(user),
    loading,
    teamIds,
    activeTeam,
    joinPreview,
    joinError,
    shareTasks(),
    window.__live?.liveList?.() || "",
    teamIds.map((id) => [teams[id]?.name, teams[id]?.weeklyGoal, members[id], rooms[id]]),
    [...openCards],
    editingGoal,
    editingName,
    spaceDay,
    Boolean(sp()?.timer?.running()),
  ]);
}

/* חלון קטן לשם של קבוצה או כיתה חדשה (מחוץ למסך, כדי שציור מחדש לא ימחק את ההקלדה) */
window.spAskName = (title, placeholder) =>
  new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "create-dialog";
    dlg.innerHTML = `<form method="dialog">
        <h3>${title}</h3>
        <input class="team-input" maxlength="40" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off" required />
        <div class="create-actions">
          <button type="submit" class="btn btn-dark" value="ok">יצירה</button>
          <button type="submit" class="btn btn-ghost" value="" formnovalidate>ביטול</button>
        </div>
      </form>`;
    dlg.addEventListener("close", () => {
      const name = dlg.querySelector("input").value.trim();
      dlg.remove();
      resolve(dlg.returnValue === "ok" && name ? name : null);
    });
    document.body.append(dlg);
    dlg.showModal();
  });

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
    ${user ? '<button type="button" class="btn btn-dark create-top" id="btnNewTeamTop">+ קבוצה חדשה</button>' : ""}
  </header>`;

  let body;
  if (!user) {
    body = `<section class="panel team-box"><p class="subtitle">כדי ליצור קבוצה או להצטרף לקבוצה צריך להתחבר (Google או אימייל).</p>
      <button class="btn btn-dark" id="btnTeamsLogin">התחברות</button></section>`;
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
  if (el.dataset.mtId) {
    // סימון משימה שלי מכרטיס הקבוצה: מתעדכן ישירות ברשימת המשימות שלי
    sp()?.setTaskDone?.(el.dataset.mtDay, el.dataset.mtId, el.getAttribute("aria-checked") !== "true");
    lastRenderSig = "";
    return render();
  }
  if (el.dataset.spaceDay) {
    spaceDay = el.dataset.spaceDay;
    lastRenderSig = "";
    return render();
  }
  const val = (id) => $(id)?.value || "";
  switch (el.id) {
    case "btnTeamsLogin":
      return $("btnGoogleAuthTop")?.click();
    case "btnNewTeamTop":
      return window.spAskName("קבוצה חדשה", "שם הקבוצה").then((n) => n && createTeam(n));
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
    case "btnRoomJoin":
      return joinRoom();
    case "btnRoomEnd":
      return endRoom();
    case "btnRename":
      return startRename();
    case "btnRenameSave":
      return saveTeamName();
    case "btnRenameCancel":
      return cancelRename();
    case "btnGoalEdit":
      editingGoal = true;
      lastRenderSig = "";
      return render();
    case "btnGoalCancel":
      editingGoal = false;
      goalDraft = null;
      lastRenderSig = "";
      return render();
    case "btnGoalSave":
      return saveGoal(false);
    case "btnGoalClear":
      return confirm("להסיר את היעד השבועי?") && saveGoal(true);
  }
  if (el.dataset.roomStart) return startRoom(el.dataset.roomStart);
  if (el.dataset.watch) {
    return window.__live?.watch(activeTeam, el.dataset.watch, el.dataset.name || "חברה");
  }
  if (el.dataset.team) {
    activeTeam = el.dataset.team;
    localStorage.setItem(ACTIVE_KEY, activeTeam);
    emitTeams();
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

// טיוטת היעד נשמרת, כדי שעדכון של חברה לא ימחק את מה שהוקלד
document.addEventListener("keydown", (e) => {
  if (e.target?.id === "teamRenameInput") {
    if (e.key === "Enter") { e.preventDefault(); saveTeamName(); }
    else if (e.key === "Escape") { e.preventDefault(); cancelRename(); }
    return;
  }
  if (e.key !== "Enter") return;
  if (e.target?.id === "teamCodeInput") {
    e.preventDefault();
    lookupInvite(e.target.value);
  } else if (e.target?.id === "teamNameInput") {
    e.preventDefault();
    createTeam(e.target.value);
  }
});

document.addEventListener("input", (e) => {
  if (e.target?.id === "teamCodeInput") codeDraft = e.target.value;
  if (e.target?.id === "teamRenameInput") nameDraft = e.target.value;
  if (e.target?.id === "goalTarget" || e.target?.id === "goalKind") {
    goalDraft = { kind: $("goalKind")?.value, target: $("goalTarget")?.value };
  }
});
document.addEventListener("change", (e) => {
  if (e.target?.id === "goalKind") goalDraft = { kind: e.target.value, target: $("goalTarget")?.value };
});
window.addEventListener("sp-timer-changed", () => {
  lastRenderSig = "";
  render();
});

window.addEventListener("sp-view-teams", () => {
  lastRenderSig = "";
  render();
});

window.__teams = {
  ids: () => [...teamIds],
  active: () => (teamIds.includes(activeTeam) ? activeTeam : null),
  name: (id) => teams[id]?.name || "",
  isOwner: (id) => Boolean(user) && teams[id]?.ownerUid === user.uid,
  myName: () => (user ? firstName() : ""),
  memberCount: (id) => (members[id] || []).length,
  classIds: () => [...classIds],
  members: (id) => (members[id] || []).map((m) => ({ uid: m.uid, name: m.name || "", photoURL: m.photoURL || "", icon: m.icon || "", status: m.status || "" })),
  code: (id) => teams[id]?.inviteCode || "",
  uid: () => user?.uid || null,
  createClass: (name) => createTeam(name, "class"),
  joinClass: joinClassByCode,
  leave: leaveTeam,
  select: (id) => {
    if (!teamIds.includes(id)) return;
    activeTeam = id;
    localStorage.setItem(ACTIVE_KEY, id);
    lastRenderSig = "";
    emitTeams();
    render();
  },
};
window.addEventListener("sp-share-changed", () => {
  lastRenderSig = "";
  render();
  publishAll(true);
});
window.addEventListener("sp-live-changed", () => {
  lastRenderSig = "";
  render();
});
