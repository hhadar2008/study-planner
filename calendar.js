/* ==================== לוח שנה: ציור הלוח ובחירת תאריך עברי/לועזי ====================
   renderer.js מחזיק את הנתונים והמצב. כאן רק בונים HTML של שנה או חודש, בלוח לועזי או עברי,
   ושדה תאריך כפול (לועזי/עברי) שמשתמשים בו בכל הטפסים. */

import { getPrefs, setPrefs } from "./prefs.js";
import {
  toHebrew,
  fromHebrew,
  yearMonths,
  monthDays,
  monthName,
  gematria,
  dayLetters,
  formatHebrew,
} from "./hebdate.js";

export const GREG_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

const pad = (n) => String(n).padStart(2, "0");
export const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = (k) => {
  const [y, m, d] = String(k).split("-").map(Number);
  return new Date(y, m - 1, d);
};
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** "heb" | "greg": איזה לוח ראשי (הגדרת מכשיר) */
export const calSystem = () => (getPrefs().calendar === "heb" ? "heb" : "greg");
export const gregLabel = (d) => `${d.getDate()} ב${GREG_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
/** שני התאריכים בשורה אחת, הלוח שנבחר קודם */
export const bothDates = (d) =>
  calSystem() === "heb" ? `${formatHebrew(d)} · ${gregLabel(d)}` : `${gregLabel(d)} · ${formatHebrew(d)}`;

/* ---------- חודשים ---------- */
function gregMonth(y, m) {
  const first = new Date(y, m, 1);
  const len = new Date(y, m + 1, 0).getDate();
  const a = toHebrew(first);
  const b = toHebrew(new Date(y, m, len));
  const am = monthName(a.y, a.m);
  const bm = monthName(b.y, b.m);
  return {
    first,
    len,
    name: GREG_MONTHS[m],
    full: `${GREG_MONTHS[m]} ${y}`,
    other: a.m === b.m ? `${am} ${gematria(a.y)}` : a.y === b.y ? `${am} - ${bm} ${gematria(b.y)}` : `${am} ${gematria(a.y)} - ${bm} ${gematria(b.y)}`,
  };
}
function hebMonth(y, m) {
  const first = fromHebrew({ y, m, d: 1 });
  const len = monthDays(y, m);
  const last = new Date(first.getFullYear(), first.getMonth(), first.getDate() + len - 1);
  const f = GREG_MONTHS[first.getMonth()];
  const l = GREG_MONTHS[last.getMonth()];
  return {
    first,
    len,
    name: monthName(y, m),
    full: `${monthName(y, m)} ${gematria(y)}`,
    other: first.getFullYear() === last.getFullYear() ? `${f === l ? f : `${f} - ${l}`} ${last.getFullYear()}` : `${f} ${first.getFullYear()} - ${l} ${last.getFullYear()}`,
  };
}
export function monthOf(date, sys) {
  if (sys === "heb") {
    const h = toHebrew(date);
    return hebMonth(h.y, h.m);
  }
  return gregMonth(date.getFullYear(), date.getMonth());
}
export function yearOf(date, sys) {
  if (sys === "heb") {
    const { y } = toHebrew(date);
    const months = yearMonths(y).map((m) => hebMonth(y, m));
    return { title: gematria(y), other: `${months[0].first.getFullYear()} - ${months[0].first.getFullYear() + 1}`, months };
  }
  const y = date.getFullYear();
  const a = toHebrew(new Date(y, 0, 1)).y;
  return { title: String(y), other: `${gematria(a)} - ${gematria(a + 1)}`, months: GREG_MONTHS.map((_, m) => gregMonth(y, m)) };
}
/** קפיצה של n שנים או חודשים מהעוגן, בלוח שנבחר */
export function shiftAnchor(date, mode, sys, n) {
  if (mode === "month") {
    const m = monthOf(date, sys);
    if (sys !== "heb") return new Date(date.getFullYear(), date.getMonth() + n, 1);
    const f = m.first;
    return monthOf(new Date(f.getFullYear(), f.getMonth(), f.getDate() + (n > 0 ? m.len : -1)), sys).first;
  }
  if (sys !== "heb") return new Date(date.getFullYear() + n, date.getMonth(), 1);
  const h = toHebrew(date);
  const y = h.y + n;
  return fromHebrew({ y, m: Math.min(h.m, yearMonths(y).length), d: 1 });
}

/* ---------- תא של יום ----------
   info(key) ← { marks:[{color,label,title,strong}], tasks, done } */
function dayCell(date, { sys, info, todayKey, visitedKey, big }) {
  const key = keyOf(date);
  const { marks, tasks, done } = info(key);
  const g = String(date.getDate());
  const hb = dayLetters(toHebrew(date).d);
  const main = sys === "heb" ? hb : g;
  const second = sys === "heb" ? g : hb;
  const label = [`יום ${DAYS[date.getDay()]}, ${bothDates(date)}`, ...marks.map((m) => `${m.label}: ${m.title}`), tasks ? `${done} מתוך ${tasks} משימות הושלמו` : ""]
    .filter(Boolean)
    .join(". ");
  const cls = [
    "day-cell",
    key === todayKey && "today",
    key === visitedKey && "visited",
    date.getDay() === 6 && "is-sat",
    marks.length && "has-event",
    marks.some((m) => m.strong) && "has-exam",
  ]
    .filter(Boolean)
    .join(" ");
  const strong = marks.find((m) => m.strong);
  const bar = tasks ? `<span class="task-bar ${done === tasks ? "is-done" : ""}"></span>` : "";
  const dots = marks
    .slice(0, 3)
    .map((m) => `<i style="--ev:${m.color}"></i>`)
    .join("");
  const pills = big
    ? `<span class="day-pills">${marks
        .slice(0, 3)
        .map((m) => `<span class="day-pill" style="--ev:${m.color}">${esc(m.title)}</span>`)
        .join("")}${marks.length > 3 ? `<span class="day-more">ועוד ${marks.length - 3}</span>` : ""}</span>${tasks ? `<span class="day-tasks">${done}/${tasks} משימות</span>` : ""}`
    : "";
  return `<button type="button" class="${cls}" data-date="${key}" aria-label="${esc(label)}" title="${esc(marks.map((m) => m.title).join(" · "))}"${strong ? ` style="--ev:${strong.color}"` : ""}>
    <span class="day-num">${main}${big ? `<small>${second}</small>` : ""}</span>
    <span class="day-dots">${dots}</span>${bar}${pills}</button>`;
}
function grid(month, ctx) {
  let html = LETTERS.map((w) => `<div class="weekday-label">${w}</div>`).join("");
  html += "<div></div>".repeat(month.first.getDay());
  for (let i = 0; i < month.len; i++) {
    html += dayCell(new Date(month.first.getFullYear(), month.first.getMonth(), month.first.getDate() + i), ctx);
  }
  return `<div class="days-grid">${html}</div>`;
}
export function yearHtml(anchor, ctx) {
  const now = monthOf(fromKey(ctx.todayKey), ctx.sys).first;
  return yearOf(anchor, ctx.sys)
    .months.map(
      (m) => `<div class="month-card ${+m.first === +now ? "current" : ""}" data-month-card="${keyOf(m.first)}">
        <button type="button" class="month-name" data-open-month="${keyOf(m.first)}" title="פתיחת החודש בגדול">
          <span>${m.name}</span><small>${m.other}</small></button>
        ${grid(m, ctx)}</div>`,
    )
    .join("");
}
export const monthHtml = (anchor, ctx) => `<div class="month-card month-big">${grid(monthOf(anchor, ctx.sys), { ...ctx, big: true })}</div>`;

/* ==================== שדה תאריך כפול ====================
   עוטף <input type="date"> קיים. הערך האמיתי נשאר תמיד בשדה המקורי (לועזי),
   כך ששאר הקוד קורא וכותב אותו כרגיל. אחרי שינוי מהקוד קוראים ל-syncDualDate. */
const duals = new Map();
export function initDualDate(input) {
  if (!input || duals.has(input.id)) return;
  const box = document.createElement("div");
  box.className = "dual-date";
  box.innerHTML = `
    <div class="seg dual-seg" role="radiogroup" aria-label="סוג תאריך">
      <button type="button" class="seg-btn" role="radio" data-dual="greg">לועזי</button>
      <button type="button" class="seg-btn" role="radio" data-dual="heb">עברי</button>
    </div>
    <div class="dual-heb">
      <select class="event-field" data-h="d" aria-label="יום בחודש העברי"></select>
      <select class="event-field" data-h="m" aria-label="חודש עברי"></select>
      <select class="event-field" data-h="y" aria-label="שנה עברית"></select>
    </div>
    <small class="dual-other subtitle" aria-live="polite"></small>`;
  input.before(box);
  box.querySelector(".dual-seg").after(input);
  duals.set(input.id, { input, box, mode: calSystem() });

  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-dual]");
    if (!b) return;
    if (!input.value) input.value = keyOf(new Date());
    duals.get(input.id).mode = b.dataset.dual;
    paint(input.id);
  });
  box.addEventListener("change", (e) => {
    if (e.target === input) return paint(input.id);
    const v = (k) => Number(box.querySelector(`[data-h="${k}"]`).value);
    const y = v("y");
    const m = Math.min(v("m"), yearMonths(y).length);
    input.value = keyOf(fromHebrew({ y, m, d: Math.min(v("d"), monthDays(y, m)) }));
    e.stopPropagation();
    paint(input.id);
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
export const dualMode = (id) => duals.get(id)?.mode || "greg";
function paint(id) {
  const { input, box, mode } = duals.get(id);
  const heb = mode === "heb";
  box.querySelectorAll("[data-dual]").forEach((b) => {
    const on = b.dataset.dual === mode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  });
  input.classList.toggle("hidden", heb);
  box.querySelector(".dual-heb").classList.toggle("hidden", !heb);
  const out = box.querySelector(".dual-other");
  if (!input.value) return void (out.textContent = "");
  const date = fromKey(input.value);
  const h = toHebrew(date);
  out.textContent = `יום ${DAYS[date.getDay()]}, ${heb ? gregLabel(date) : formatHebrew(date)}`;
  const opts = (list, cur) => list.map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`).join("");
  box.querySelector('[data-h="d"]').innerHTML = opts(Array.from({ length: monthDays(h.y, h.m) }, (_, i) => [i + 1, gematria(i + 1)]), h.d);
  box.querySelector('[data-h="m"]').innerHTML = opts(yearMonths(h.y).map((m) => [m, monthName(h.y, m)]), h.m);
  const base = toHebrew(new Date()).y;
  const from = Math.min(h.y, base - 20);
  const to = Math.max(h.y, base + 5);
  box.querySelector('[data-h="y"]').innerHTML = opts(Array.from({ length: to - from + 1 }, (_, i) => [from + i, gematria(from + i)]), h.y);
}
/** אחרי שהקוד שינה את הערך. reset: חזרה ללוח שנבחר בהגדרות */
export function syncDualDate(id, reset = true) {
  const x = duals.get(id);
  if (!x) return;
  if (reset) x.mode = calSystem();
  paint(id);
}
export const setCalSystem = (v) => setPrefs({ calendar: v === "heb" ? "heb" : "greg" });
