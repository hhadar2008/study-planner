/* ==================== חלוקת חומר למבחן ====================
   חישוב בלבד, בלי תלות בדף: מקבל פרקים ותאריכים ומחזיר מה לומדים בכל יום. */

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/**
 * @param chapters  הפרקים שנשאר ללמוד
 * @param from,exam תאריכי YYYY-MM-DD (היום הראשון ללימוד, ויום המבחן עצמו)
 * @param prep      Set של ימי הכנה: מקבלים חלק כפול מהחומר
 * @returns {error} או {days:[{key, chapters, review, prep}]}
 */
export function splitMaterial({ chapters, from, exam, noSaturday = true, reviewDays = 2, prep = new Set(), blocked = new Set(), load = new Map(), cap = 0, minutes = new Map() }) {
  const available = [];
  for (let d = parse(from); keyOf(d) < exam; d.setDate(d.getDate() + 1)) {
    if (noSaturday && d.getDay() === 6) continue;
    if (blocked.has(keyOf(d))) continue; // יום מבחן אחר או יום חופש
    available.push(keyOf(d));
  }
  if (!available.length) return { error: "אין ימי לימוד עד המבחן. בחרי תאריך מאוחר יותר." };

  // אם כל הפרקים כבר נלמדו, נשארו רק ימי חזרה
  const reviews = chapters.length ? Math.min(reviewDays, available.length - 1) : Math.min(reviewDays, available.length);
  let study = reviews ? available.slice(0, -reviews) : available;
  // ימים שכבר עמוסים (ממבחנים אחרים) מקבלים פחות חומר. cap = כמה דקות ביום אפשר ללמוד
  const room = (k) => (cap ? Math.min(1, Math.max(0.15, (cap - (load.get(k) || 0)) / cap)) : 1);
  if (cap && chapters.length && chapters.length <= study.length) {
    const free = study.filter((k) => (load.get(k) || 0) < cap);
    if (free.length >= chapters.length) study = free;
  }
  const review = reviews ? available.slice(-reviews) : [];
  const days = [];

  if (chapters.length > study.length) {
    // יותר פרקים מימים: מחלקים ברצף, ויום הכנה מקבל בערך כפול
    const weights = study.map((k) => (prep.has(k) ? 2 : 1) * room(k));
    const total = weights.reduce((a, b) => a + b, 0);
    // כל נושא שוקל לפי הדקות שלו, כך שנושא כבד תופס יותר מקום ביום
    const size = chapters.map((c) => minutes.get(c) || 40);
    const all = size.reduce((a, b) => a + b, 0);
    let done = 0;
    let acc = 0;
    let start = 0;
    study.forEach((key, i) => {
      acc += weights[i];
      const left = study.length - 1 - i;
      const max = chapters.length - left; // אף יום לא נשאר ריק
      const target = (acc * all) / total;
      let end = start;
      while (end < max && (end === start || i === study.length - 1 || done + size[end] / 2 <= target)) done += size[end++];
      days.push({ key, chapters: chapters.slice(start, end), review: false });
      start = end;
    });
  } else if (chapters.length) {
    // פחות פרקים מימים: פורסים אותם בצורה אחידה, ומעדיפים ימי הכנה
    const n = chapters.length;
    const idx = new Set(
      chapters.map((_, i) => (n === 1 ? Math.floor((study.length - 1) / 2) : Math.floor((i * (study.length - 1)) / (n - 1)))),
    );
    study.forEach((key, p) => {
      if (!prep.has(key) || idx.has(p)) return;
      const swap = [...idx].filter((i) => !prep.has(study[i])).sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0];
      if (swap === undefined) return;
      idx.delete(swap);
      idx.add(p);
    });
    [...idx].sort((a, b) => a - b).forEach((p, i) => days.push({ key: study[p], chapters: [chapters[i]], review: false }));
  }
  review.forEach((key) => days.push({ key, chapters: [], review: true }));
  days.forEach((d) => (d.prep = prep.has(d.key)));
  return { days };
}

export const cleanChapters = (text) => {
  const seen = new Set();
  return String(text || "")
    .split(/\r?\n/)
    .map((x) => x.trim().replace(/\s+/g, " ").slice(0, 120))
    .filter((x) => x && !seen.has(x) && seen.add(x))
    .slice(0, 200);
};

/* ---------- קריאת קובץ Word (docx) בדפדפן, בלי ספרייה חיצונית ---------- */
export async function readDocx(buffer) {
  const v = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a docx");
  let p = v.getUint32(e + 16, true);
  const count = v.getUint16(e + 10, true);
  for (let i = 0; i < count; i++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const at = v.getUint32(p + 42, true);
    if (name === "word/document.xml") {
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([bytes.subarray(start, start + size)]);
      const xml = method === 0 ? await raw.text() : await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      return [...doc.getElementsByTagName("w:p")]
        .map((par) => [...par.getElementsByTagName("w:t")].map((t) => t.textContent).join(""))
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw new Error("no document");
}
