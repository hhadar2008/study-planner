/* ==================== לוח עברי ====================
   המרה בין תאריך לועזי לעברי בחישוב (מולדות ודחיות), בלי תלות בדפדפן ובלי אזור זמן.
   חודשים ממוספרים מניסן: 1 = ניסן ... 7 = תשרי ... 12 = אדר (אדר א׳ בשנה מעוברת), 13 = אדר ב׳.
   התאריך העברי הוא של היום עצמו (שעות היום), ולא של הערב שאחרי השקיעה. */

const EPOCH = -1373427; // א׳ בתשרי שנת 1, בספירת ימים רציפה (1.1.1 = 1)
const UNIX = 719163; // 1.1.1970 באותה ספירה
const mod = (a, b) => a - b * Math.floor(a / b);

export const isLeap = (y) => mod(7 * y + 1, 19) < 7;
export const monthsInYear = (y) => (isLeap(y) ? 13 : 12);

function elapsed(y) {
  const months = Math.floor((235 * y - 234) / 19);
  const parts = 12084 + 13753 * months;
  const day = 29 * months + Math.floor(parts / 25920);
  return mod(3 * (day + 1), 7) < 3 ? day + 1 : day;
}
function newYear(y) {
  const a = elapsed(y - 1);
  const b = elapsed(y);
  const c = elapsed(y + 1);
  return EPOCH + b + (c - b === 356 ? 2 : b - a === 382 ? 1 : 0);
}
const yearDays = (y) => newYear(y + 1) - newYear(y);

export function monthDays(y, m) {
  if ([2, 4, 6, 10, 13].includes(m)) return 29;
  if (m === 12 && !isLeap(y)) return 29;
  if (m === 8 && mod(yearDays(y), 10) !== 5) return 29; // חשוון חסר
  if (m === 9 && mod(yearDays(y), 10) === 3) return 29; // כסלו חסר
  return 30;
}

// סדר החודשים בשנה, מתשרי עד אלול
export function yearMonths(y) {
  const out = [];
  for (let m = 7; m <= monthsInYear(y); m++) out.push(m);
  for (let m = 1; m < 7; m++) out.push(m);
  return out;
}

function hebToAbs({ y, m, d }) {
  let n = newYear(y) + d - 1;
  for (const x of yearMonths(y)) {
    if (x === m) break;
    n += monthDays(y, x);
  }
  return n;
}
function absToHeb(n) {
  let y = Math.floor((n - EPOCH) / 365.2468) + 2;
  while (newYear(y) > n) y--;
  let left = n - newYear(y);
  for (const m of yearMonths(y)) {
    const len = monthDays(y, m);
    if (left < len) return { y, m, d: left + 1 };
    left -= len;
  }
  throw new Error("bad hebrew date");
}

const cache = new Map();
/** Date מקומי ← {y, m, d} עברי */
export function toHebrew(date) {
  const n = Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000) + UNIX;
  let h = cache.get(n);
  if (!h) {
    if (cache.size > 5000) cache.clear();
    cache.set(n, (h = absToHeb(n)));
  }
  return h;
}
/** {y, m, d} עברי ← Date מקומי */
export function fromHebrew(h) {
  const u = new Date((hebToAbs(h) - UNIX) * 86400000);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
}

/** מתי חל בשנה y תאריך שנקבע במקור ב-orig (ליום הולדת עברי) */
export function anniversary(orig, y) {
  let { m, d } = orig;
  if (m >= 12) {
    if (!isLeap(y)) m = 12; // שנה פשוטה: יש רק אדר אחד
    else if (!isLeap(orig.y)) m = 13; // נולדה באדר של שנה פשוטה: בשנה מעוברת חוגגים באדר ב׳
  }
  // ל׳ בחודש שהשנה הוא חסר: חל ביום שאחרי כ״ט, כלומר א׳ בחודש הבא
  if (d > monthDays(y, m)) {
    const day = fromHebrew({ y, m, d: monthDays(y, m) });
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  }
  return fromHebrew({ y, m, d });
}

/* ---------- תצוגה ---------- */
const NAMES = ["", "ניסן", "אייר", "סיוון", "תמוז", "אב", "אלול", "תשרי", "חשוון", "כסלו", "טבת", "שבט", "אדר", "אדר ב׳"];
export const monthName = (y, m) => (m === 12 && isLeap(y) ? "אדר א׳" : NAMES[m]);

export function gematria(n) {
  n = n % 1000;
  let s = "";
  const H = ["", "ק", "ר", "ש", "ת"];
  while (n >= 400) {
    s += "ת";
    n -= 400;
  }
  s += H[Math.floor(n / 100)];
  n %= 100;
  if (n === 15) s += "טו";
  else if (n === 16) s += "טז";
  else s += ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"][Math.floor(n / 10)] + ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"][n % 10];
  return s.length > 1 ? `${s.slice(0, -1)}״${s.slice(-1)}` : `${s}׳`;
}
/** אות היום בלי גרשיים, לתאים קטנים בלוח */
export const dayLetters = (d) => gematria(d).replace(/[״׳]/g, "");

export function formatHebrew(date, { year = true } = {}) {
  const h = toHebrew(date);
  return `${gematria(h.d)} ב${monthName(h.y, h.m)}${year ? ` ${gematria(h.y)}` : ""}`;
}
