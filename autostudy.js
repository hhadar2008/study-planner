/* ==================== "היום יש לך ללמוד" ====================
   חישוב בלבד. לא נשמרות משימות: הכול מחושב מחדש מהיומן בכל פעם,
   ולכן כל אירוע שנוסף, זז או נמחק משנה מיד את החלוקה. */

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const ONES = "אבגדהוזחט";
const TENS = "יכלמנסעפצ";
// "ט" → 9, "י״ב" → 12, "15" → 15. מילה שאינה מספר → 0
function toNum(s) {
  const c = String(s).replace(/["'׳״]/g, "");
  if (/^\d{1,3}$/.test(c)) return Number(c);
  if (c === "טו") return 15;
  if (c === "טז") return 16;
  const m = c.match(/^([יכלמנסעפצ])?([אבגדהוזחט])?$/);
  if (!c || !m) return 0;
  return (m[1] ? (TENS.indexOf(m[1]) + 1) * 10 : 0) + (m[2] ? ONES.indexOf(m[2]) + 1 : 0);
}
function toHeb(n) {
  if (n === 15) return 'ט"ו';
  if (n === 16) return 'ט"ז';
  const s = (TENS[Math.floor(n / 10) - 1] || "") + (ONES[(n % 10) - 1] || "");
  return s.length > 1 ? `${s[0]}"${s[1]}` : s;
}

/** "פרק ט", "פרקים א-ה", "פרקים 1, 3, 4" או "חומר: נושא, נושא" */
export function findChapters(text) {
  const t = String(text || "");
  const list = t.match(/חומר\s*:\s*([^\n]+(?:\n[^\n]+)*)/);
  if (list) return [...new Set(list[1].split(/[,\n;]/).map((x) => x.trim()).filter(Boolean))];
  const NUM = `(?:\\d{1,3}|[א-ת]["״][א-ת]|[א-ת]{1,2}['׳]?)(?![א-ת\\d])`;
  const SEP = `\\s*(?:-|–|עד|,\\s*ו?|\\s+ו-?)\\s*`;
  const m = t.match(new RegExp(`פרק(?:ים)?\\s+(${NUM}(?:${SEP}${NUM})*)`));
  if (!m) return [];
  const heb = !/\d/.test(m[1]);
  const parts = m[1].split(new RegExp(`(${SEP})`));
  const nums = [];
  for (let i = 0; i < parts.length; i += 2) {
    const n = toNum(parts[i]);
    if (!n) continue;
    if (/-|–|עד/.test(parts[i - 1] || "") && nums.length) {
      for (let x = nums[nums.length - 1] + 1; x <= n && nums.length < 200; x++) nums.push(x);
    } else nums.push(n);
  }
  return [...new Set(nums)].map((n) => `פרק ${heb ? toHeb(n) : n}`);
}

export function eventKind(ev) {
  if (["exam", "quiz", "mock", "final"].includes(ev.type)) return "exam";
  if (ev.type === "submit") return "submit";
  if (["reminder", "other"].includes(ev.type)) {
    if (/הגשה|להגיש/.test(ev.title || "")) return "submit";
    if (/מבחן|בוחן|מגן/.test(ev.title || "")) return "exam";
  }
  return null;
}

/** מה לומדים היום. מחזיר [{id, title, text, chapter, done, daysLeft}] לפי קרבת התאריך */
export function todayStudy(events, today) {
  if (parse(today).getDay() === 6) return [];
  const blocked = new Set(events.filter((e) => e.type === "off" || eventKind(e) === "exam").map((e) => e.date));
  if (blocked.has(today)) return [];
  const out = [];
  events
    .filter((e) => eventKind(e) && e.date > today && !e.plan?.chapters?.length)
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((ev) => {
      let days = 0;
      for (const d = parse(today); keyOf(d) < ev.date; d.setDate(d.getDate() + 1)) {
        if (d.getDay() !== 6 && !blocked.has(keyOf(d))) days++;
      }
      const all = findChapters(`${ev.title}\n${ev.notes || ""}`);
      const done = ev.autoDone || [];
      const left = all.filter((c) => !done.some((x) => x.c === c));
      const base = { id: ev.id, title: ev.title, daysLeft: Math.round((parse(ev.date) - parse(today)) / 864e5) };
      if (!all.length) {
        // בלי פירוט פרקים מזכירים רק בשבועיים האחרונים
        if (base.daysLeft <= 14) out.push({ ...base, text: `להתכונן ל${ev.title}`, chapters: [] });
        return;
      }
      if (done.some((x) => x.d === today)) return out.push({ ...base, text: "סיימת להיום", chapters: [], done: true });
      const review = eventKind(ev) === "exam" && days > 1 ? 1 : 0;
      const study = days - review;
      if (!left.length) return out.push({ ...base, text: `לחזור על החומר ל${ev.title}`, chapters: [] });
      const chapters = left.slice(0, Math.ceil(left.length / Math.max(1, study)));
      out.push({ ...base, text: `ללמוד ${chapters.join(", ")}`, chapters });
    });
  return out;
}
