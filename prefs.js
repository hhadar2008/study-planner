/* ==================== העדפות מכשיר (נשמרות במכשיר הזה) ====================
   מקום אחד לכל ההגדרות הקטנות, כדי שכל המודולים יקראו אותן מאותו מקור. */

const KEY = "sp_prefs_v1";

export const DEFAULT_PREFS = {
  theme: "auto", // light | dark | auto
  // מראה (מערכת עיצוב v2)
  accent: "blush", // lavender | mint | peach | sky | blush | black | navy | sage | plum | clay | slate
  palette: 3, // 3 = פלטת פסטל, ברירת מחדל ורוד
  font: "rubik", // heebo | assistant | rubik | plex | system
  textSize: "normal", // small | normal | large | xlarge
  carryOver: false, // משימות שלא הושלמו עוברות אוטומטית ליום הבא
  corners: "soft", // sharp | soft | round
  density: "comfortable", // comfortable | compact
  background: "subtle", // subtle | plain | peach | mint | sky | lilac | blush | cream | sand | custom
  bgColor: "#f3eefb", // צבע לרקע "בחירה חופשית"
  notifTimer: true, // סיום טיימר והפסקות
  notifEncourage: true, // עידוד כל כמה דקות
  notifEvents: true, // תזכורות לאירועים
  notifInbox: true, // הודעות מהניהול
  notifChat: true, // הודעות צ'אט בקבוצה
  notifRoom: true, // חברה פתחה חדר לימוד משותף
  dndTimer: true, // "לא להפריע": משתיק את הצ'אט בזמן שהטיימר רץ
  breakMinutes: 50, // תזכורת הפסקה בספירה עולה
  encourageMinutes: 15, // 0 = כבוי
  calendar: "greg", // greg | heb: הלוח הראשי. התאריך השני מוצג תמיד לידו
  sound: true, // צליל עדין בסיום טיימר
  push: false, // התראות גם כשהאפליקציה סגורה (push.js)
  pushToken: "",
};

// צבעים מהפלטה הקודמת → הצבע הקרוב בפלטה החדשה
const OLD_ACCENTS = { indigo: "black", graphite: "black", blue: "navy", teal: "sage", violet: "plum", rose: "clay" };

export function getPrefs() {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY)) || {};
    // מעבר חד-פעמי לפלטת פסטל: מי שלא בחרה צבע בעצמה (שחור = ברירת המחדל הישנה) מקבלת לבנדר
    if (!stored.palette) {
      if (!stored.accent || stored.accent === "black") stored.accent = "lavender";
      stored.palette = 2;
    }
    // מעבר חד-פעמי: ברירת המחדל השתנתה מלבנדר לוורוד
    if (stored.palette < 3) {
      if (stored.accent === "lavender") stored.accent = "blush";
      stored.palette = 3;
    }
    // מעבר חד-פעמי: ברירת המחדל לגופן השתנתה מ-Heebo ל-Rubik
    if (!stored.fontV) {
      if (!stored.font || stored.font === "heebo") stored.font = "rubik";
      stored.fontV = 2;
    }
    const p = { ...DEFAULT_PREFS, ...stored };
    if (OLD_ACCENTS[p.accent]) p.accent = OLD_ACCENTS[p.accent];
    return p;
  } catch (_) {
    return { ...DEFAULT_PREFS };
  }
}

export function setPrefs(patch) {
  const next = { ...getPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch (_) {}
  window.dispatchEvent(new CustomEvent("sp-prefs-changed", { detail: next }));
  return next;
}

/* ==================== ערכת צבעים ==================== */
const media = window.matchMedia?.("(prefers-color-scheme: dark)");

export function resolveDark(theme = getPrefs().theme) {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return Boolean(media?.matches);
}

/* ==================== מראה: צבע, גופן, גודל, פינות, צפיפות, רקע ==================== */
export const FONT_URLS = {
  heebo: "https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800&display=swap",
  assistant: "https://fonts.googleapis.com/css2?family=Assistant:wght@400;500;600;700;800&display=swap",
  rubik: "https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700&display=swap",
  plex: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Hebrew:wght@400;500;600;700&display=swap",
};

export function loadFont(name) {
  const url = FONT_URLS[name];
  if (!url || document.querySelector(`link[data-font="${name}"]`)) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = url;
  l.dataset.font = name;
  document.head.appendChild(l);
}

export function applyAppearance(p = getPrefs()) {
  const root = document.documentElement;
  root.dataset.accent = p.accent || "blush";
  root.dataset.font = p.font || "rubik";
  root.dataset.text = p.textSize || "normal";
  root.dataset.corners = p.corners || "soft";
  root.dataset.density = p.density || "comfortable";
  root.dataset.bg = p.background || "subtle";
  root.style.setProperty("--bg-custom", /^#[0-9a-fA-F]{6}$/.test(p.bgColor || "") ? p.bgColor : "#f3eefb");
  loadFont(root.dataset.font);
}

export function applyTheme(theme = getPrefs().theme) {
  applyAppearance();
  const dark = resolveDark(theme);
  document.documentElement.classList.toggle("dark", dark);
  document.body?.classList.toggle("dark", dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#0d1017" : "#faf8fc");
  return dark;
}

media?.addEventListener?.("change", () => {
  if (getPrefs().theme === "auto") applyTheme("auto");
});
