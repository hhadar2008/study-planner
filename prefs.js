/* ==================== העדפות מכשיר (נשמרות במכשיר הזה) ====================
   מקום אחד לכל ההגדרות הקטנות, כדי שכל המודולים יקראו אותן מאותו מקור. */

const KEY = "sp_prefs_v1";

export const DEFAULT_PREFS = {
  theme: "auto", // light | dark | auto
  notifTimer: true, // סיום טיימר והפסקות
  notifEncourage: true, // עידוד כל כמה דקות
  notifEvents: true, // תזכורות לאירועים
  notifInbox: true, // הודעות מהניהול
  notifChat: true, // הודעות צ'אט בקבוצה
  notifRoom: true, // חברה פתחה חדר לימוד משותף
  dndTimer: true, // "לא להפריע": משתיק את הצ'אט בזמן שהטיימר רץ
  breakMinutes: 50, // תזכורת הפסקה בספירה עולה
  encourageMinutes: 15, // 0 = כבוי
  sound: true, // צליל עדין בסיום טיימר
  push: false, // התראות גם כשהאפליקציה סגורה (push.js)
  pushToken: "",
};

export function getPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) };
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

export function applyTheme(theme = getPrefs().theme) {
  const dark = resolveDark(theme);
  document.documentElement.classList.toggle("dark", dark);
  document.body?.classList.toggle("dark", dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#0d1017" : "#f3f5f8");
  return dark;
}

media?.addEventListener?.("change", () => {
  if (getPrefs().theme === "auto") applyTheme("auto");
});
