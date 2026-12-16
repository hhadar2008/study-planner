import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import { formatHebrew } from "./hebdate.js";

/* ==================== פורום כיתה (פלטפורמה לקבוצה גדולה) ====================
   כיתה היא קבוצה מסוג "class" (teams.js). מצטרפים אליה עם קוד הזמנה, בלי הגבלה על מספר החברות.
   teams/{id}/forum/schedule   - המערכת השבועית { days: { "0": ["חשבון", ...], ... "5": [...] } } (עורכת: מנהלת הכיתה)
   teams/{id}/homework/{hwId}  - שיעור בית { subject, text, date, uid, name, createdAt, doneBy: [uid] }
   כל חברה מוסיפה שיעורי בית ומסמנת "סיימתי". ליד כל חברה מוצג כמה ש"ב השלימה השבוע, ועל כל השלמה מקבלים נקודות. */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const sp = () => window.__sp;
const T = () => window.__teams;
const toast = (t, ic = "i-check") => sp()?.showToast?.(t, ic);
const icon = (n) => `<svg class="ic"><use href="#${n}"/></svg>`;

const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const SCHOOL_DAYS = [0, 1, 2, 3, 4, 5];
const MAX_SUBJECTS = 12;
const TEAM_KEY = "sp_forum_team";
const HW_POINTS = 5; // נקודות על כל שיעורי בית שהושלמו
const DAY_BONUS = 15; // בונוס על סיום כל שיעורי הבית של יום (לפחות שניים)

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const normSubject = (s) => String(s || "").trim().replace(/\s+/g, " ");
const weekRange = (k) => {
  const d = parseKey(k);
  d.setDate(d.getDate() - d.getDay());
  const start = keyOf(d);
  d.setDate(d.getDate() + 6);
  return [start, keyOf(d)];
};

let user = auth.currentUser;
let teamId = null;
const schedule = {};
const scheduleLoaded = {};
const schedUnsub = {};
let hw = []; // כל שיעורי הבית של השבוע המוצג
let hwUnsub = null;
let hwKey = "";
let dayKey = null;
let editing = false;
let busy = false;
let msg = ""; // הודעת שגיאה בטפסי יצירה והצטרפות
const vals = {}; // טקסט שהוקלד בשדות (לפי data-key), נשמר בין ציורים
let lastSig = "";

/* ==================== עזרים ==================== */
const viewIsOpen = () => {
  const v = $("forumView");
  return Boolean(v) && !v.classList.contains("hidden");
};
function defaultDay() {
  const d = new Date();
  if (d.getDay() === 6) d.setDate(d.getDate() + 1);
  return keyOf(d);
}
function shiftDay(n) {
  const d = parseKey(dayKey);
  do {
    d.setDate(d.getDate() + n);
  } while (d.getDay() === 6);
  dayKey = keyOf(d);
  watchHomework();
  render(true);
}
function dayTitle(k) {
  const d = parseKey(k);
  const base = `יום ${DAY_NAMES[d.getDay()]}`;
  return k === keyOf(new Date()) ? `היום, ${base}` : base;
}
const dayDate = (k) => {
  const d = parseKey(k);
  return `${d.getDate()} ב${MONTHS[d.getMonth()]} · ${formatHebrew(d, { year: false })}`;
};
const shortDate = (k) => dayDate(k).split(" · ")[0];
function daySubjects(id = teamId, k = dayKey) {
  const list = schedule[id]?.days?.[String(parseKey(k).getDay())];
  return Array.isArray(list) ? list.map(normSubject).filter(Boolean) : [];
}
const myClasses = () => T()?.classIds?.() || [];
const isOwner = () => Boolean(T()?.isOwner?.(teamId));
const membersList = () => T()?.members?.(teamId) || [];
const memberTotal = () => membersList().length;

function ensureTeam() {
  const ids = myClasses();
  if (!ids.length) {
    teamId = null;
    return;
  }
  if (teamId && ids.includes(teamId)) return;
  const saved = localStorage.getItem(TEAM_KEY);
  teamId = ids.includes(saved) ? saved : ids[0];
}

/* ==================== האזנה לנתונים ==================== */
function watchSchedule() {
  if (!teamId || !user || schedUnsub[teamId]) return;
  const id = teamId;
  schedUnsub[id] = onSnapshot(
    doc(db, "teams", id, "forum", "schedule"),
    (s) => {
      schedule[id] = s.exists() ? s.data() : null;
      scheduleLoaded[id] = true;
      render();
    },
    (err) => {
      console.warn("Forum schedule listener failed:", err);
      scheduleLoaded[id] = true;
      render();
    },
  );
}
/* ==================== שיעורי הבית של כל הכיתות שלי ← המשימות שלי ====================
   רץ גם כשהפורום סגור. ההמרה עצמה ושמירת המצב ב-renderer.js (syncHomework). */
const ASSIGN_BACK_DAYS = 7;
const assigned = {}; // teamId -> { unsub, from, items, complete }
function assignFrom() {
  const d = new Date();
  d.setDate(d.getDate() - ASSIGN_BACK_DAYS);
  return keyOf(d);
}
function stopAssigned(id) {
  assigned[id]?.unsub();
  delete assigned[id];
}
function watchAssigned() {
  const ids = user ? myClasses() : [];
  const from = assignFrom();
  Object.keys(assigned).forEach((id) => (!ids.includes(id) || assigned[id].from !== from) && stopAssigned(id));
  ids.forEach((id) => {
    if (assigned[id]) return;
    const a = (assigned[id] = { unsub: () => {}, from, items: null, complete: false });
    a.unsub = onSnapshot(
      query(collection(db, "teams", id, "homework"), where("date", ">=", from)),
      (snap) => {
        a.items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        a.complete = !snap.metadata.fromCache; // תשובה חלקית מהמטמון לא מוחקת כלום
        applyAssigned(id);
      },
      (err) => console.warn("Homework sync listener failed:", err),
    );
  });
}
function applyAssigned(id) {
  const a = assigned[id];
  const api = sp()?.homework;
  if (!a?.items || !user || !api?.ready(user.uid)) return;
  api.sync(id, T()?.name?.(id) || "", a.items, user.uid, a.from, a.complete).forEach((p) => setDone(id, p.id, p.done));
  // render() משווה חתימה לפני ציור; אין לאפס אותה בכל Snapshot.
  // כך עדכון Firestore שלא שינה את התצוגה לא יגרום לציור חוזר.
  render();
}

// פעולות זהות על אותו שיעור בית מתאחדות; פעולות הפוכות מתבצעות לפי הסדר.
const pendingHomeworkWrites = new Map();
async function setDone(team, id, done) {
  const uid = user?.uid;
  if (!uid) return false;
  const key = `${uid}:${team}:${id}`;
  const previous = pendingHomeworkWrites.get(key);
  if (previous?.done === Boolean(done)) return previous.promise;

  const run = (previous?.promise || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await updateDoc(doc(db, "teams", team, "homework", id), {
        doneBy: done ? arrayUnion(uid) : arrayRemove(uid),
      });
      if (done) reward(team, id);
      return true;
    });

  pendingHomeworkWrites.set(key, { done: Boolean(done), promise: run });
  try {
    return await run;
  } catch (err) {
    console.warn("Homework update failed:", err);
    return false;
  } finally {
    if (pendingHomeworkWrites.get(key)?.promise === run) pendingHomeworkWrites.delete(key);
  }
}
window.addEventListener("sp-data-ready", () => {
  watchAssigned();
  Object.keys(assigned).forEach(applyAssigned);
});
window.addEventListener("sp-teams-changed", watchAssigned);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && watchAssigned());
// סומן במשימות של היום ← מעדכנים את הפורום
window.addEventListener("sp-hw-changed", async (e) => {
  const { team, id, done } = e.detail;
  if (!user) return;
  if (!(await setDone(team, id, done))) toast("הסימון נשמר אצלך, ויעודכן בפורום כשהחיבור יחזור", "i-clock");
});

function watchHomework() {
  const [from, to] = dayKey ? weekRange(dayKey) : ["", ""];
  const key = `${user?.uid || ""}|${teamId}|${from}`;
  if (key === hwKey) return;
  hwUnsub?.();
  hwUnsub = null;
  hwKey = key;
  hw = [];
  if (!teamId || !user || !dayKey) return;
  hwUnsub = onSnapshot(
    query(collection(db, "teams", teamId, "homework"), where("date", ">=", from), where("date", "<=", to)),
    (snap) => {
      hw = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.createdAt?.toMillis?.() ?? Date.now()) - (b.createdAt?.toMillis?.() ?? Date.now()));
      render();
    },
    (err) => console.warn("Forum homework listener failed:", err),
  );
}
function stopAll() {
  Object.values(schedUnsub).forEach((f) => f());
  Object.keys(schedUnsub).forEach((k) => delete schedUnsub[k]);
  hwUnsub?.();
  hwUnsub = null;
  hwKey = "";
  hw = [];
}
function start() {
  if (!dayKey) dayKey = defaultDay();
  ensureTeam();
  watchSchedule();
  watchHomework();
}

/* ==================== פעולות ==================== */
async function createClass() {
  const name = (vals["fi:create"] || "").trim();
  if (!name) {
    msg = "כתבי שם לכיתה.";
    return render(true);
  }
  busy = true;
  msg = "";
  render(true);
  const id = await T().createClass(name);
  busy = false;
  if (id) {
    vals["fi:create"] = "";
    teamId = id;
    localStorage.setItem(TEAM_KEY, id);
    start();
  } else msg = "לא הצלחנו ליצור את הכיתה. בדקי חיבור ונסי שוב.";
  render(true);
}

async function joinClass(raw) {
  const code = raw ?? vals["fi:join"] ?? "";
  busy = true;
  msg = "";
  render(true);
  const r = await T().joinClass(code);
  busy = false;
  if (r.ok) {
    vals["fi:join"] = "";
    teamId = r.teamId;
    localStorage.setItem(TEAM_KEY, teamId);
    toast(r.already ? "את כבר בכיתה הזו" : `הצטרפת לכיתה ${r.name || ""}`, "i-users");
    start();
  } else msg = r.error || "ההצטרפות לא הצליחה.";
  render(true);
}

async function saveSchedule() {
  if (!user || !teamId || !isOwner()) return;
  const days = {};
  SCHOOL_DAYS.forEach((d) => {
    const raw = vals[`e:${d}`] ?? (schedule[teamId]?.days?.[String(d)] || []).join("\n");
    days[String(d)] = String(raw)
      .split("\n")
      .map((s) => normSubject(s.replace(/^\s*\d+\s*[.)\-:]\s*/, "")))
      .filter(Boolean)
      .slice(0, MAX_SUBJECTS)
      .map((s) => s.slice(0, 40));
  });
  try {
    await setDoc(doc(db, "teams", teamId, "forum", "schedule"), {
      days,
      byUid: user.uid,
      byName: T()?.myName?.() || "",
      updatedAt: serverTimestamp(),
    });
    editing = false;
    SCHOOL_DAYS.forEach((d) => delete vals[`e:${d}`]);
    toast("המערכת נשמרה", "i-check");
    render(true);
  } catch (err) {
    console.warn("Save schedule failed:", err);
    toast("לא הצלחנו לשמור את המערכת. נסי שוב", "i-lock");
  }
}

async function addHomework(subject, text) {
  subject = normSubject(subject).slice(0, 40);
  text = String(text || "").trim().slice(0, 300);
  if (!user || !teamId || !subject || !text) return false;
  try {
    await addDoc(collection(db, "teams", teamId, "homework"), {
      subject,
      text,
      date: dayKey,
      uid: user.uid,
      name: (T()?.myName?.() || "").slice(0, 40),
      createdAt: serverTimestamp(),
      doneBy: [],
    });
    return true;
  } catch (err) {
    console.warn("Add homework failed:", err);
    toast("לא הצלחנו להוסיף. בדקי חיבור ונסי שוב", "i-lock");
    return false;
  }
}

// תגמול: 5 נקודות על כל שיעורי בית ניתנות דרך המשימה המקושרת. אם אין משימה כזו (הוסרה), הן ניתנות כאן.
// בנוסף, בונוס על סיום כל שיעורי הבית של אותו יום. כל דבר פעם אחת בלבד, גם אם מסמנים ומבטלים.
function reward(team, id) {
  const api = sp();
  const list = (team === teamId && hw.find((h) => h.id === id) ? hw : assigned[team]?.items) || [];
  const item = list.find((h) => h.id === id);
  if (!item || !api?.addPoints) return;
  const data = api.getData();
  const got = data.forumAwarded || [];
  let total = 0;
  let bonus = false;
  const k1 = `hw:${id}`;
  if (!got.includes(k1)) {
    got.push(k1);
    if (api.homework.state(id) !== "in") total += HW_POINTS;
  }
  const dayItems = list.filter((x) => x.date === item.date);
  const allDone = dayItems.length >= 2 && dayItems.every((x) => x.id === id || (x.doneBy || []).includes(user.uid));
  const k2 = `day:${team}:${item.date}`;
  if (allDone && !got.includes(k2)) {
    got.push(k2);
    total += DAY_BONUS;
    bonus = true;
  }
  data.forumAwarded = got.slice(-600);
  if (total) api.addPoints(total, bonus ? "סיימת את כל שיעורי הבית של היום" : "שיעורי בית בכיתה", "i-check");
  else api.persist();
}

async function toggleDone(id) {
  const item = hw.find((h) => h.id === id);
  if (!item || !user) return;
  const ok = await setDone(teamId, id, !(item.doneBy || []).includes(user.uid));
  if (!ok) toast("לא הצלחנו לעדכן. נסי שוב", "i-lock");
}

async function removeHomework(id) {
  if (!window.confirm("למחוק את שיעורי הבית האלה לכולן?")) return;
  try {
    await deleteDoc(doc(db, "teams", teamId, "homework", id));
  } catch (err) {
    console.warn("Delete homework failed:", err);
    toast("לא הצלחנו למחוק", "i-lock");
  }
}

function addToMyTasks(id) {
  const item = hw.find((h) => h.id === id);
  if (!item || !sp()?.homework) return;
  sp().homework.add(teamId, T()?.name?.(teamId) || "", item, user.uid);
  lastSig = "";
  render();
  toast("נוסף למשימות שלך", "i-check");
}

async function copy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg, "i-check");
  } catch (_) {
    window.prompt("העתיקי את הטקסט:", text);
  }
}
const inviteLink = () => `${location.origin}${location.pathname}?join=${T()?.code?.(teamId) || ""}`;

/* ==================== תצוגה ==================== */
function hwItemHtml(h, total) {
  const done = (h.doneBy || []).length;
  const denom = Math.max(total, done, 1);
  const pct = Math.min(100, Math.round((done / denom) * 100));
  const mine = (h.doneBy || []).includes(user.uid);
  const canDelete = h.uid === user.uid || isOwner();
  const inTasks = sp()?.homework?.state(h.id) === "in";
  return `<li class="forum-hw ${mine ? "is-mine-done" : ""}">
    <div class="forum-hw-main">
      <p class="forum-hw-text">${esc(h.text)}</p>
      <span class="forum-hw-by">${esc(h.name || "חברה")}</span>
      <div class="forum-hw-progress" role="img" aria-label="${done} מתוך ${denom} סיימו">
        <div class="forum-hw-track"><div class="forum-hw-fill" style="width:${pct}%"></div></div>
        <span>${done} מתוך ${denom} סיימו</span>
      </div>
    </div>
    <div class="forum-hw-actions">
      <button type="button" class="btn btn-sm ${mine ? "btn-dark" : "btn-ghost"}" data-act="done" data-id="${esc(h.id)}" aria-pressed="${mine}">${icon("i-check")} ${mine ? "סיימתי" : `סימון שסיימתי (+${HW_POINTS})`}</button>
      ${inTasks ? `<span class="forum-intasks">${icon("i-check")} במשימות שלך</span>` : `<button type="button" class="btn btn-sm btn-ghost" data-act="mytask" data-id="${esc(h.id)}">+ למשימות שלי</button>`}
      ${canDelete ? `<button type="button" class="icon-btn danger" data-act="del" data-id="${esc(h.id)}" title="מחיקה" aria-label="מחיקת שיעורי הבית">${icon("i-x")}</button>` : ""}
    </div>
  </li>`;
}

function subjectPanel(subject, items, total, lessons) {
  return `<section class="panel forum-subject">
    <div class="forum-subject-head">
      <h3>${esc(subject)}</h3>
      ${lessons > 1 ? `<span class="tag">${lessons} שיעורים</span>` : ""}
    </div>
    ${
      items.length
        ? `<ul class="forum-hw-list">${items.map((h) => hwItemHtml(h, total)).join("")}</ul>`
        : `<p class="subtitle">עוד לא נוספו שיעורי בית ב${esc(subject)}.</p>`
    }
    <form class="forum-add" data-form="hw" data-subject="${esc(subject)}">
      <input type="text" class="team-input" maxlength="300" data-key="d:${esc(subject)}" value="${esc(vals[`d:${subject}`] || "")}" placeholder="שיעורי בית ב${esc(subject)}…" autocomplete="off" aria-label="שיעורי בית ב${esc(subject)}" />
      <button type="submit" class="btn btn-dark btn-sm">הוספה</button>
    </form>
  </section>`;
}

function scheduleView(dayHw) {
  const subjects = daySubjects();
  const sched = schedule[teamId];
  const owner = isOwner();

  if (editing && owner) {
    const rows = SCHOOL_DAYS.map((d) => {
      const val = vals[`e:${d}`] ?? (sched?.days?.[String(d)] || []).join("\n");
      return `<label class="forum-edit-day"><b>יום ${DAY_NAMES[d]}</b>
        <textarea class="team-input" rows="6" data-key="e:${d}" placeholder="מקצוע בכל שורה, לפי סדר השיעורים">${esc(val)}</textarea></label>`;
    }).join("");
    return `<section class="panel forum-schedule">
      <div class="forum-schedule-head"><h3>עריכת המערכת השבועית</h3></div>
      <p class="subtitle">מקצוע אחד בכל שורה, לפי סדר השיעורים (עד ${MAX_SUBJECTS} ביום). אפשר להדביק מערכת מוכנה.</p>
      <div class="forum-edit-grid">${rows}</div>
      <div class="forum-edit-actions">
        <button type="button" class="btn btn-dark" data-act="save-sched">שמירת המערכת</button>
        <button type="button" class="btn btn-ghost" data-act="cancel-edit">ביטול</button>
      </div>
    </section>`;
  }

  const finished = (() => {
    if (!dayHw.length) return null;
    const counts = new Map();
    dayHw.forEach((h) => (h.doneBy || []).forEach((u) => counts.set(u, (counts.get(u) || 0) + 1)));
    return [...counts.values()].filter((n) => n === dayHw.length).length;
  })();

  const lessons = subjects.length
    ? `<ol class="forum-lessons">${subjects
        .map((s, i) => `<li><span class="forum-lesson-n">${i + 1}</span><span>${esc(s)}</span></li>`)
        .join("")}</ol>`
    : `<p class="subtitle">${
        sched
          ? "אין שיעורים במערכת ליום הזה."
          : owner
            ? "עוד לא הוכנסה מערכת. לחצי על \"עריכת מערכת\" והיא תופיע כאן לכל הכיתה."
            : "מנהלת הכיתה עוד לא הכניסה מערכת."
      }</p>`;

  return `<section class="panel forum-schedule">
    <div class="forum-schedule-head">
      <div class="forum-daynav">
        <button type="button" class="btn btn-ghost btn-sm" data-act="prev" aria-label="היום הקודם">${icon("i-chev-r")}</button>
        <div>
          <h3>${esc(dayTitle(dayKey))}</h3>
          <span class="subtitle">${esc(dayDate(dayKey))}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-act="next" aria-label="היום הבא">${icon("i-chev-l")}</button>
        ${dayKey !== defaultDay() ? `<button type="button" class="btn btn-ghost btn-sm" data-act="today">להיום</button>` : ""}
      </div>
      ${owner ? `<button type="button" class="btn btn-ghost btn-sm" data-act="edit">עריכת מערכת</button>` : ""}
    </div>
    ${lessons}
    ${
      finished === null
        ? ""
        : `<p class="forum-summary"><b>${finished}</b> מתוך ${Math.max(memberTotal(), finished)} סיימו את כל שיעורי הבית של היום</p>`
    }
  </section>`;
}

function homeworkView(dayHw) {
  const subjects = daySubjects();
  const unique = [...new Set(subjects)];
  const total = memberTotal();
  const bySubject = new Map();
  dayHw.forEach((h) => {
    const k = normSubject(h.subject);
    if (!bySubject.has(k)) bySubject.set(k, []);
    bySubject.get(k).push(h);
  });
  const extras = [...bySubject.keys()].filter((k) => !unique.includes(k));
  const panels = [...unique, ...extras].map((s) =>
    subjectPanel(s, bySubject.get(s) || [], total, subjects.filter((x) => x === s).length),
  );
  const other = `<section class="panel forum-subject forum-other">
    <div class="forum-subject-head"><h3>מקצוע אחר</h3></div>
    <form class="forum-add" data-form="other">
      <input type="text" class="team-input forum-other-subject" maxlength="40" data-key="o:subject" value="${esc(vals["o:subject"] || "")}" placeholder="שם המקצוע" autocomplete="off" aria-label="שם המקצוע" />
      <input type="text" class="team-input" maxlength="300" data-key="o:text" value="${esc(vals["o:text"] || "")}" placeholder="שיעורי בית…" autocomplete="off" aria-label="שיעורי בית" />
      <button type="submit" class="btn btn-dark btn-sm">הוספה</button>
    </form>
  </section>`;
  return `<div class="forum-subjects">${panels.join("")}${other}</div>`;
}

function avatar(m) {
  const initial = esc((m.name || "?").trim().charAt(0) || "?");
  return m.photoURL
    ? `<img class="forum-avatar" src="${esc(m.photoURL)}" alt="" referrerpolicy="no-referrer" />`
    : `<span class="forum-avatar forum-avatar-letter" aria-hidden="true">${m.icon ? esc(m.icon) : initial}</span>`;
}

function membersView() {
  const [from, to] = weekRange(dayKey);
  const totalHw = hw.length;
  const rows = membersList()
    .map((m) => ({ ...m, done: hw.filter((h) => (h.doneBy || []).includes(m.uid)).length }))
    .sort((a, b) => b.done - a.done || a.name.localeCompare(b.name, "he"));
  const top = rows[0]?.done || 0;
  const items = rows
    .map((m, i) => {
      const pct = totalHw ? Math.round((m.done / totalHw) * 100) : 0;
      const me = m.uid === user.uid;
      return `<li class="forum-member ${me ? "is-me" : ""}">
        <span class="forum-rank">${top > 0 && m.done === top ? icon("i-trophy") : i + 1}</span>
        ${avatar(m)}
        <div class="forum-member-main">
          <b>${esc(m.name || "חברה")}${me ? " (את)" : ""}</b>
          <div class="forum-hw-track"><div class="forum-hw-fill" style="width:${pct}%"></div></div>
        </div>
        <span class="forum-member-count">${m.done} מתוך ${totalHw}</span>
      </li>`;
    })
    .join("");
  return `<section class="panel forum-members">
    <div class="forum-subject-head">
      <h3>החברות בכיתה (${rows.length})</h3>
      <span class="subtitle">שיעורי בית שהושלמו בשבוע של ${esc(shortDate(from))} עד ${esc(shortDate(to))}</span>
    </div>
    ${
      rows.length
        ? `<ol class="forum-member-list">${items}</ol>`
        : `<p class="subtitle">טוענות את החברות…</p>`
    }
    <p class="subtitle">על כל שיעורי בית שהושלמו מקבלים ${HW_POINTS} נקודות, ועוד ${DAY_BONUS} בונוס על סיום כל שיעורי הבית של יום.</p>
  </section>`;
}

function invitePanel() {
  const code = T()?.code?.(teamId) || "";
  const link = inviteLink();
  const text = `הצטרפי לכיתה "${T()?.name?.(teamId) || ""}" במתכנן הלמידה. קוד הזמנה: ${code}\n${link}`;
  return `<section class="panel forum-invite">
    <div class="forum-subject-head">
      <div><h3>הזמנת חברות</h3><span class="subtitle">שולחות את הקוד או הקישור, וכל אחת מצטרפת בלשונית "פורום".</span></div>
      <span class="team-code" dir="ltr">${esc(code)}</span>
    </div>
    <div class="forum-edit-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-act="copy-code">העתקת קוד</button>
      <button type="button" class="btn btn-ghost btn-sm" data-act="copy-link">העתקת קישור</button>
      <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(text)}">שליחה בוואטסאפ</a>
    </div>
  </section>`;
}

function emptyView() {
  return `<div class="forum-start">
    <section class="panel team-box">
      <h3>הצטרפות לכיתה עם קוד</h3>
      <p class="subtitle">קיבלת קוד הזמנה? הדביקי אותו (או את הקישור) והצטרפי.</p>
      <form class="team-form" data-form="join">
        <input class="team-input team-code-input" data-key="fi:join" maxlength="200" placeholder="קוד הזמנה" dir="ltr" value="${esc(vals["fi:join"] || "")}" aria-label="קוד הזמנה" autocomplete="off" />
        <button type="submit" class="btn btn-dark" ${busy ? "disabled" : ""}>הצטרפות</button>
      </form>
    </section>
    <section class="panel team-box">
      <h3>יצירת כיתה חדשה</h3>
      <p class="subtitle">יוצרות כיתה אחת לכולן, מכניסות את המערכת ומזמינות את הבנות עם קוד. אין הגבלה על מספר החברות.</p>
      <form class="team-form" data-form="create">
        <input class="team-input" data-key="fi:create" maxlength="40" placeholder="שם הכיתה, למשל ח'2" value="${esc(vals["fi:create"] || "")}" aria-label="שם הכיתה" autocomplete="off" />
        <button type="submit" class="btn btn-ghost" ${busy ? "disabled" : ""}>יצירת כיתה</button>
      </form>
    </section>
    ${msg ? `<p class="ai-error" role="alert">${esc(msg)}</p>` : ""}
  </div>`;
}

function classTabs() {
  const ids = myClasses();
  const tabs = ids.length > 1
    ? ids
        .map(
          (id) =>
            `<button type="button" class="team-tab ${id === teamId ? "active" : ""}" data-act="pick-team" data-team="${esc(id)}">${esc(T()?.name?.(id) || "כיתה")}</button>`,
        )
        .join("")
    : "";
  return tabs ? `<div class="team-tabs">${tabs}</div>` : "";
}

function signature() {
  return JSON.stringify([
    user?.uid || null,
    myClasses(),
    teamId,
    membersList().map((m) => [m.uid, m.name, m.photoURL, m.icon]),
    schedule[teamId] ? [schedule[teamId].days, schedule[teamId].byName] : scheduleLoaded[teamId] ? 0 : null,
    hw.map((h) => [h.id, h.text, h.subject, h.doneBy, h.name, h.date]),
    dayKey,
    editing,
    busy,
    msg,
    hw.map((h) => sp()?.homework?.state(h.id)),
  ]);
}

function captureFocus() {
  const a = document.activeElement;
  const root = $("forumRoot");
  if (!a || !root || !root.contains(a) || !a.dataset?.key) return null;
  return { key: a.dataset.key, pos: a.selectionStart };
}
function restoreFocus(f) {
  if (!f) return;
  const el = [...$("forumRoot").querySelectorAll("[data-key]")].find((x) => x.dataset.key === f.key);
  if (!el) return;
  el.focus({ preventScroll: true });
  try {
    el.setSelectionRange(f.pos, f.pos);
  } catch (_) {}
}

function render(force = false) {
  const root = $("forumRoot");
  if (!root || !viewIsOpen()) return;
  ensureTeam();
  const sig = signature();
  if (!force && sig === lastSig) return;
  lastSig = sig;
  const focus = captureFocus();

  const head = `<header class="teams-hero">
    <span class="kicker">${icon("i-forum")} פורום</span>
    <h2>${teamId ? esc(T()?.name?.(teamId) || "הכיתה") : "הכיתה שלי"}</h2>
    <p class="subtitle">שיעורי הבית נכנסים לבד למשימות שלך, וסימון באחד המקומות מתעדכן גם בשני.</p>
  </header>`;

  let body;
  if (!user) {
    body = `<section class="panel team-box"><p class="subtitle">כדי להשתמש בפורום צריך להתחבר (Google או אימייל).</p>
      <button type="button" class="btn btn-dark" data-act="login">התחברות</button></section>`;
  } else if (!myClasses().length) {
    body = emptyView();
  } else {
    const dayHw = hw.filter((h) => h.date === dayKey);
    body = `${classTabs()}${scheduleView(dayHw)}${editing ? "" : homeworkView(dayHw) + membersView() + (isOwner() ? invitePanel() : "")}
      <div class="forum-footer">
        <button type="button" class="btn btn-ghost btn-sm danger" data-act="leave">${isOwner() ? "מחיקת הכיתה" : "עזיבת הכיתה"}</button>
      </div>`;
  }
  root.innerHTML = head + body;
  restoreFocus(focus);
}

/* ==================== אירועים ==================== */
document.addEventListener("click", (e) => {
  const root = $("forumRoot");
  if (!root || !root.contains(e.target)) return;
  const el = e.target.closest("button[data-act]");
  if (!el || el.disabled) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case "prev":
      return shiftDay(-1);
    case "next":
      return shiftDay(1);
    case "today":
      dayKey = defaultDay();
      watchHomework();
      return render(true);
    case "edit":
      editing = true;
      return render(true);
    case "cancel-edit":
      editing = false;
      SCHOOL_DAYS.forEach((d) => delete vals[`e:${d}`]);
      return render(true);
    case "save-sched":
      return saveSchedule();
    case "done":
      return toggleDone(id);
    case "mytask":
      return addToMyTasks(id);
    case "del":
      return removeHomework(id);
    case "copy-code":
      return copy(T()?.code?.(teamId) || "", "הקוד הועתק");
    case "copy-link":
      return copy(inviteLink(), "הקישור הועתק");
    case "leave":
      return T()
        ?.leave?.(teamId)
        .then(() => {
          stopAll();
          teamId = null;
          start();
          render(true);
        });
    case "pick-team":
      teamId = el.dataset.team;
      localStorage.setItem(TEAM_KEY, teamId);
      editing = false;
      watchSchedule();
      watchHomework();
      return render(true);
    case "login":
      return $("btnGoogleAuthTop")?.click();
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t?.dataset?.key && $("forumRoot")?.contains(t)) vals[t.dataset.key] = t.value;
});

document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (!form.dataset?.form || !$("forumRoot")?.contains(form)) return;
  e.preventDefault();
  if (busy) return;
  switch (form.dataset.form) {
    case "create":
      return createClass();
    case "join":
      return joinClass();
    case "other": {
      const ok = await addHomework(vals["o:subject"], vals["o:text"]);
      if (ok) {
        delete vals["o:subject"];
        delete vals["o:text"];
      }
      return render(true);
    }
    case "hw": {
      const subject = form.dataset.subject;
      const ok = await addHomework(subject, vals[`d:${subject}`]);
      if (ok) delete vals[`d:${subject}`];
      return render(true);
    }
  }
});

window.addEventListener("sp-view-forum", () => {
  start();
  render(true);
});
// קוד כיתה שנפתח מקישור או הוקלד בלשונית "הקבוצה שלי"
window.addEventListener("sp-forum-join", (e) => {
  vals["fi:join"] = String(e.detail || "");
  start();
  joinClass(vals["fi:join"]);
});
window.addEventListener("sp-teams-changed", () => {
  if (!viewIsOpen()) return;
  start();
  render();
});
window.addEventListener("sp-members-changed", () => render());

onAuthStateChanged(auth, (u) => {
  const changed = (u?.uid || null) !== (user?.uid || null);
  user = u;
  if (changed) {
    stopAll();
    Object.keys(assigned).forEach(stopAssigned);
    teamId = null;
    if (viewIsOpen()) start();
  }
  render(true);
});
