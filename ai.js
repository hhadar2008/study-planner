import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { renderMessage, escapeHtml as esc } from "./msgformat.js";
import { callGemini, AiError } from "./gemini-client.js";
import { readAttachment, MAX_TOTAL } from "./ai-files.js";

/* ==================== עוזר הלמידה (AI) ====================
   כלי העוזר פונים ל-Gemini דרך gemini-client.js; חיפוש חי מתבצע דרך Cloudflare Worker:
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
let webSearchEnabled = false;
let webSearchWorkerUrl = "";
let user = null;
let remaining = null;
let tab = "plan";
let chat = []; // [{role:"user"|"assistant", text}]
let lastFocus = null;
let commandMessages = [
  { role: "assistant", text: "שלום. אני עוזרת הלמידה של מתכנן הלימודים. אפשר להיעזר בי בתכנון משימות ומבחנים, בהבנת חומר לימוד ובחיפוש מידע עדכני. כשנדרש שינוי ביומן, אציג אותו לאישור לפני השמירה." },
];
let commandPending = null;
let commandBusy = false;
let commandFiles = []; // [{name, size, part}]
let commandReading = false;


/* ---------- זמינות ---------- */
function setAvailable() {
  const on = enabled && Boolean(user);
  document.documentElement.classList.toggle("ai-on", on);
  if (!on) {
    closeDrawer();
    commandPending = null;
    closeCommandWidget();
  }
}
onSnapshot(
  doc(db, "settings", "ai"),
  (s) => {
    // מופיע רק כשהמנהלת הפעילה אותו וגם יש מפתח Gemini מאושר אחד לפחות
    enabled = s.exists() && s.data().enabled === true && s.data().ready !== false;
    webSearchEnabled = s.exists() && s.data().webSearchEnabled === true;
    webSearchWorkerUrl = s.exists() ? String(s.data().webSearchWorkerUrl || "").trim() : "";
    setAvailable();
  },
  () => {
    enabled = false;
    webSearchEnabled = false;
    webSearchWorkerUrl = "";
    setAvailable();
  },
);
onAuthStateChanged(auth, (u) => {
  if (user?.uid !== u?.uid) {
    commandPending = null;
    commandFiles = [];
    commandMessages = [
      { role: "assistant", text: "שלום. אני עוזרת הלמידה של מתכנן הלימודים. אפשר להיעזר בי בתכנון משימות ומבחנים, בהבנת חומר לימוד ובחיפוש מידע עדכני." },
    ];
    closeCommandWidget();
  }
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
async function callWebChat(message, history) {
  if (!webSearchWorkerUrl) throw new Error("חיפוש האינטרנט עדיין לא חובר. הגדירי את כתובת שירות החיפוש בלוח הניהול.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  let response;
  try {
    response = await fetch(webSearchWorkerUrl, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: String(message || "").slice(0, 500) }),
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("החיפוש ארך זמן רב מדי. נסי שוב בעוד רגע.");
    }
    throw new Error("לא הצלחתי להתחבר לשירות החיפוש. בדקי את החיבור ונסי שוב.");
  } finally {
    clearTimeout(timeout);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || "שירות החיפוש לא זמין כרגע. נסי שוב מאוחר יותר.");
  const results = Array.isArray(payload.results) ? payload.results : [];
  if (!results.length) throw new Error(payload?.error || "לא נמצאו תוצאות מתאימות לשאלה.");
  const answer = await call("web_chat", { message, history, results });
  return {
    ...answer,
    sources: Array.isArray(answer.sources) ? answer.sources : results.map((r) => ({ title: r.title || r.url, url: r.url, published_date: r.published_date || "" })),
  };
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
  if (id === "exam") return goToExamPlan();
  tab = id;
  document.querySelectorAll("[data-ai-tab]").forEach((b) => {
    const on = b.dataset.aiTab === id;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  const body = $("aiBody");
  if (id === "plan") body.innerHTML = planIntro();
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
// תוכנית למבחן נבנית במסך "תכנון לקראת מבחן": שם כל הקבצים, ההוראות והעריכה במקום אחד
function goToExamPlan() {
  closeDrawer();
  sp().planner.openPlan(upcomingExams()[0]?.id || null);
  const box = $("examMaterialBox");
  if (box) box.open = true;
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
  if (e.key === "Escape") {
    if ($("aiModal") && !$("aiModal").classList.contains("hidden")) closeModal();
    else closeDrawer();
  }
});


/* ==================== חלונית פקודות AI צפה ==================== */
function ensureCommandWidget() {
  if ($("aiCommandWidget")) return;
  const host = document.createElement("div");
  host.id = "aiCommandWidget";
  host.innerHTML =
    '<button type="button" id="aiCommandLauncher" class="ai-command-launcher" aria-label="פתיחת עוזרת הפקודות" aria-expanded="false" title="עוזרת AI">' +
      icon("i-sparkles") + '<span>AI</span>' +
    '</button>' +
    '<section id="aiCommandPanel" class="ai-command-panel hidden" role="dialog" aria-modal="false" aria-labelledby="aiCommandTitle">' +
      '<header class="ai-command-head"><div><span class="drawer-kicker">' + icon("i-sparkles") + ' עוזרת למידה</span><h2 id="aiCommandTitle">במה אפשר לסייע?</h2></div>' +
      '<button type="button" id="aiCommandClose" class="btn btn-icon" aria-label="סגירה">' + icon("i-x") + '</button></header>' +
      '<p class="ai-command-subtitle">אפשר לקבל סיוע לימודי, לתכנן משימות ומבחנים, ולברר מידע עדכני ממקורות ברשת.</p>' +
      '<div id="aiCommandMessages" class="ai-command-messages" aria-live="polite"></div>' +
      '<div id="aiCommandPending" class="ai-command-pending hidden"></div>' +
      '<div id="aiCommandFiles" class="ai-chips"></div>' +
      '<form id="aiCommandForm" class="ai-command-form"><input type="file" id="aiCommandFile" multiple hidden />' +
      '<button type="button" id="aiCommandAttach" class="btn btn-ghost" aria-label="צירוף קובץ" title="צירוף קובץ">📎</button><textarea id="aiCommandInput" rows="1" maxlength="1500" placeholder="כתבי שאלה או בקשה לתכנון לימודים..." aria-label="כתיבת פקודה לעוזרת"></textarea>' +
      '<button type="submit" class="btn btn-dark" aria-label="שליחה">' + icon("i-send") + '</button></form>' +
      '<p class="ai-command-privacy">' + icon("i-lock") + ' ההודעות, יחד עם היומן, המשימות והחומר למבחנים, נשלחים לשירות AI (Gemini). כשצריך מידע חיצוני נשלחת שאילתה לשירות חיפוש (Tavily). אל תכתבי פרטים אישיים או רגישים. לפני שינוי באתר תוצג הפעולה לאישור.</p>' +
    '</section>';
  document.body.appendChild(host);

  $("aiCommandLauncher").addEventListener("click", () => {
    const panel = $("aiCommandPanel");
    const open = panel.classList.toggle("hidden") === false;
    $("aiCommandLauncher").setAttribute("aria-expanded", String(open));
    if (open) $("aiCommandInput").focus();
  });
  $("aiCommandClose").addEventListener("click", closeCommandWidget);
  $("aiCommandAttach").addEventListener("click", () => $("aiCommandFile").click());
  $("aiCommandFile").addEventListener("change", (e) => {
    addFiles([...e.target.files]);
    e.target.value = "";
  });
  $("aiCommandFiles").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-file]");
    if (!chip || commandBusy) return;
    commandFiles.splice(Number(chip.dataset.file), 1);
    renderCommandWidget();
  });
  // גרירת קבצים לחלונית
  $("aiCommandPanel").addEventListener("dragover", (e) => e.preventDefault());
  $("aiCommandPanel").addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    addFiles([...(e.dataTransfer?.files || [])]);
  });
  $("aiCommandForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("aiCommandInput");
    const value = input.value.trim();
    if (!value || commandBusy || commandReading) return;
    input.value = "";
    sendCommand(value);
  });
  $("aiCommandInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("aiCommandForm").requestSubmit();
    }
  });
  $("aiCommandPending").addEventListener("click", (e) => {
    if (e.target.closest("[data-command-confirm]")) applyCommand();
    if (e.target.closest("[data-command-cancel]")) {
      commandPending = null;
      commandMessages.push({ role: "assistant", text: "ביטלתי. שום שינוי לא נשמר." });
      renderCommandWidget();
    }
  });
  renderCommandWidget();
}

async function addFiles(list) {
  if (!list.length || commandReading || commandBusy) return;
  commandReading = true;
  renderCommandWidget();
  for (const file of list) {
    try {
      const total = commandFiles.reduce((n, f) => n + f.size, 0);
      if (commandFiles.length >= 5 || total + file.size > MAX_TOTAL) {
        throw new Error(`${file.name}: אפשר לצרף עד 5 קבצים, ועד 14MB ביחד.`);
      }
      commandFiles.push(await readAttachment(file));
    } catch (err) {
      commandMessages.push({ role: "assistant", text: err.message });
    }
  }
  commandReading = false;
  renderCommandWidget();
}

function closeCommandWidget() {
  $("aiCommandPanel")?.classList.add("hidden");
  $("aiCommandLauncher")?.setAttribute("aria-expanded", "false");
}

function commandDateLabel(key) {
  const d = new Date(key + "T12:00:00");
  return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString("he-IL", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
    timeZone: "Asia/Jerusalem",
  });
}

function commandActionSummary(action) {
  if (!action) return "";
  if (action.type === "create_exam_plan") {
    const material = action.chapters && action.chapters.length
      ? action.chapters.join(" · ")
      : String(action.chapterCount) + " פרקים";
    return '<strong>מבחן: ' + esc(action.examName) + '</strong>' +
      '<span>תאריך: ' + esc(commandDateLabel(action.date)) + '</span>' +
      '<span>חומר: ' + esc(material) + '</span>' +
      '<span>' + (action.noSaturday ? "ללא לימוד בשבת" : "כולל שבת") + ' · ' + action.reviewDays + ' ימי חזרה</span>';
  }
  if (action.type === "create_event") {
    return '<strong>הוספת אירוע ליומן: ' + esc(action.title) + '</strong>' +
      '<span>תאריך: ' + esc(commandDateLabel(action.date)) + '</span>' +
      '<span>תזכורת: ' + action.remind + ' ימים לפני</span>';
  }
  if (action.type === "add_tasks") {
    return '<strong>' + action.tasks.length + ' משימות לפי ימים</strong>' +
      '<div style="max-height:180px;overflow:auto">' + action.tasks.map((t) =>
        '<span style="display:block">' + esc(commandDateLabel(t.date)) + ': ' + esc(t.title) + '</span>').join("") + '</div>';
  }
  if (action.type === "add_task") {
    return '<strong>משימה חדשה: ' + esc(action.title) + '</strong>' +
      '<span>תאריך: ' + esc(commandDateLabel(action.date)) + '</span>' +
      (action.subtasks && action.subtasks.length ? '<span>צעדים: ' + esc(action.subtasks.join(" · ")) + '</span>' : '');
  }
  return "";
}

function renderCommandWidget() {
  const box = $("aiCommandMessages");
  if (!box) return;
  box.innerHTML = commandMessages.map((m) => {
    const message = '<div class="ai-command-message ' + (m.role === "user" ? "is-user" : "is-assistant") +
      '" dir="auto">' + esc(m.text).split(String.fromCharCode(10)).join("<br>") + '</div>';
    const sources = Array.isArray(m.sources) && m.sources.length
      ? '<div class="ai-command-sources"><span>מקורות:</span>' + m.sources.map((s) =>
          '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title || s.url) + '</a>' +
          (s.published_date ? '<small>פורסם: ' + esc(s.published_date) + '</small>' : '')
        ).join("") + '</div>'
      : "";
    // חיפוש חי נעשה דרך Tavily; מקורות מוצגים בקישורים עם תאריך פרסום אם התקבל.
    const suggestions = typeof m.searchSuggestions === "string" && m.searchSuggestions
      ? '<div class="ai-command-search-suggestions">' + m.searchSuggestions + '</div>'
      : "";
    return '<div class="ai-command-entry">' + message + sources + suggestions + '</div>';
  }).join("") + (commandBusy ? loading("בודקת את הבקשה ומחפשת מידע עדכני כשצריך...") : "");
  box.scrollTop = box.scrollHeight;

  const pending = $("aiCommandPending");
  if (pending) {
    pending.classList.toggle("hidden", !commandPending);
    pending.innerHTML = commandPending
      ? '<div class="ai-command-preview">' + commandActionSummary(commandPending) +
        '<div class="ai-command-actions"><button type="button" class="btn btn-dark" data-command-confirm>אישור וביצוע</button>' +
        '<button type="button" class="btn btn-ghost" data-command-cancel>ביטול</button></div></div>'
      : "";
  }
  const send = $("aiCommandForm")?.querySelector('button[type="submit"]');
  if (send) send.disabled = commandBusy || commandReading;
  const files = $("aiCommandFiles");
  if (files) {
    files.innerHTML = commandFiles
      .map((f, i) => '<button type="button" class="ai-chip" data-file="' + i + '" title="הסרה" dir="auto">' + esc(f.name) + ' ✕</button>')
      .join("") + (commandReading ? loading("קוראת את הקובץ...") : "");
  }
}

// תמונת מצב של הנתונים האמיתיים מהאתר: יומן, משימות, תוכניות למבחן וחומר
function commandContext() {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const shift = (n) => {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const data = sp()?.getData?.() || {};
  const planner = sp()?.planner;
  const selectedDay = planner?.selectedKey?.() || today;

  const upcoming = (data.events || [])
    .filter((e) => e.date && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const events = upcoming.slice(0, 40).map((e) => ({ title: e.title, type: e.type, date: e.date }));

  // משימות: שבועיים אחורה (רק מה שלא הושלם) ושלושה שבועות קדימה
  const keys = new Set(Object.keys(data.days || {}).filter((k) => k >= shift(-14) && k <= shift(21)));
  if (data.days?.[selectedDay]) keys.add(selectedDay);
  const all = [...keys].sort().flatMap((date) =>
    (planner?.dayTasks?.(date) || [])
      .filter((t) => date >= today || date === selectedDay || !t.done)
      .map((t) => ({ date, title: t.title, category: t.category, done: t.done, steps: t.steps, stepsDone: t.stepsDone })),
  );
  // אם יש יותר מדי, היום והעתיד קודמים למשימות ישנות
  const current = all.filter((t) => t.date >= today || t.date === selectedDay);
  const overdue = all.filter((t) => t.date < today && t.date !== selectedDay).slice(-20);
  const tasks = [...overdue, ...current.slice(0, 100)];

  let materialLeft = 9000;
  const exams = upcoming.filter((e) => planner?.isExam?.(e)).slice(0, 6).map((e) => {
    const progress = planner.planProgress?.(e.id) || {};
    const material = String(planner.examMaterial?.(e.id) || "").slice(0, Math.min(3000, materialLeft));
    materialLeft -= material.length;
    return {
      name: planner.examName(e),
      date: e.date,
      chapters: e.plan?.chapters || [],
      learned: progress.learned || [],
      remaining: progress.remaining || [],
      material,
    };
  });
  // לוח תאריכים לועזי-עברי, כדי שאפשר יהיה להבין "כ״ד בשבט"
  const heb = new Intl.DateTimeFormat("he-IL-u-ca-hebrew", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  const calendar = Array.from({ length: 180 }, (_, i) => shift(i))
    .map((k) => k + " " + heb.format(new Date(k + "T12:00:00Z")))
    .join("; ");
  return { today, selectedDay, events, exams, tasks, calendar };
}

function isAmbiguousInitialismQuestion(value) {
  return /^(?:מי|מה)\s+ר[׳״"']?מ(?:\s|$)/i.test(String(value || "").trim());
}

function explicitlyRequestsWebResearch(value) {
  const q = String(value || "");
  // רק בקשה שמזכירה במפורש מקור חיצוני. "בדקי מתי המבחן שלי" נענה מהנתונים באתר
  return /(?:תראי?|חפש(?:י)?|בדק(?:י)?|בדוק).{0,90}(?:באתר (?:של|הרשמי)|באינטרנט|ברשת|במקור|מה.?ט)/i.test(q);
}

function buildExamResearchQuery(value) {
  const ctx = commandContext();
  const future = (ctx.events || [])
    .filter((e) => e.date >= ctx.today && /מה.?ט|97104|c\s*#|סי.?שארפ/i.test(e.title || ""))
    .sort((a, b) => a.date.localeCompare(b.date));
  const exam = future[0];
  const recentConversation = commandMessages.slice(-10).map((m) => m.text || "").join(" ");
  const mentionsCSharp = /c\s*#|סי.?שארפ/i.test(
    String(value || "") + " " + (exam?.title || "") + " " + recentConversation
  );
  const code = mentionsCSharp ? "שאלון 97104 אלגוריתמיקה ותכנות C#" : "";
  const eventContext = exam ? ` אירוע היומן: ${exam.title}, תאריך: ${exam.date}.` : "";
  return `חיפוש ממוקד באתר הרשמי של מה"ט: מבנה הבחינה, תוכנית הלימודים ונושאי הבחינה. ${code}. ${String(value || "").slice(0, 280)}.${eventContext}`;
}

async function sendCommand(value) {
  if (!enabled || !user) return toast("צריך להתחבר ולהפעיל את עוזר ה-AI", "i-lock");
  if (commandPending) {
    commandMessages.push({ role: "assistant", text: "קודם אשרי את הפעולה שממתינה או בטלי אותה." });
    return renderCommandWidget();
  }
  commandMessages.push({ role: "user", text: value });
  commandBusy = true;
  renderCommandWidget();
  try {
    const history = commandMessages.slice(-9, -1).map((m) => ({
      role: m.role, text: m.text,
    }));

    // A short, ambiguous Hebrew abbreviation should be clarified before searching.
    if (!commandFiles.length && isAmbiguousInitialismQuestion(value)) {
      commandMessages.push({
        role: "assistant",
        text: "כדי שלא אציג מידע לא קשור: למה הכוונה בר״מ כאן, ובאיזה הקשר — לימודי, הלכתי או אדם מסוים?",
      });
      return;
    }

    // Explicit research requests are researched first. The planner should not
    // turn them into an unsupported request for the user to list topics.
    if (!commandFiles.length && webSearchEnabled && explicitlyRequestsWebResearch(value)) {
      const query = /מה.?ט/i.test(value) ? buildExamResearchQuery(value) : value;
      const answer = await callWebChat(query, history);
      let responseText = answer.text || "לא התקבלה תשובת מחקר.";
      if (/(?:12|שתים? עשרה|שנים קודמות|מבחנים קודמים)/i.test(value) &&
          /(?:חלוק|כל יום|תרגיל|תכנית|תוכנית)/i.test(value)) {
        responseText += "\n\nכדי לחשב כמה תרגילים מכל חלק בכל יום, צריך לבדוק את 12 מבחני העבר עצמם. בצ'אט הנוכחי אין אפשרות לצרף קבצים; שלחי קישורים ישירים לקובצי הבחינות. אם הם שמורים אצלך בלבד, נצטרך להוסיף לצ'אט אפשרות להעלאת PDF. לאחר שאפשר יהיה לקרוא אותם, אפשר למפות את השאלות לפי חלקים ולבנות חלוקה יומית עד מועד המבחן שמופיע ביומן.";
      }
      commandMessages.push({
        role: "assistant",
        text: responseText,
        sources: Array.isArray(answer.sources) ? answer.sources : [],
      });
      return;
    }

    const result = await call("agent_command", {
      message: value, history, context: commandContext(),
      parts: commandFiles.map((f) => f.part),
      fileNames: commandFiles.map((f) => f.name),
    });
    const allowed = new Set(["create_exam_plan", "create_event", "add_task", "add_tasks"]);
    commandPending = result.action && allowed.has(result.action.type) ? result.action : null;
    // חיפוש באינטרנט רק כשהתשובה לא נמצאת בנתוני האתר ודורשת מידע חיצוני
    if (result.intent === "web" && webSearchEnabled) {
      const answer = await callWebChat(result.searchQuery || value, history);
      commandMessages.push({
        role: "assistant",
        text: answer.text || "לא התקבלה תשובה.",
        sources: Array.isArray(answer.sources) ? answer.sources : [],
        searchSuggestions: answer.searchSuggestions || "",
      });
    } else if (result.intent === "web") {
      commandMessages.push({ role: "assistant", text: "כדי לענות על זה צריך חיפוש באינטרנט, והוא לא מופעל כרגע." });
    } else {
      commandMessages.push({ role: "assistant", text: result.reply || "הבנתי." });
    }
  } catch (err) {
    commandMessages.push({
      role: "assistant",
      text: err.message || "לא הצלחתי להבין את הבקשה. נסי לנסח שוב.",
    });
  } finally {
    commandBusy = false;
    commandMessages = commandMessages.slice(-30);
    renderCommandWidget();
    $("aiCommandInput")?.focus();
  }
}

function applyCommand() {
  if (!commandPending || !sp()?.planner) return;
  const action = commandPending;
  try {
    if (action.type === "create_exam_plan") {
      const result = sp().planner.createExamPlan(action);
      commandMessages.push({
        role: "assistant",
        text: 'בוצע! הוספתי ליומן את המבחן "' + result.name + '" ל-' +
          commandDateLabel(result.date) + ', יצרתי תכנית לימוד ל-' +
          result.chapters + ' פרקים וחילקתי אותה ל-' + result.studyDays +
          ' ימי לימוד ו-' + result.reviewDays + ' ימי חזרה. התכנית נשמרה במשימות שלך.',
      });
    } else if (action.type === "create_event") {
      const typeLabel = {
        exam: "מבחן", quiz: "בוחן", mock: "מגן", submit: "הגשה",
        prep: "הכנה", off: "יום חופש", reminder: "תזכורת", other: "אירוע",
      };
      const title = action.eventType === "exam" && !/^מבחן[:：]/.test(action.title)
        ? "מבחן: " + action.title : action.title;
      sp().planner.addEvent({
        title, type: action.eventType, date: action.date, remind: action.remind,
      });
      sp().planner.commit();
      commandMessages.push({
        role: "assistant",
        text: 'בוצע! הוספתי ' + (typeLabel[action.eventType] || "אירוע") +
          ' "' + action.title + '" ליומן בתאריך ' + commandDateLabel(action.date) + '.',
      });
    } else if (action.type === "add_tasks") {
      action.tasks.forEach((t) => sp().planner.addTask(t.date, t.title, t.category, t.subtasks));
      sp().planner.commit();
      commandMessages.push({ role: "assistant", text: "בוצע! הוספתי " + action.tasks.length + " משימות לפי הימים." });
    } else if (action.type === "add_task") {
      sp().planner.addTask(action.date, action.title, action.category, action.subtasks || []);
      sp().planner.commit();
      commandMessages.push({
        role: "assistant",
        text: 'בוצע! הוספתי את המשימה "' + action.title +
          '" ליום ' + commandDateLabel(action.date) + '.',
      });
    }
    commandPending = null;
  } catch (err) {
    commandMessages.push({
      role: "assistant",
      text: "לא הצלחתי לשמור את הפעולה: " +
        (err.message || "שגיאה לא צפויה") + ". אפשר לנסח בקשה אחרת.",
    });
    commandPending = null;
  }
  renderCommandWidget();
}

ensureCommandWidget();

window.__ai = { open: openDrawer, breakdown: runBreakdown, call, available: () => enabled && Boolean(user) };
