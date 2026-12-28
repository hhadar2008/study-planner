import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { renderMessage, escapeHtml as esc } from "./msgformat.js";
import { callGemini, AiError } from "./gemini-client.js";

/* ==================== עוזר הלמידה (AI) ====================
   ארבעה כלים, שפונים ישירות ל-Gemini מהדפדפן דרך gemini-client.js (בלי שרת):
   1. סידור היום: באיזה סדר לעשות את המשימות, ומה המוקד המרכזי.
   2. פירוק משימה לצעדים קטנים (כפתור ✦ על כל משימה).
   3. שאלה על החומר: הסבר, סיכום, שאלות תרגול (אפשר להדביק חומר).
   4. כרטיסיות מחומר: יוצר כרטיסי חזרה ומוסיף לחפיסה.
   העוזר מופיע רק כשהמנהלת הפעילה אותו (settings/ai.enabled), ורק למחוברות.
   תשובות טקסט מוצגות דרך msgformat.js: HTML מבחוץ לעולם לא מורץ. */

const $ = (id) => document.getElementById(id);
const sp = () => window.__sp;
const toast = (t, ic = "i-sparkles") => sp()?.showToast?.(t, ic);
const icon = (n) => `<svg class="ic" aria-hidden="true"><use href="#${n}"/></svg>`;

let enabled = false;
let user = null;
let remaining = null;
let tab = "plan";
let chat = []; // [{role:"user"|"assistant", text}]
let lastFocus = null;

/* ---------- זמינות ---------- */
function setAvailable() {
  const on = enabled && Boolean(user);
  document.documentElement.classList.toggle("ai-on", on);
  if (!on) closeDrawer();
}
onSnapshot(
  doc(db, "settings", "ai"),
  (s) => {
    // מופיע רק כשהמנהלת הפעילה אותו וגם יש מפתח Gemini מאושר אחד לפחות
    enabled = s.exists() && s.data().enabled === true && s.data().ready !== false;
    setAvailable();
  },
  () => {
    enabled = false;
    setAvailable();
  },
);
onAuthStateChanged(auth, (u) => {
  user = u;
  setAvailable();
});

async function call(mode, input) {
  try {
    const res = await callGemini(user?.uid, mode, input);
    remaining = res?.remaining ?? remaining;
    updateQuota();
    return res;
  } catch (err) {
    if (err instanceof AiError) throw new Error(err.message);
    throw new Error("העוזר לא זמין כרגע. בדקי את החיבור ונסי שוב.");
  }
}

function updateQuota() {
  const el = $("aiQuota");
  if (el) el.textContent = remaining == null ? "" : `נשארו היום ${remaining} בקשות`;
}

/* ---------- מגירת העוזר ---------- */
function ensureDrawer() {
  if ($("aiDrawer")) return;
  const el = document.createElement("aside");
  el.id = "aiDrawer";
  el.className = "parking-drawer ai-drawer hidden";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "false");
  el.setAttribute("aria-labelledby", "aiTitle");
  el.innerHTML = `
    <div class="parking-header">
      <div>
        <span class="drawer-kicker">${icon("i-sparkles")} עוזר למידה</span>
        <h2 id="aiTitle">העוזר שלי</h2>
        <p class="subtitle">עזרה בסידור הזמן ובחומר. התשובות הן הצעה, ההחלטה שלך.</p>
      </div>
      <button class="btn btn-icon" id="btnCloseAi" aria-label="סגירת העוזר">${icon("i-x")}</button>
    </div>
    <div class="ai-tabs" role="tablist" aria-label="כלי העוזר">
      ${[
        ["plan", "מה ללמוד היום"],
        ["exam", "תוכנית למבחן"],
        ["ask", "שאלה על החומר"],
        ["cards", "כרטיסיות מחומר"],
      ]
        .map(([id, l]) => `<button type="button" role="tab" class="ai-tab" data-ai-tab="${id}" aria-selected="false">${l}</button>`)
        .join("")}
    </div>
    <div class="ai-body" id="aiBody" role="tabpanel"></div>
    <p class="ai-privacy">${icon("i-lock")} הטקסט נשלח לעיבוד בשירות AI חיצוני. לא לכתוב פרטים אישיים. <span id="aiQuota"></span></p>`;
  document.body.appendChild(el);
}

function openDrawer(which = tab) {
  if (!enabled || !user) return toast("העוזר לא זמין כרגע", "i-lock");
  ensureDrawer();
  lastFocus = document.activeElement;
  $("parkingDrawer")?.classList.add("hidden");
  $("inboxDrawer")?.classList.add("hidden");
  $("aiDrawer").classList.remove("hidden");
  setTab(which);
  updateQuota();
}
function closeDrawer() {
  if (!$("aiDrawer") || $("aiDrawer").classList.contains("hidden")) return;
  $("aiDrawer").classList.add("hidden");
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

function setTab(id) {
  tab = id;
  document.querySelectorAll("[data-ai-tab]").forEach((b) => {
    const on = b.dataset.aiTab === id;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  const body = $("aiBody");
  if (id === "plan") body.innerHTML = planIntro();
  if (id === "exam") {
    body.innerHTML = examForm();
    fillExam();
  }
  if (id === "ask") renderAsk();
  if (id === "cards") body.innerHTML = cardsForm();
  body.querySelector("textarea, button")?.focus();
}

const loading = (text) => `<div class="ai-loading" role="status"><span class="ai-spinner" aria-hidden="true"></span>${esc(text)}</div>`;
const errorBox = (msg) => `<div class="ai-error" role="alert">${esc(msg)}</div>`;

/* ---------- 1. סידור היום ---------- */
function openTasks() {
  const key = sp().planner.selectedKey();
  return { key, tasks: sp().planner.dayTasks(key).filter((t) => !t.done) };
}
function planIntro() {
  const { tasks } = openTasks();
  return `<div class="ai-card">
    <h3>מה ללמוד היום?</h3>
    <p class="subtitle">העוזר יציע במה להתחיל מתוך ${tasks.length} המשימות הפתוחות, באיזה סדר, כמה זמן לכל אחת, ומה הכי חשוב היום. מבחנים קרובים נלקחים בחשבון.</p>
    <label class="ai-label" for="aiHours">כמה שעות לימוד נשארו לך היום?</label>
    <input type="number" id="aiHours" min="0.5" max="14" step="0.5" value="3" class="ai-input-num" />
    <button type="button" class="btn btn-dark" data-ai="plan" ${tasks.length ? "" : "disabled"}>${icon("i-sparkles")} הצעה לסידור</button>
    ${tasks.length ? "" : '<p class="subtitle">אין משימות פתוחות ביום הזה. הוסיפי משימות ונסי שוב.</p>'}
  </div>
  <div id="aiPlanOut" aria-live="polite"></div>`;
}

async function runPlan() {
  const out = $("aiPlanOut");
  const { key, tasks } = openTasks();
  const events = (sp().getData().events || [])
    .map((e) => {
      const d = new Date(e.date + "T12:00:00");
      return { title: e.title, type: e.type, inDays: Math.round((d - new Date()) / 86400000) };
    })
    .filter((e) => e.inDays >= 0 && e.inDays <= 21)
    .sort((a, b) => a.inDays - b.inDays)
    .slice(0, 8);
  out.innerHTML = loading("העוזר חושב על הסדר הכי נוח…");
  try {
    const r = await call("plan_day", {
      tasks: tasks.map(({ id, title, category, steps, stepsDone }) => ({ id, title, category, steps, stepsDone })),
      events,
      time: new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }),
      hoursLeft: Number($("aiHours")?.value) || 3,
    });
    const byId = new Map(tasks.map((t) => [t.id, t]));
    out.innerHTML = `<div class="ai-card ai-result">
      <h3>ההצעה להיום</h3>
      <ol class="ai-order">${r.order
        .map(
          (o) => `<li class="${o.id === r.focusId ? "is-focus" : ""}">
            <b dir="auto">${esc(byId.get(o.id)?.title || "")}</b>
            <span class="ai-min">${o.minutes} דק׳${o.id === r.focusId ? " · המוקד המרכזי" : ""}</span>
            ${o.why ? `<small dir="auto">${esc(o.why)}</small>` : ""}
          </li>`,
        )
        .join("")}</ol>
      ${r.tips?.length ? `<ul class="ai-tips">${r.tips.map((t) => `<li dir="auto">${esc(t)}</li>`).join("")}</ul>` : ""}
      ${r.note ? `<p class="ai-note" dir="auto">${esc(r.note)}</p>` : ""}
      <div class="ai-actions">
        <button type="button" class="btn btn-dark" data-ai="apply-plan">החלת הסדר על המשימות</button>
        <button type="button" class="btn btn-ghost" data-ai="plan">הצעה אחרת</button>
      </div>
    </div>`;
    out.dataset.plan = JSON.stringify({ key, ids: r.order.map((o) => o.id), focusId: r.focusId });
    out.querySelector("h3")?.setAttribute("tabindex", "-1");
    out.querySelector("h3")?.focus();
  } catch (err) {
    out.innerHTML = errorBox(err.message);
  }
}

function applyPlan() {
  const p = JSON.parse($("aiPlanOut")?.dataset.plan || "null");
  if (!p) return;
  sp().planner.applyOrder(p.key, p.ids, p.focusId);
  sp().planner.commit();
  toast("המשימות סודרו לפי ההצעה", "i-check");
  closeDrawer();
}

/* ---------- תוכנית למבחן הקרוב ---------- */
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const dayLabel = (k) => {
  const d = new Date(`${k}T12:00:00`);
  return `יום ${DAY_NAMES[d.getDay()]}, ${d.getDate()}.${d.getMonth() + 1}`;
};
const LEVELS = { high: "מוקד", medium: "בינוני", low: "קל" };

function upcomingExams() {
  const today = keyOf(new Date());
  return (sp().getData().events || [])
    .filter((e) => sp().planner.isExam(e) && e.date && e.date > today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/* ---------- חומר שצורף למבחן (תכנון מבחן ← על מה החומר?) ---------- */
const examsWithMaterial = () => (sp().getData().events || []).filter((e) => sp().planner.isExam(e) && sp().planner.examMaterial(e.id));
function materialPicker(target) {
  const exams = examsWithMaterial();
  if (!exams.length) return "";
  return `<div class="ai-mat-pick"><span class="subtitle">חומר שצירפת:</span>
    ${exams.map((e) => `<button type="button" class="ai-chip" data-ai-mat="${esc(e.id)}" data-target="${target}">${esc(sp().planner.examName(e))}</button>`).join("")}</div>`;
}
// ממלא את הנושאים שנשארו ללמוד ומציין אם יש חומר מצורף
function fillExam() {
  const ev = upcomingExams()[Number($("aiExamPick")?.value)];
  const info = $("aiExamInfo");
  if (!info) return;
  info.textContent = "";
  if (!ev) return;
  const { learned, remaining } = sp().planner.planProgress(ev.id);
  const box = $("aiExamTopics");
  if (!box.value.trim() || box.dataset.auto === "1") {
    box.value = remaining.join("\n").slice(0, 6000);
    box.dataset.auto = "1";
  }
  const n = sp().planner.examMaterial(ev.id).length;
  info.textContent = [learned.length ? `${learned.length} נושאים שכבר למדת לא ברשימה.` : "", n ? "העוזר ישתמש גם בחומר שצירפת למבחן הזה." : ""].filter(Boolean).join(" ");
}

let examDocs = []; // קבצים שהועלו בטופס הזה
let examReading = false;
document.addEventListener("change", async (e) => {
  if (e.target.id !== "aiExamDocs") return;
  const files = [...e.target.files].slice(0, 5);
  e.target.value = "";
  const docs = examDocs;
  const errors = [];
  const say = (t) => $("aiExamDocsInfo") && ($("aiExamDocsInfo").textContent = t);
  examReading = true;
  say("קוראת את הקבצים…");
  for (const f of files) {
    try {
      const text = String((await sp().planner.readFile(f)) || "").trim();
      if (text) docs.push({ id: `${Date.now()}-${docs.length}`, kind: "file", name: f.name.slice(0, 80), url: "", text: text.slice(0, 6000) });
      else errors.push(`לא נמצא טקסט ב-${f.name}`);
    } catch (err) {
      errors.push(err.userMessage || err.message);
    }
  }
  examReading = false;
  say([docs.length ? `צורפו: ${docs.map((d) => d.name).join(", ")}` : "", ...errors].filter(Boolean).join(" · "));
});

function examForm() {
  examDocs = [];
  const exams = upcomingExams();
  const inDays = (k) => Math.round((new Date(`${k}T12:00:00`) - new Date(`${keyOf(new Date())}T12:00:00`)) / 86400000);
  return `<div class="ai-card">
    <h3>תוכנית למבחן</h3>
    <p class="subtitle">בוחרים מבחן, מדביקים את רשימת הנושאים, והעוזר ממקד את החומר ובונה תוכנית: כמה ללמוד כל פעם ומה בדיוק בכל יום.</p>
    <label class="ai-label" for="aiExamPick">המבחן</label>
    <select id="aiExamPick" class="event-field">
      ${exams.map((e, i) => `<option value="${i}">${esc(e.title)} · ${esc(dayLabel(e.date))} (בעוד ${inDays(e.date)} ימים)${i === 0 ? " · הכי קרוב" : ""}</option>`).join("")}
      <option value="other">מבחן אחר…</option>
    </select>
    <div id="aiExamOther" class="ai-row" ${exams.length ? "hidden" : ""}>
      <input type="text" id="aiExamName" class="event-field" maxlength="80" placeholder="שם המבחן" aria-label="שם המבחן" />
      <input type="date" id="aiExamDate" class="event-field" min="${keyOf(new Date(Date.now() + 86400000))}" aria-label="תאריך המבחן" />
    </div>
    <p class="subtitle" id="aiExamInfo"></p>
    <label class="ai-label" for="aiExamTopics">רשימת הנושאים ללמידה</label>
    <textarea id="aiExamTopics" class="feedback-box" rows="7" maxlength="6000" placeholder="הדביקי כאן את הנושאים או הפרקים, אחד בכל שורה (אפשר גם להעתיק מהמורה)"></textarea>
    <label class="ai-label" for="aiExamDocs">מיקוד מהמורה, דוגמת מבחן או תרגילים (PDF, תמונה, Word, טקסט)</label>
    <input type="file" id="aiExamDocs" multiple accept=".txt,.md,.csv,.docx,.pdf,image/png,image/jpeg,image/webp" />
    <p class="subtitle" id="aiExamDocsInfo" role="status"></p>
    <div class="ai-row">
      <label class="ai-label" for="aiExamMin">כמה דקות ללמוד ביום?</label>
      <input type="number" id="aiExamMin" class="ai-input-num" min="15" max="480" step="15" value="60" />
    </div>
    <label class="ai-label"><input type="checkbox" id="aiExamAuto" checked /> לתת לעוזר לקבוע לבד כמה זמן ביום (לפי כמות החומר)</label>
    <label class="ai-label"><input type="checkbox" id="aiExamSat" checked /> בלי שבת</label>
    <label class="ai-label" for="aiExamNotes">הוראות לעוזר (לא חובה)</label>
    <textarea id="aiExamNotes" class="feedback-box" rows="3" maxlength="1500" placeholder="למשל: זו תבנית התרגילים של המורה, תסדר לי איך ללמוד לפיה. שברים קשים לי."></textarea>
    <button type="button" class="btn btn-dark" data-ai="exam-plan">${icon("i-sparkles")} בניית תוכנית</button>
  </div>
  <div id="aiExamOut" aria-live="polite"></div>`;
}

let examDraft = null;
async function runExam() {
  const out = $("aiExamOut");
  const exams = upcomingExams();
  const pick = $("aiExamPick").value;
  let name;
  let date;
  let eventId = null;
  if (pick === "other") {
    name = $("aiExamName").value.trim();
    date = $("aiExamDate").value;
  } else {
    const ev = exams[Number(pick)];
    name = ev ? sp().planner.examName(ev) : "";
    date = ev?.date || "";
    eventId = ev?.id || null;
  }
  const topics = $("aiExamTopics").value.trim();
  let perDay = Math.max(15, Math.min(480, Number($("aiExamMin").value) || 60));
  const noSat = $("aiExamSat").checked;
  const todayKey = keyOf(new Date());
  if (!name) return (out.innerHTML = errorBox("כתבי שם למבחן."));
  if (!date || date <= todayKey) return (out.innerHTML = errorBox("תאריך המבחן צריך להיות בעתיד."));
  if (examReading) return (out.innerHTML = errorBox("הקבצים עדיין נקראים. לחצי שוב בעוד רגע."));
  if (topics.length < 6 && !examDocs.length) return (out.innerHTML = errorBox("כתבי נושאים או צרפי את המיקוד."));
  const material = [...examDocs.map((d) => `[${d.name}]\n${d.text}`), eventId ? sp().planner.examMaterial(eventId) : ""].filter(Boolean).join("\n\n").slice(0, 12000);
  const days = [];
  for (let d = new Date(`${todayKey}T12:00:00`); keyOf(d) < date && days.length < 45; d.setDate(d.getDate() + 1)) {
    if (noSat && d.getDay() === 6) continue;
    days.push({ date: keyOf(d), minutes: perDay });
  }
  if (!days.length) return (out.innerHTML = errorBox("אין ימי לימוד עד המבחן. בחרי תאריך מאוחר יותר או בטלי את \"בלי שבת\"."));
  if ($("aiExamAuto")?.checked) {
    // זמן אוטומטי: לפי כמות הנושאים והימים הפנויים
    const n = Math.max(topics.split(/\r?\n/).filter((t) => t.trim()).length, Math.ceil((topics.length + material.length) / 400));
    perDay = sp().planner.autoDailyMinutes(n, days.length);
    days.forEach((d) => (d.minutes = perDay));
  }
  out.innerHTML = loading("בונה תוכנית לימוד, זה לוקח כחצי דקה…");
  try {
    const r = await call("exam_plan", { examName: name, examDate: date, topics, days, notes: $("aiExamNotes").value.trim(), material });
    examDraft = { name, date, plan: r.days, eventId, noSat, docs: [...examDocs] };
    out.innerHTML = `<div class="ai-card ai-result">
      <h3 tabindex="-1">התוכנית למבחן ${esc(name)}</h3>
      ${r.summary ? `<p class="ai-note" dir="auto">${esc(r.summary)}</p>` : ""}
      ${
        r.priorities.length
          ? `<h4>על מה למקד</h4><ul class="ai-tips">${r.priorities
              .map((p) => `<li dir="auto"><b>${esc(p.topic)}</b> <span class="ai-min">${LEVELS[p.level]}</span>${p.why ? `<small>${esc(p.why)}</small>` : ""}</li>`)
              .join("")}</ul>`
          : ""
      }
      <h4>מה בכל יום</h4>
      <ol class="ai-order">${r.days
        .map(
          (d) => `<li class="${d.review ? "is-focus" : ""}"><b>${esc(dayLabel(d.date))}${d.review ? " · חזרה" : ""}</b>
            ${d.sessions.map((s) => `<small dir="auto">${s.minutes} דק׳ · ${esc(s.topic)}${s.how ? `: ${esc(s.how)}` : ""}</small>`).join("")}</li>`,
        )
        .join("")}</ol>
      ${r.tips?.length ? `<ul class="ai-tips">${r.tips.map((t) => `<li dir="auto">${esc(t)}</li>`).join("")}</ul>` : ""}
      <div class="ai-actions">
        <button type="button" class="btn btn-dark" data-ai="exam-save">שמירה למשימות שלי</button>
        <button type="button" class="btn btn-ghost" data-ai="exam-plan">תוכנית אחרת</button>
      </div>
    </div>`;
    out.querySelector("h3")?.focus();
  } catch (err) {
    out.innerHTML = errorBox(err.message);
  }
}

function saveExam() {
  if (!examDraft) return;
  const { name, plan, date, eventId, noSat, docs } = examDraft;
  // הפרקים הם היחידות שהעוזר קבע. נושא שנמשך כמה ימים נשמר כחלקים, כדי שחלוקה מחדש לא תאחד אותם
  const learned = eventId ? sp().planner.planProgress(eventId).learned : [];
  const count = new Map();
  const chapterMinutes = [];
  const days = plan.map((d) => {
    const sessions = d.sessions.map((s) => {
      if (d.review) return { ...s, ch: s.topic };
      const n = (count.get(s.topic) || 0) + 1;
      count.set(s.topic, n);
      const ch = n > 1 ? `${s.topic} (חלק ${n})` : s.topic;
      chapterMinutes.push({ title: ch, minutes: s.minutes });
      return { ...s, ch };
    });
    const minutes = sessions.reduce((t, s) => t + s.minutes, 0);
    return {
      key: d.date,
      review: d.review,
      chapters: d.review ? [] : sessions.map((s) => s.ch),
      minutes,
      title: `${d.review ? "חזרה" : "לימוד"} למבחן ${name} (${minutes} דק׳)`,
      subtasks: sessions.map((s) => ({ title: `${s.minutes} דק׳ · ${s.ch}${s.how ? `: ${s.how}` : ""}`, ch: s.ch })),
    };
  });
  sp().planner.storeStudyPlan({
    eventId,
    name,
    date,
    plan: {
      chapters: [...new Set([...learned, ...chapterMinutes.map((c) => c.title)])],
      chapterMinutes,
      noSaturday: noSat,
      ...(docs.length ? { materials: [...sp().planner.materials(eventId), ...docs] } : {}),
    },
    days,
  });
  examDraft = null;
  toast(`נוספו ${plan.length} ימי לימוד למשימות`, "i-check");
  closeDrawer();
}

/* ---------- 2. פירוק משימה לצעדים ---------- */
function ensureModal() {
  if ($("aiModal")) return;
  const el = document.createElement("div");
  el.className = "modal-backdrop hidden";
  el.id = "aiModal";
  el.innerHTML = `<div class="modal-card ai-modal-card" role="dialog" aria-modal="true" aria-labelledby="aiModalTitle">
    <div class="modal-header">
      <div><span class="drawer-kicker">${icon("i-sparkles")} עוזר למידה</span><h2 id="aiModalTitle">איך הכי קל להתקדם?</h2></div>
      <button type="button" class="btn btn-icon" data-ai="close-modal" aria-label="סגירה">${icon("i-x")}</button>
    </div>
    <div id="aiModalBody" aria-live="polite"></div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener("mousedown", (e) => e.target === el && closeModal());
}
function closeModal() {
  $("aiModal")?.classList.add("hidden");
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

async function runBreakdown(taskId) {
  if (!enabled || !user) return;
  const key = sp().planner.selectedKey();
  const task = sp().planner.dayTasks(key).find((t) => t.id === taskId);
  if (!task) return;
  lastFocus = document.activeElement;
  ensureModal();
  const body = $("aiModalBody");
  $("aiModal").classList.remove("hidden");
  body.innerHTML = `<p class="ai-task-name" dir="auto">${esc(task.title)}</p>${loading("חושבת איך הכי קל להתקדם…")}`;
  try {
    const r = await call("breakdown", {
      title: task.title,
      category: task.category,
      existing: task.subtasks,
      material: task.examPlanId ? sp().planner.examMaterial(task.examPlanId) : "",
    });
    body.innerHTML = `<p class="ai-task-name" dir="auto">${esc(task.title)}</p>
      <fieldset class="ai-steps"><legend class="sr-only">צעדים מוצעים</legend>
        ${r.steps
          .map(
            (s, i) => `<label class="ai-step ${i === r.easiest ? "is-easiest" : ""}"><input type="checkbox" checked data-step="${i}" /><span dir="auto">${esc(s)}${
              i === r.easiest ? ' <em class="ai-easy-tag">הכי קל להתחיל כאן</em>' : ""
            }</span></label>`,
          )
          .join("")}
      </fieldset>
      ${r.tip ? `<p class="ai-note" dir="auto">${icon("i-sparkles")} ${esc(r.tip)}</p>` : ""}
      <div class="ai-actions">
        <button type="button" class="btn btn-dark" data-ai="add-steps">הוספת הצעדים המסומנים</button>
        <button type="button" class="btn btn-ghost" data-ai="close-modal">ביטול</button>
      </div>`;
    body.dataset.task = JSON.stringify({ key, taskId, steps: r.steps });
    body.querySelector("input")?.focus();
  } catch (err) {
    body.innerHTML = `<p class="ai-task-name" dir="auto">${esc(task.title)}</p>${errorBox(err.message)}`;
  }
}

function addSteps() {
  const body = $("aiModalBody");
  const d = JSON.parse(body.dataset.task || "null");
  if (!d) return;
  const chosen = [...body.querySelectorAll("[data-step]:checked")].map((c) => d.steps[Number(c.dataset.step)]);
  const n = sp().planner.addSubtasks(d.key, d.taskId, chosen);
  sp().planner.commit();
  closeModal();
  toast(n ? `נוספו ${n} צעדים קטנים` : "לא נוספו צעדים חדשים", "i-check");
}

/* ---------- 3. שאלה על החומר ---------- */
function renderAsk() {
  const body = $("aiBody");
  body.innerHTML = `
    <div class="ai-chat" id="aiChat" aria-live="polite">${
      chat.length
        ? chat
            .map((m) =>
              m.role === "user"
                ? `<div class="ai-msg ai-user" dir="auto">${esc(m.text)}</div>`
                : `<div class="ai-msg ai-bot msg-content">${renderMessage(m.text)}</div>`,
            )
            .join("")
        : `<div class="ai-empty">
            <p>אפשר לשאול על כל חומר שלומדים: הסבר, סיכום, דוגמה, או שאלות לתרגול.</p>
            <div class="ai-chips">
              ${["הסבירי לי בפשטות", "סכמי לי בנקודות", "תני לי 3 שאלות לתרגול", "מה הכי חשוב לזכור?"]
                .map((q) => `<button type="button" class="ai-chip" data-ai-q="${esc(q)}">${esc(q)}</button>`)
                .join("")}
            </div>
          </div>`
    }</div>
    <details class="ai-material" ${$("aiMaterial")?.value ? "open" : ""}>
      <summary>על איזה חומר? (לא חובה)</summary>
      ${materialPicker("aiMaterial")}
      <textarea id="aiMaterial" class="feedback-box" rows="5" maxlength="12000" placeholder="הדביקי כאן קטע מהסיכום או מהספר, והעוזר יענה לפיו"></textarea>
    </details>
    <form class="ai-ask-form" id="aiAskForm">
      <textarea id="aiQuestion" class="chat-input" rows="1" maxlength="1500" placeholder="מה רצית לשאול?" aria-label="השאלה שלך"></textarea>
      <button class="btn btn-dark" type="submit" aria-label="שליחה">${icon("i-send")}</button>
    </form>
    ${chat.length ? '<button type="button" class="gate-link ai-clear" data-ai="clear">שיחה חדשה</button>' : ""}`;
  const c = $("aiChat");
  c.scrollTop = c.scrollHeight;
}

let savedMaterial = "";
async function ask(q) {
  q = String(q || "").trim();
  if (!q) return;
  const material = $("aiMaterial")?.value || savedMaterial;
  savedMaterial = material;
  chat.push({ role: "user", text: q });
  renderAsk();
  if (material) {
    $("aiMaterial").value = material;
    $("aiMaterial").closest("details").open = true;
  }
  $("aiChat").insertAdjacentHTML("beforeend", loading("העוזר כותב תשובה…"));
  $("aiChat").scrollTop = $("aiChat").scrollHeight;
  try {
    const r = await call("ask", { question: q, material, history: chat.slice(-7, -1) });
    chat.push({ role: "assistant", text: r.text || "לא התקבלה תשובה." });
  } catch (err) {
    chat.push({ role: "assistant", text: `> ${err.message}` });
  }
  chat = chat.slice(-20);
  renderAsk();
  if (savedMaterial) $("aiMaterial").value = savedMaterial;
  $("aiQuestion")?.focus();
}

/* ---------- 4. כרטיסיות מחומר ---------- */
function cardsForm() {
  const decks = window.__cards?.decks() || [];
  return `<div class="ai-card">
    <h3>כרטיסיות חזרה מחומר</h3>
    <p class="subtitle">מדביקים סיכום או קטע, והעוזר מכין ממנו שאלות ותשובות קצרות לחזרה.</p>
    <label class="ai-label" for="aiCardsMat">החומר</label>
    ${materialPicker("aiCardsMat")}
    <textarea id="aiCardsMat" class="feedback-box" rows="6" maxlength="12000" placeholder="הדביקי כאן את החומר"></textarea>
    <div class="ai-row">
      <label class="ai-label" for="aiCardsCount">כמה כרטיסים?</label>
      <input type="number" id="aiCardsCount" class="ai-input-num" min="3" max="20" value="8" />
    </div>
    <label class="ai-label" for="aiCardsDeck">להוסיף לחפיסה</label>
    <select id="aiCardsDeck" class="event-field">
      <option value="">חפיסה חדשה</option>
      ${decks.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} (${d.count})</option>`).join("")}
    </select>
    <button type="button" class="btn btn-dark" data-ai="make-cards">${icon("i-sparkles")} יצירת כרטיסיות</button>
  </div>
  <div id="aiCardsOut" aria-live="polite"></div>`;
}

async function makeCards() {
  const out = $("aiCardsOut");
  const material = $("aiCardsMat").value.trim();
  if (material.length < 30) return (out.innerHTML = errorBox("הדביקי קצת יותר חומר (לפחות כמה משפטים)."));
  out.innerHTML = loading("מכינה כרטיסיות…");
  try {
    const r = await call("flashcards", { material, count: Number($("aiCardsCount").value) || 8 });
    out.innerHTML = `<div class="ai-card ai-result">
      <h3 tabindex="-1">${r.cards.length} כרטיסים מוכנים</h3>
      <fieldset class="ai-steps"><legend class="sr-only">כרטיסים מוצעים</legend>
      ${r.cards
        .map(
          (c, i) => `<label class="ai-step ai-cardrow"><input type="checkbox" checked data-card="${i}" />
            <span><b dir="auto">${esc(c.front)}</b><small dir="auto">${esc(c.back)}</small></span></label>`,
        )
        .join("")}</fieldset>
      <div class="ai-actions"><button type="button" class="btn btn-dark" data-ai="save-cards">הוספת המסומנים לחפיסה</button></div>
    </div>`;
    out.dataset.cards = JSON.stringify(r.cards);
    out.querySelector("h3")?.focus();
  } catch (err) {
    out.innerHTML = errorBox(err.message);
  }
}

function saveCards() {
  const out = $("aiCardsOut");
  const cards = JSON.parse(out.dataset.cards || "[]");
  const chosen = [...out.querySelectorAll("[data-card]:checked")].map((c) => cards[Number(c.dataset.card)]);
  if (!chosen.length || !window.__cards) return;
  const deckId = $("aiCardsDeck").value;
  const firstLine = $("aiCardsMat").value.trim().split("\n")[0].slice(0, 40);
  const r = window.__cards.add(deckId, deckId ? "" : `מהעוזר: ${firstLine || "חומר"}`, chosen.map((c) => [c.front, c.back]));
  toast(`נוספו ${r.n} כרטיסים לחפיסה "${r.name}"`, "i-book");
  out.innerHTML = `<div class="ai-card"><p>נוספו ${r.n} כרטיסים לחפיסה <b>${esc(r.name)}</b>.</p>
    <button type="button" class="btn btn-ghost" data-ai="goto-cards">מעבר לכרטיסיות</button></div>`;
}

/* ---------- אירועים ---------- */
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-ai], [data-ai-tab], [data-ai-q], [data-ai-mat], [data-action='ai-breakdown'], #btnOpenAi, #btnAiPlanDay, #btnCloseAi");
  if (!t) return;
  if (t.id === "btnOpenAi") return openDrawer();
  if (t.id === "btnAiPlanDay") return openDrawer("plan");
  if (t.id === "btnCloseAi") return closeDrawer();
  if (t.dataset.action === "ai-breakdown") return runBreakdown(t.dataset.id);
  if (t.dataset.aiTab) return setTab(t.dataset.aiTab);
  if (t.dataset.aiQ) return ask(t.dataset.aiQ);
  if (t.dataset.aiMat) {
    $(t.dataset.target).value = sp().planner.examMaterial(t.dataset.aiMat);
    return toast("החומר נטען. אפשר לשאול עליו", "i-book");
  }
  const a = t.dataset.ai;
  if (a === "plan") runPlan();
  else if (a === "apply-plan") applyPlan();
  else if (a === "exam-plan") runExam();
  else if (a === "exam-save") saveExam();
  else if (a === "add-steps") addSteps();
  else if (a === "close-modal") closeModal();
  else if (a === "make-cards") makeCards();
  else if (a === "save-cards") saveCards();
  else if (a === "clear") {
    chat = [];
    savedMaterial = "";
    renderAsk();
  } else if (a === "goto-cards") {
    closeDrawer();
    sp().switchView("cards");
  }
});
document.addEventListener("change", (e) => {
  if (e.target?.id === "aiExamPick") {
    $("aiExamOther").hidden = e.target.value !== "other";
    fillExam();
  }
  if (e.target?.id === "aiExamFile" && e.target.files?.[0]) {
    const f = e.target.files[0];
    if (f.size > 200000) return toast("הקובץ גדול מדי (עד 200KB)", "i-lock");
    const rd = new FileReader();
    rd.onload = () => {
      $("aiExamTopics").value = String(rd.result || "").slice(0, 6000);
    };
    rd.readAsText(f);
  }
});
document.addEventListener("submit", (e) => {
  if (e.target?.id !== "aiAskForm") return;
  e.preventDefault();
  const q = $("aiQuestion").value;
  $("aiQuestion").value = "";
  ask(q);
});
document.addEventListener("keydown", (e) => {
  if (e.target?.id === "aiQuestion" && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("aiAskForm").requestSubmit();
  }
  if (e.target?.id === "aiExamTopics") e.target.dataset.auto = "0";
  if (e.key === "Escape") {
    if ($("aiModal") && !$("aiModal").classList.contains("hidden")) closeModal();
    else closeDrawer();
  }
});

window.__ai = { open: openDrawer, breakdown: runBreakdown, call, available: () => enabled && Boolean(user) };
