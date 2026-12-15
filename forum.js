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

/* ==================== פורום קבוצתי (לכיתה / קבוצה גדולה) ====================
   נשען על הקבוצות הקיימות (teams.js): כל חברה בקבוצה רואה ומוסיפה.
   teams/{teamId}/forum/schedule   - המערכת השבועית { days: { "0": ["חשבון", ...], ... "5": [...] } }
   teams/{teamId}/homework/{id}    - שיעור בית { subject, text, date, uid, name, createdAt, doneBy: [uid] }
   "date" הוא היום שבו התקיים השיעור (לפי המערכת). doneBy = מי סימנה "סיימתי". מוצגים רק מספרים, בלי שמות. */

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
const SCHOOL_DAYS = [0, 1, 2, 3, 4, 5]; // ראשון עד שישי
const MAX_SUBJECTS = 12;
const TEAM_KEY = "sp_forum_team";
const ADDED_KEY = "sp_forum_added";

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const normSubject = (s) => String(s || "").trim().replace(/\s+/g, " ");

let user = auth.currentUser;
let teamId = null;
const schedule = {}; // teamId -> { days, byName } | null
const scheduleLoaded = {};
const schedUnsub = {};
let hw = [];
let hwUnsub = null;
let hwKey = "";
let dayKey = null;
let editing = false;
let editDraft = {}; // dow -> טקסט של הטופס
const drafts = {}; // מקצוע -> טקסט שהוקלד בשדה הוספת שיעורי בית
let otherDraft = { subject: "", text: "" };
let lastSig = "";

/* ==================== עזרים ==================== */
const viewIsOpen = () => {
  const v = $("forumView");
  return Boolean(v) && !v.classList.contains("hidden");
};

const addedSet = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(ADDED_KEY)) || []);
  } catch (_) {
    return new Set();
  }
};
const rememberAdded = (id) => {
  const s = addedSet();
  s.add(id);
  try {
    localStorage.setItem(ADDED_KEY, JSON.stringify([...s].slice(-300)));
  } catch (_) {}
};

function defaultDay() {
  const d = new Date();
  if (d.getDay() === 6) d.setDate(d.getDate() + 1); // שבת: מציגים את יום ראשון
  return keyOf(d);
}

function shiftDay(n) {
  const d = parseKey(dayKey);
  do {
    d.setDate(d.getDate() + n);
  } while (d.getDay() === 6);
  dayKey = keyOf(d);
  watchHomework();
  render();
}

function dayTitle(k) {
  const d = parseKey(k);
  const today = keyOf(new Date());
  const base = `יום ${DAY_NAMES[d.getDay()]}`;
  return k === today ? `היום, ${base}` : base;
}
const dayDate = (k) => {
  const d = parseKey(k);
  return `${d.getDate()} ב${MONTHS[d.getMonth()]}`;
};

function daySubjects(id = teamId, k = dayKey) {
  const list = schedule[id]?.days?.[String(parseKey(k).getDay())];
  return Array.isArray(list) ? list.map(normSubject).filter(Boolean) : [];
}

function memberTotal() {
  return T()?.memberCount?.(teamId) || 0;
}

function myTeams() {
  return T()?.ids?.() || [];
}

function ensureTeam() {
  const ids = myTeams();
  if (!ids.length) {
    teamId = null;
    return;
  }
  if (teamId && ids.includes(teamId)) return;
  const saved = localStorage.getItem(TEAM_KEY);
  teamId = ids.includes(saved) ? saved : T()?.active?.() || ids[0];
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

function watchHomework() {
  const key = `${user?.uid || ""}|${teamId}|${dayKey}`;
  if (key === hwKey) return;
  hwUnsub?.();
  hwUnsub = null;
  hwKey = key;
  hw = [];
  if (!teamId || !user || !dayKey) return;
  hwUnsub = onSnapshot(
    query(collection(db, "teams", teamId, "homework"), where("date", "==", dayKey)),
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
async function saveSchedule() {
  if (!user || !teamId) return;
  const days = {};
  SCHOOL_DAYS.forEach((d) => {
    const raw = editDraft[d] ?? (schedule[teamId]?.days?.[String(d)] || []).join("\n");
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
    editDraft = {};
    toast("המערכת נשמרה", "i-check");
    render();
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

async function toggleDone(id) {
  const item = hw.find((h) => h.id === id);
  if (!item || !user) return;
  const mine = (item.doneBy || []).includes(user.uid);
  try {
    await updateDoc(doc(db, "teams", teamId, "homework", id), {
      doneBy: mine ? arrayRemove(user.uid) : arrayUnion(user.uid),
    });
  } catch (err) {
    console.warn("Toggle done failed:", err);
    toast("לא הצלחנו לעדכן. נסי שוב", "i-lock");
  }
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
  const api = sp();
  if (!item || !api?.planner?.addTask) return;
  const title = `${item.subject}: ${item.text}`.slice(0, 120);
  api.planner.addTask(api.formatDateKey(new Date()), title, "study");
  api.persist();
  api.renderAll();
  rememberAdded(id);
  lastSig = "";
  render();
  toast("נוסף למשימות של היום", "i-check");
}

/* ==================== תצוגה ==================== */
function hwItemHtml(h, total, added) {
  const done = (h.doneBy || []).length;
  const denom = Math.max(total, done, 1);
  const pct = Math.min(100, Math.round((done / denom) * 100));
  const mine = (h.doneBy || []).includes(user.uid);
  const canDelete = h.uid === user.uid || T()?.isOwner?.(teamId);
  const wasAdded = added.has(h.id);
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
      <button type="button" class="btn btn-sm ${mine ? "btn-dark" : "btn-ghost"}" data-act="done" data-id="${esc(h.id)}" aria-pressed="${mine}">${icon("i-check")} ${mine ? "סיימתי" : "סימון שסיימתי"}</button>
      <button type="button" class="btn btn-sm btn-ghost" data-act="mytask" data-id="${esc(h.id)}" ${wasAdded ? "disabled" : ""}>${wasAdded ? "נוסף למשימות שלי" : "+ למשימות שלי"}</button>
      ${canDelete ? `<button type="button" class="icon-btn danger" data-act="del" data-id="${esc(h.id)}" title="מחיקה" aria-label="מחיקת שיעורי הבית">${icon("i-x")}</button>` : ""}
    </div>
  </li>`;
}

function subjectPanel(subject, items, total, added, lessons) {
  const draft = drafts[subject] || "";
  return `<section class="panel forum-subject">
    <div class="forum-subject-head">
      <h3>${esc(subject)}</h3>
      ${lessons > 1 ? `<span class="tag">${lessons} שיעורים</span>` : ""}
    </div>
    ${
      items.length
        ? `<ul class="forum-hw-list">${items.map((h) => hwItemHtml(h, total, added)).join("")}</ul>`
        : `<p class="subtitle">עוד לא נוספו שיעורי בית ב${esc(subject)}.</p>`
    }
    <form class="forum-add" data-subject="${esc(subject)}">
      <input type="text" class="team-input" maxlength="300" data-draft="${esc(subject)}" value="${esc(draft)}" placeholder="שיעורי בית ב${esc(subject)}…" autocomplete="off" aria-label="שיעורי בית ב${esc(subject)}" />
      <button type="submit" class="btn btn-dark btn-sm">הוספה</button>
    </form>
  </section>`;
}

function scheduleView() {
  const subjects = daySubjects();
  const sched = schedule[teamId];
  const total = memberTotal();

  if (editing) {
    const rows = SCHOOL_DAYS.map((d) => {
      const val = editDraft[d] ?? (sched?.days?.[String(d)] || []).join("\n");
      return `<label class="forum-edit-day"><b>יום ${DAY_NAMES[d]}</b>
        <textarea class="team-input" rows="6" data-edit-day="${d}" placeholder="מקצוע בכל שורה, לפי סדר השיעורים">${esc(val)}</textarea></label>`;
    }).join("");
    return `<section class="panel forum-schedule">
      <div class="forum-schedule-head"><h3>עריכת המערכת השבועית</h3></div>
      <p class="subtitle">מקצוע אחד בכל שורה, לפי סדר השיעורים (עד ${MAX_SUBJECTS} ביום). אפשר להדביק מערכת מוכנה. כל חברה בקבוצה יכולה לערוך.</p>
      <div class="forum-edit-grid">${rows}</div>
      <div class="forum-edit-actions">
        <button type="button" class="btn btn-dark" data-act="save-sched">שמירת המערכת</button>
        <button type="button" class="btn btn-ghost" data-act="cancel-edit">ביטול</button>
      </div>
    </section>`;
  }

  const finished = (() => {
    if (!hw.length) return null;
    const counts = new Map();
    hw.forEach((h) => (h.doneBy || []).forEach((u) => counts.set(u, (counts.get(u) || 0) + 1)));
    return [...counts.values()].filter((n) => n === hw.length).length;
  })();

  const lessons = subjects.length
    ? `<ol class="forum-lessons">${subjects
        .map((s, i) => `<li><span class="forum-lesson-n">${i + 1}</span><span>${esc(s)}</span></li>`)
        .join("")}</ol>`
    : `<p class="subtitle">${
        sched
          ? "אין שיעורים במערכת ליום הזה."
          : "עוד לא הוכנסה מערכת. לחצי על \"עריכת מערכת\" והוסיפי אותה, ואז היא תופיע כאן לכולן."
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
      <button type="button" class="btn btn-ghost btn-sm" data-act="edit">עריכת מערכת</button>
    </div>
    ${lessons}
    ${
      finished === null
        ? ""
        : `<p class="forum-summary"><b>${finished}</b> מתוך ${Math.max(total, finished)} סיימו את כל שיעורי הבית של היום</p>`
    }
    ${sched?.byName ? `<span class="forum-updated">המערכת עודכנה על ידי ${esc(sched.byName)}</span>` : ""}
  </section>`;
}

function homeworkView() {
  const subjects = daySubjects();
  const unique = [...new Set(subjects)];
  const total = memberTotal();
  const added = addedSet();
  const bySubject = new Map();
  hw.forEach((h) => {
    const k = normSubject(h.subject);
    if (!bySubject.has(k)) bySubject.set(k, []);
    bySubject.get(k).push(h);
  });
  const extras = [...bySubject.keys()].filter((k) => !unique.includes(k));
  const panels = [...unique, ...extras].map((s) =>
    subjectPanel(s, bySubject.get(s) || [], total, added, subjects.filter((x) => x === s).length),
  );
  const other = `<section class="panel forum-subject forum-other">
    <div class="forum-subject-head"><h3>מקצוע אחר</h3></div>
    <form class="forum-add forum-add-other">
      <input type="text" class="team-input forum-other-subject" maxlength="40" data-other="subject" value="${esc(otherDraft.subject)}" placeholder="שם המקצוע" autocomplete="off" aria-label="שם המקצוע" />
      <input type="text" class="team-input" maxlength="300" data-other="text" value="${esc(otherDraft.text)}" placeholder="שיעורי בית…" autocomplete="off" aria-label="שיעורי בית" />
      <button type="submit" class="btn btn-dark btn-sm">הוספה</button>
    </form>
  </section>`;
  return `<div class="forum-subjects">${panels.join("")}${other}</div>`;
}

function teamTabs() {
  const ids = myTeams();
  if (ids.length < 2) return "";
  return `<div class="team-tabs">${ids
    .map(
      (id) =>
        `<button type="button" class="team-tab ${id === teamId ? "active" : ""}" data-act="pick-team" data-team="${esc(id)}">${esc(T()?.name?.(id) || "קבוצה")}</button>`,
    )
    .join("")}</div>`;
}

function signature() {
  return JSON.stringify([
    user?.uid || null,
    myTeams(),
    teamId,
    memberTotal(),
    schedule[teamId] ? [schedule[teamId].days, schedule[teamId].byName] : scheduleLoaded[teamId] ? 0 : null,
    hw.map((h) => [h.id, h.text, h.subject, h.doneBy, h.name]),
    dayKey,
    editing,
    [...addedSet()].length,
  ]);
}

function captureFocus() {
  const a = document.activeElement;
  const root = $("forumRoot");
  if (!a || !root || !root.contains(a) || !/^(INPUT|TEXTAREA)$/.test(a.tagName)) return null;
  return {
    draft: a.dataset.draft,
    other: a.dataset.other,
    editDay: a.dataset.editDay,
    pos: a.selectionStart,
  };
}
function restoreFocus(f) {
  if (!f) return;
  const root = $("forumRoot");
  const el = [...root.querySelectorAll("input,textarea")].find(
    (x) =>
      (f.draft !== undefined && x.dataset.draft === f.draft) ||
      (f.other !== undefined && x.dataset.other === f.other) ||
      (f.editDay !== undefined && x.dataset.editDay === f.editDay),
  );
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
    <span class="kicker">${icon("i-users")} פורום</span>
    <h2>${teamId ? `הפורום של ${esc(T()?.name?.(teamId) || "הקבוצה")}` : "הפורום הקבוצתי"}</h2>
    <p class="subtitle">המערכת של היום ושיעורי הבית של כולן במקום אחד.</p>
  </header>`;

  let body;
  if (!user) {
    body = `<section class="panel team-box"><p class="subtitle">כדי להשתמש בפורום צריך להתחבר (Google או אימייל).</p>
      <button type="button" class="btn btn-dark" data-act="login">התחברות</button></section>`;
  } else if (!myTeams().length) {
    body = `<section class="panel team-box"><h3>הפורום פועל בתוך קבוצה</h3>
      <p class="subtitle">יוצרות קבוצה אחת לכל הכיתה ומצטרפות אליה בקוד הזמנה, והפורום נפתח אוטומטית לכל החברות (אין הגבלה על מספר החברות).</p>
      <button type="button" class="btn btn-dark" data-act="goto-teams">ליצירה או הצטרפות לקבוצה</button></section>`;
  } else {
    body = `${teamTabs()}${scheduleView()}${editing ? "" : homeworkView()}`;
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
      editDraft = {};
      return render(true);
    case "cancel-edit":
      editing = false;
      editDraft = {};
      return render(true);
    case "save-sched":
      return saveSchedule();
    case "done":
      return toggleDone(id);
    case "mytask":
      return addToMyTasks(id);
    case "del":
      return removeHomework(id);
    case "pick-team":
      teamId = el.dataset.team;
      localStorage.setItem(TEAM_KEY, teamId);
      editing = false;
      watchSchedule();
      watchHomework();
      return render(true);
    case "login":
      return $("btnGoogleAuthTop")?.click();
    case "goto-teams":
      return sp()?.switchView?.("teams");
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (!$("forumRoot")?.contains(t)) return;
  if (t.dataset.draft !== undefined) drafts[t.dataset.draft] = t.value;
  if (t.dataset.other) otherDraft[t.dataset.other] = t.value;
  if (t.dataset.editDay !== undefined) editDraft[t.dataset.editDay] = t.value;
});

document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (!form.classList?.contains("forum-add") || !$("forumRoot")?.contains(form)) return;
  e.preventDefault();
  if (form.classList.contains("forum-add-other")) {
    const ok = await addHomework(otherDraft.subject, otherDraft.text);
    if (ok) otherDraft = { subject: "", text: "" };
    return render(true);
  }
  const subject = form.dataset.subject;
  const ok = await addHomework(subject, drafts[subject]);
  if (ok) delete drafts[subject];
  render(true);
});

window.addEventListener("sp-view-forum", () => {
  start();
  render(true);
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
    teamId = null;
    if (viewIsOpen()) start();
  }
  render(true);
});
