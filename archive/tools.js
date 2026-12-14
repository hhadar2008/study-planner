/* ==================== כלים: תכנון לקראת מבחן + ייצוא ליומן ====================
   1. תכנון מבחן: מזינים תאריך ורשימת פרקים, והמשימות מתחלקות אוטומטית בין הימים
      (בלי שבת כברירת מחדל), עם ימי חזרה לפני המבחן.
   2. ייצוא ליומן: קובץ ‎.ics‎ לכל האירועים (נפתח ב-Google Calendar, Outlook ואייפון),
      וקישור "הוספה ל-Google Calendar" לאירוע בודד. */

const $ = (id) => document.getElementById(id);
const sp = () => window.__sp;
const toast = (t, ic = "i-check") => sp()?.showToast?.(t, ic);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/* ==================== תכנון מבחן ==================== */
function ensureExamModal() {
  if ($("examModal")) return;
  const el = document.createElement("div");
  el.className = "modal-backdrop hidden";
  el.id = "examModal";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-labelledby", "examTitleH");
  el.innerHTML = `
    <div class="modal-card exam-card">
      <div class="modal-header">
        <div><span class="drawer-kicker">חלוקת חומר אוטומטית</span><h2 id="examTitleH">תכנון לקראת מבחן</h2></div>
        <button type="button" class="btn btn-icon" id="btnCloseExam" aria-label="סגירה"><svg class="ic"><use href="#i-x"/></svg></button>
      </div>
      <form id="examForm" class="settings-body">
        <div>
          <label class="edit-label" for="exName">שם המבחן</label>
          <input type="text" id="exName" required maxlength="60" placeholder="למשל: מבחן בהיסטוריה" autocomplete="off" />
        </div>
        <div class="event-two">
          <div><label class="edit-label" for="exStart">מתחילות ללמוד ב-</label><input type="date" id="exStart" class="event-field" required /></div>
          <div><label class="edit-label" for="exDate">תאריך המבחן</label><input type="date" id="exDate" class="event-field" required /></div>
        </div>
        <div>
          <label class="edit-label" for="exUnits">החומר: פרק אחד בכל שורה</label>
          <textarea id="exUnits" class="feedback-box" rows="5" placeholder="פרק 1: מבוא&#10;פרק 2: ...&#10;או רק מספר, למשל 8"></textarea>
          <small class="subtitle">אפשר לכתוב רק מספר (למשל 8), ואז ייווצרו "פרק 1" עד "פרק 8".</small>
        </div>
        <div class="event-two">
          <div><label class="edit-label" for="exReview">ימי חזרה לפני המבחן</label><input type="number" id="exReview" min="0" max="7" value="1" /></div>
          <div><label class="edit-label" for="exCat">קטגוריה</label>
            <select id="exCat" class="event-field">
              <option value="study">לימוד</option><option value="write">סיכום וכתיבה</option><option value="practice" selected>תרגול ומבחנים</option>
            </select></div>
        </div>
        <fieldset class="exam-days">
          <legend class="edit-label">ימים בלי לימוד</legend>
          ${DAYS.map((d, i) => `<label class="team-share"><input type="checkbox" data-skip="${i}" ${i === 6 ? "checked" : ""}/> ${d}</label>`).join("")}
        </fieldset>
        <label class="team-share"><input type="checkbox" id="exAddEvent" checked /> להוסיף את המבחן ללוח האירועים (עם תזכורת)</label>
        <div class="exam-preview" id="exPreview" aria-live="polite"></div>
        <div class="setting-footer">
          <button type="submit" class="btn btn-dark">יצירת התוכנית</button>
          <button type="button" class="btn btn-ghost" id="btnCancelExam">ביטול</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(el);
  $("btnCloseExam").addEventListener("click", closeExam);
  $("btnCancelExam").addEventListener("click", closeExam);
  el.addEventListener("mousedown", (e) => e.target === el && closeExam());
  el.addEventListener("input", renderPreview);
  el.addEventListener("change", renderPreview);
  $("examForm").addEventListener("submit", (e) => {
    e.preventDefault();
    createPlan();
  });
}

function openExam() {
  ensureExamModal();
  const today = new Date();
  $("exStart").value = keyOf(today);
  if (!$("exDate").value) $("exDate").value = keyOf(addDays(today, 14));
  $("examModal").classList.remove("hidden");
  renderPreview();
  setTimeout(() => $("exName").focus(), 50);
}
function closeExam() {
  $("examModal")?.classList.add("hidden");
}

function readUnits() {
  const raw = $("exUnits").value.trim();
  if (/^\d{1,3}$/.test(raw)) {
    const n = Math.min(200, Number(raw));
    return Array.from({ length: n }, (_, i) => `פרק ${i + 1}`);
  }
  return raw
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 200);
}

/** מחזיר [{key, items:[...], review:bool}] */
function buildPlan() {
  const start = $("exStart").value;
  const exam = $("exDate").value;
  if (!start || !exam || exam <= start) return { error: "תאריך המבחן צריך להיות אחרי יום ההתחלה." };
  const skip = new Set([...document.querySelectorAll("[data-skip]:checked")].map((c) => Number(c.dataset.skip)));
  const days = [];
  for (let d = parseKey(start); keyOf(d) < exam; d = addDays(d, 1)) {
    if (!skip.has(d.getDay())) days.push(keyOf(d));
    if (days.length > 366) break;
  }
  if (!days.length) return { error: "אין ימי לימוד בטווח הזה. בדקי את התאריכים ואת הימים שסומנו." };
  const units = readUnits();
  if (!units.length) return { error: "כתבי את הפרקים (או מספר פרקים)." };
  let review = Math.min(Math.max(0, Number($("exReview").value) || 0), 7);
  if (days.length - review < 1) review = Math.max(0, days.length - 1);
  const studyDays = days.slice(0, days.length - review);
  const plan = days.map((key, i) => ({ key, items: [], review: i >= studyDays.length }));
  // חלוקה שווה ולפי הסדר: פרק j נכנס ליום floor(j * ימים / פרקים)
  units.forEach((u, j) => plan[Math.floor((j * studyDays.length) / units.length)].items.push(u));
  return { plan, units, review };
}

function renderPreview() {
  const box = $("exPreview");
  if (!box) return;
  const r = buildPlan();
  if (r.error) {
    box.innerHTML = `<p class="subtitle">${esc(r.error)}</p>`;
    return;
  }
  const rows = r.plan
    .filter((p) => p.items.length || p.review)
    .map((p) => {
      const d = parseKey(p.key);
      const what = p.review ? "חזרה כללית ומבחן לדוגמה" : p.items.join(" · ");
      return `<li><b>יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}</b><span>${esc(what)}</span></li>`;
    });
  box.innerHTML = `<p class="subtitle">${r.units.length} פרקים על פני ${r.plan.length} ימי לימוד${r.review ? `, מתוכם ${r.review} ימי חזרה` : ""}:</p>
    <ol class="exam-list">${rows.slice(0, 40).join("")}</ol>${rows.length > 40 ? `<p class="subtitle">ועוד ${rows.length - 40} ימים…</p>` : ""}`;
}

function createPlan() {
  const r = buildPlan();
  if (r.error) return toast(r.error, "i-lock");
  const name = $("exName").value.trim() || "המבחן";
  const cat = $("exCat").value;
  const P = sp().planner;
  let count = 0;
  r.plan.forEach((p) => {
    if (p.review) {
      P.addTask(p.key, `${name}: חזרה כללית`, cat, ["מעבר על הסיכומים", "פתרון מבחן לדוגמה", "רשימת נקודות שעוד לא ברורות"]);
      count++;
    } else if (p.items.length) {
      P.addTask(p.key, `${name}: ${p.items.join(", ")}`.slice(0, 120), cat, p.items.length > 1 ? p.items : []);
      count++;
    }
  });
  if ($("exAddEvent").checked) {
    P.addEvent({ title: name.slice(0, 80), type: "exam", date: $("exDate").value, remind: 3, notes: "נוצר מתכנון המבחן" });
  }
  P.commit();
  closeExam();
  $("exUnits").value = "";
  $("exName").value = "";
  toast(`נוצרו ${count} משימות עד המבחן. בהצלחה!`, "i-calendar");
}

/* ==================== ייצוא ליומן ==================== */
const icsEsc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
const ymd = (key) => key.replace(/-/g, "");
const nextDayKey = (key) => keyOf(addDays(parseKey(key), 1));
const TYPE_LABELS = { exam: "מבחן", final: "מבחן מסכם", birthday: "יום הולדת", wedding: "חתונה", family: "אירוע משפחתי", other: "אחר" };

// שורות ארוכות מקופלות ל-75 תווים לפי התקן
function fold(line) {
  const out = [];
  let cur = "";
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 73) {
      out.push(cur);
      cur = " " + ch;
    } else cur += ch;
  }
  out.push(cur);
  return out.join("\r\n");
}

function buildIcs(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Study Planner//HE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:מתכנן לימודים"];
  events.forEach((ev) => {
    if (!ev?.date) return;
    const desc = [TYPE_LABELS[ev.type] || "", ev.notes || ""].filter(Boolean).join(" · ");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ev.id || Math.random().toString(36).slice(2)}@study-planner`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(ev.date)}`,
      `DTEND;VALUE=DATE:${ymd(nextDayKey(ev.date))}`,
      `SUMMARY:${icsEsc(ev.title)}`,
    );
    if (desc) lines.push(`DESCRIPTION:${icsEsc(desc)}`);
    if (ev.repeat === "yearly") lines.push("RRULE:FREQ=YEARLY");
    const remind = Number(ev.remind) || 0;
    if (remind > 0) {
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEsc(ev.title)}`, `TRIGGER:-P${remind}D`, "END:VALARM");
    }
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n");
}

function downloadIcs() {
  const events = sp()?.getData()?.events || [];
  if (!events.length) return toast("עדיין אין אירועים לייצוא", "i-calendar");
  const blob = new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "study-planner-events.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast("הקובץ ירד. ב-Google Calendar: הגדרות ← ייבוא וייצוא ← ייבוא", "i-calendar");
}

function googleLink(ev) {
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${ymd(ev.date)}/${ymd(nextDayKey(ev.date))}`,
    details: [TYPE_LABELS[ev.type] || "", ev.notes || ""].filter(Boolean).join(" · "),
  });
  if (ev.repeat === "yearly") p.set("recur", "RRULE:FREQ=YEARLY");
  return "https://calendar.google.com/calendar/render?" + p.toString();
}

/* ---------- כפתורים ---------- */
function injectButtons() {
  const panel = document.querySelector(".events-panel h3");
  if (panel && !$("btnIcs")) {
    const bar = document.createElement("div");
    bar.className = "events-tools";
    bar.innerHTML = `<button type="button" class="btn btn-ghost btn-sm" id="btnIcs"><svg class="ic"><use href="#i-calendar"/></svg> ייצוא ליומן</button>
      <button type="button" class="btn btn-ghost btn-sm" id="btnExamPlan2"><svg class="ic"><use href="#i-target"/></svg> תכנון מבחן</button>`;
    panel.after(bar);
  }
  const footer = $("btnDeleteEvent")?.parentElement;
  if (footer && !$("btnEventGCal")) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost";
    b.id = "btnEventGCal";
    b.innerHTML = '<svg class="ic"><use href="#i-calendar"/></svg> הוספה ל-Google Calendar';
    footer.insertBefore(b, $("btnDeleteEvent"));
  }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("button");
  if (!b) return;
  if (b.id === "btnExamPlan" || b.id === "btnExamPlan2") openExam();
  if (b.id === "btnIcs") downloadIcs();
  if (b.id === "btnEventGCal") {
    const ev = {
      title: $("eventTitle").value.trim(),
      date: $("eventDate").value,
      type: $("eventType").value,
      repeat: $("eventRepeat").checked ? "yearly" : "none",
      notes: $("eventNotes").value.trim(),
    };
    if (!ev.title || !ev.date) return toast("מלאי שם ותאריך לאירוע", "i-lock");
    window.open(googleLink(ev), "_blank", "noopener");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("examModal")?.classList.contains("hidden")) closeExam();
});

injectButtons();
window.__tools = { openExam, downloadIcs, buildIcs, googleLink };
