/* ==================== לשון זכר/נקבה לפי הזדהות המשתמש/ת ====================
   כל טקסטי האתר כתובים בלשון נקבה. משתמש שבחר "בן" בפרופיל רואה אותם בלשון זכר:
   המנגנון מחליף מילים (פעלים בציווי ובעתיד, תארים ופעלים בהווה) בכל טקסט שמוצג באתר.
   טקסט שהמשתמשים כותבים בעצמם (משימות, צ'אט, פורום, שמות) לא משתנה.
   window.__gender.fix(text) מחזיר טקסט בלשון המשתמש, ו-window.__gender.isMale() אומר מה בחרו. */

const KEY = "sp-gender";
const read = () => {
  try {
    return localStorage.getItem(KEY) === "m" ? "m" : "f";
  } catch {
    return "f";
  }
};
let gender = read();

// צירי מילים: נקבה -> זכר (בפנייה למשתמש/ת)
const WORDS = {
  // ציווי
  בדקי: "בדוק", בחרי: "בחר", בטלי: "בטל", בקשי: "בקש", הדביקי: "הדבק", הוסיפי: "הוסף", הוציאי: "הוצא", הזיני: "הזן",
  הזמיני: "הזמן", החזירי: "החזר", המשיכי: "המשך", הסבירי: "הסבר", העתיקי: "העתק", הפעילי: "הפעל", השתמשי: "השתמש",
  התבססי: "התבסס", התחברי: "התחבר", התחילי: "התחל", התמקדי: "התמקד", הצטרפי: "הצטרף", ודאי: "ודא", חזרי: "חזור",
  חייכי: "חייך", כתבי: "כתוב", לחצי: "לחץ", נסי: "נסה", סמני: "סמן", עדכני: "עדכן", עצרי: "עצור", פתחי: "פתח",
  רשמי: "רשום", שמרי: "שמור", רענני: "רענן", מלאי: "מלא", ראי: "ראה", עני: "ענה", קחי: "קח", צרי: "צור", תני: "תן",
  שימי: "שים", הקלידי: "הקלד", ערכי: "ערוך", קראי: "קרא", שלחי: "שלח", למדי: "למד", חלקי: "חלק", שבי: "שב", גררי: "גרור",
  // עתיד
  תבני: "תבנה", תוסיפי: "תוסיף", תחזירי: "תחזיר", תחכי: "תחכה", תיהני: "תיהנה", תעזרי: "תעזור", תצטרפי: "תצטרף",
  תקבלי: "תקבל", תתחילי: "תתחיל", תתפלאי: "תתפלא", תגידי: "תגיד", תראי: "תראה", שתאשרי: "שתאשר", שתבחרי: "שתבחר",
  שתודי: "שתודה", שתמסרי: "שתמסור", שתסיימי: "שתסיים", שתשאלי: "שתשאל", כשתשאלי: "כשתשאל", תמסרי: "תמסור",
  // תארים ופעלים בהווה
  חזקה: "חזק", יכולה: "יכול", ראויה: "ראוי", מתקדמת: "מתקדם", לומדת: "לומד", מרגישה: "מרגיש", חושבת: "חושב",
  חייבת: "חייב", מסוגלת: "מסוגל", צריכה: "צריך", מחליטה: "מחליט", נותנת: "נותן", מוכנה: "מוכן", מחוברת: "מחובר",
  מתמידה: "מתמיד", חוזרת: "חוזר", סוגרת: "סוגר", פותחת: "פותח", יודעת: "יודע", מתקשות: "מתקשים", ממשיכות: "ממשיכים",
  כולן: "כולם", לעצמה: "לעצמו", שנרשמת: "שנרשמת", מתחילה: "מתחיל", קוראת: "קורא",
  משדרת: "משדר", שולטת: "שולט", שולחת: "שולח", משתמשת: "משתמש",
  // חברות הקבוצה: הלשון הכללית בזכר
  חברות: "חברים", חברה: "חבר", אחת: "אחד",
};
const WORD_KEYS = Object.keys(WORDS).filter((w) => !["חברה", "אחת", "שנרשמת"].includes(w));
// מילים שמוחלפות רק בצירופים (כדי לא לפגוע במשמעות אחרת): "אחת" = כל אחת/אף אחת, "חברה" = כל חברה
const PHRASES = [
  [/(?<![א-ת])(ו|כש|ש)?את(?= (?:כבר |לא )?(?:בכיתה|בקבוצה|בחזרה|בתוך|משדרת)(?![א-ת]))/g, "$1אתה"],
  [/(?<![א-ת])(מי שמתמיד(?:ה)?, )מגיעה(?![א-ת])/g, "$1מגיע"],
  [/(?<![א-ת])כל אחת(?![א-ת])/g, "כל אחד"],
  [/(?<![א-ת])אף אחת(?![א-ת])/g, "אף אחד"],
  [/(?<![א-ת])לאף אחת(?![א-ת])/g, "לאף אחד"],
  [/(?<![א-ת])כל חברה(?![א-ת])/g, "כל חבר"],
  [/(?<![א-ת])חברות (הקבוצה|הכיתה)(?![א-ת])/g, "חברי $1"],
  [/(?<![א-ת])מה היא לומדת(?![א-ת])/g, "מה הוא לומד"],
  [/(?<![א-ת])לה את הקוד(?![א-ת])/g, "לו את הקוד"],
  [/(?<![א-ת])מי שחוזרת(?![א-ת])/g, "מי שחוזר"],
  [/(?<![א-ת])מי ש(סוגרת|מתמידה|יודעת)(?![א-ת])/g, (m, v) => "מי ש" + WORDS[v]],
  [/(?<![א-ת])(מחוברת|מחובר) בתור/g, "מחובר בתור"],
];
// "את" הוא כינוי גוף כשהוא לפני פועל/תואר, ולא סימן מושא. המילה שאחריו מומרת גם היא
const AFTER_PRONOUN = { ...WORDS, מגיעה: "מגיע", ממשיכה: "ממשיך", מצליחה: "מצליח", מקבלת: "מקבל", מחליטה: "מחליט", עושה: "עושה", בונה: "בונה", שם: "שם", לבד: "לבד", בסדר: "בסדר", הצלחת: "הצלחת", עשית: "עשית", למדת: "למדת", סיימת: "סיימת" };
const PRONOUN = new RegExp(`(?<![א-ת])(ש?)את(\\s+(?:(?:לא|גם|כבר|באמת)\\s+)?)(${Object.keys(AFTER_PRONOUN).join("|")})(?![א-ת])`, "g");
const WORD_RE = new RegExp(`(?<![א-ת])((?:ו|וש|ש|כש)?)(${WORD_KEYS.join("|")})(?![א-ת])`, "g");

export function toMasculine(text) {
  if (!text || !/[א-ת]/.test(text)) return text;
  let s = String(text);
  s = s.replace(/\(את\)/g, "(אתה)");
  s = s.replace(PRONOUN, (m, pre, gap, w) => pre + "אתה" + gap + AFTER_PRONOUN[w]);
  PHRASES.forEach(([re, to]) => (s = s.replace(re, to)));
  s = s.replace(WORD_RE, (m, pre, w) => pre + WORDS[w]);
  return s;
}

const fix = (t) => (gender === "m" ? toMasculine(t) : t);
const SKIP = "input,textarea,select,script,style,[contenteditable],.task-title,.task-text,.parking-text,.pl-text,.mt,.mt-title,.forum-hw-text,.flash-text,.chat-text,.chat-msg,.chat-name,.member-name,.member-status,.wm-name,.wc-name,.material-item,.subtask-label,.subtask-left,.step,[data-ugc]";
const ATTRS = ["placeholder", "title", "aria-label"];

function fixNode(root) {
  if (gender !== "m" || !root) return;
  if (root.nodeType === 3) {
    const p = root.parentElement;
    if (p && !p.closest(SKIP)) {
      const n = toMasculine(root.nodeValue);
      if (n !== root.nodeValue) root.nodeValue = n;
    }
    return;
  }
  if (root.nodeType !== 1 || root.closest?.(SKIP)) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n;
  const list = [];
  while ((n = w.nextNode())) list.push(n);
  list.forEach((t) => {
    const v = toMasculine(t.nodeValue);
    if (v !== t.nodeValue) t.nodeValue = v;
  });
  [root, ...root.querySelectorAll("[placeholder],[title],[aria-label]")].forEach((el) => {
    if (el.closest?.(SKIP) && !el.matches?.("input,textarea")) return;
    ATTRS.forEach((a) => {
      const v = el.getAttribute?.(a);
      if (v) {
        const nv = toMasculine(v);
        if (nv !== v) el.setAttribute(a, nv);
      }
    });
  });
}

let observer = null;
function start() {
  observer?.disconnect();
  document.documentElement.dataset.gender = gender; // לערכת הצבעים ב-CSS
  if (gender !== "m") return;
  fixNode(document.body);
  observer = new MutationObserver((muts) => {
    muts.forEach((m) => {
      if (m.type === "characterData") fixNode(m.target);
      m.addedNodes.forEach((n) => fixNode(n));
    });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

function setGender(g) {
  const next = g === "m" ? "m" : "f";
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* אין אחסון מקומי */
  }
  return next;
}

window.__gender = {
  fix,
  isMale: () => gender === "m",
  // נקרא מהפרופיל כשהנתון מגיע מהענן; מחזיר true אם הלשון השתנתה ואז כדאי לטעון מחדש
  sync(g) {
    const next = g === "m" ? "m" : "f";
    const changed = next !== gender;
    setGender(next);
    gender = next;
    if (changed) {
      if (next === "m") start();
      else location.reload(); // חזרה לנקבה: הטקסטים המוחלפים נטענים מחדש
    }
    return changed;
  },
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
