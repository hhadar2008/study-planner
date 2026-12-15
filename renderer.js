import { auth, db } from "./firebase-config.js";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  addDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { getPrefs, setPrefs, applyTheme, resolveDark } from "./prefs.js";
import { renderSections, plainText, splitTitle } from "./msgformat.js";
import { noteAuthFailure, recentAuthFailures, clearAuthFailures, showLoginTrouble } from "./auth-help.js";
import { notify, chime, requestNotifPermission, notifPermission } from "./notify.js";

const STORAGE_KEY = "study_planner_pwa_v1";
const VISITOR_KEY = "sp_visitor_id";

/* ==================== קבועים ==================== */
const CATEGORIES = [
  { id: "study", label: "לימוד", icon: "i-book" },
  { id: "write", label: "סיכום וכתיבה", icon: "i-pen" },
  { id: "practice", label: "תרגול ומבחנים", icon: "i-target" },
  { id: "personal", label: "אישי", icon: "i-user" },
  { id: "health", label: "מנוחה ובריאות", icon: "i-heart" },
];

const TONE_COUNT = 8; // מספר הגוונים השונים לכרטיסי משימה
const POINTS = { task: 10, sub: 3, focus: 15, dayBonus: 20, comeback: 5 };
const FOCUS_BLOCK = 25 * 60;

const DEFAULT_REWARDS = [
  { title: "כוס קפה טובה בבית הקפה האהוב", cost: 100 },
  { title: "ערב סרט בלי רגשות אשמה", cost: 250 },
  { title: "ארוחה טובה בחוץ", cost: 450 },
  { title: "קנייה קטנה שרצית מזמן", cost: 700 },
  { title: "יום חופש מלא מלימודים", cost: 1000 },
  { title: "יום כיף עם חברות", cost: 1500 },
];

const TREAT_MESSAGES = [
  "עבדת קשה בתקופה האחרונה. מגיע לך פינוק, באמת.",
  "אחרי תקופה לא קלה, זה הזמן לעצור לרגע ולפנק את עצמך.",
  "ההתמדה שלך הביאה אותך עד לכאן. תיהני מזה בלב שלם.",
  "לא ויתרת גם כשהיה קשה. הפינוק הזה הוא שלך.",
  "צעד אחרי צעד, בלי רעש. הגיע הזמן לחגוג קצת.",
];

const SMALL_WINS = [
  "יופי של התקדמות, ממשיכים ככה.",
  "עוד צעד קטן מאחורייך.",
  "רואים את ההשקעה. כל הכבוד.",
  "הקצב שלך מצוין היום.",
];

const DAY_LINES = [
  "משימה אחת בכל פעם. זה מספיק.",
  "התחלה קטנה עדיפה על תוכנית מושלמת.",
  "מה הצעד הכי קטן שאפשר לעשות עכשיו?",
  "היום לא צריך להיות מושלם, רק להתקדם.",
  "כל עמוד שנלמד היום הוא פחות עמוד לדאוג ממנו מחר.",
  "את לא חייבת להרגיש מוכנה כדי להתחיל. ההתחלה היא זו שמכינה אותך.",
  "עשרים דקות של ריכוז שוות יותר משעתיים של חצי-למידה.",
  "גם יום איטי הוא יום שבו התקדמת.",
  "הקושי שאת מרגישה עכשיו הוא הסימן שאת לומדת משהו חדש.",
  "אין צורך להבין הכול בבת אחת. מספיק להבין את הדבר הבא.",
  "הפסקה קטנה היא חלק מהלמידה, לא ויתור עליה.",
  "מי שחוזרת על החומר מעט בכל יום, יודעת אותו הרבה יותר טוב מי שמנסה בלילה האחרון.",
  "טעות היא דרך לגלות מה עוד צריך לתרגל.",
  "את בונה את העתיד שלך בצעדים קטנים, ובדיוק היום הוספת עוד אחד.",
  "כשקשה להתחיל, אפשר להבטיח לעצמך חמש דקות בלבד. בדרך כלל ממשיכים.",
  "ההתמדה שלך חשובה יותר מהמהירות שלך.",
  "סדר קטן על השולחן הוא סדר קטן בראש.",
  "לא צריך להשוות את עצמך לאף אחת. הדרך שלך היא שלך.",
  "כל משימה שסימנת היא הוכחה שאת מסוגלת.",
  "מותר לבקש עזרה. גם זו דרך חכמה ללמוד.",
  "שבי, פתחי, והתחילי. את השאר ההתקדמות תעשה בשבילך.",
  "מי שיודעת מה היא לומדת היום, לומדת בשקט.",
  "לא חייבים להיות בשיא כוחות כדי להתקדם, מספיק להיות בדרך.",
  "מה שקשה היום יהיה מוכר מחר, ומובן מחרתיים.",
  "את חזקה יותר ממה שאת חושבת, והיום תקבלי עוד הוכחה.",
  "הפחד מהמבחן קטן כשהחומר מוכר. קחי עוד צעד קטן להכרה.",
  "סיכום קצר במילים שלך שווה יותר מעשר קריאות.",
  "היום אפשר לעשות את הדבר הקשה קודם, ואז כל השאר מרגיש קל.",
  "שינה טובה היא חלק מתוכנית הלימודים.",
  "כוס מים, נשימה עמוקה, וממשיכים.",
  "אם הלכת לאיבוד, חזרי לצעד הקטן הבא. הוא תמיד שם.",
  "החלטה קטנה בבוקר מכוונת את כל היום.",
  "את לא לבד בזה. כולן מתקשות לפעמים, וממשיכות.",
  "כל פעם שחזרת ללימודים אחרי הסחת דעת, חיזקת את הריכוז שלך.",
  "התקדמות קטנה ביום, ובעוד חודש תתפלאי כמה עשית.",
  "אין חומר שאי אפשר ללמוד, יש חומר שעוד לא פירקנו לחלקים.",
  "הרשימה ארוכה? נבחר דבר אחד, ונתחיל ממנו.",
  "גם כשלא בא לך, את יכולה לבחור להתחיל. הבחירה הזו שלך.",
  "הישגים נבנים משגרה, לא מהשראה.",
  "תני לעצמך קרדיט על מה שכבר למדת.",
  "יום שבו למדת, גם מעט, הוא יום שלא הלך לאיבוד.",
  "אל תחכי למצב רוח מושלם. תתחילי, והוא יגיע.",
  "כשהראש מלא, רשמי את המחשבות בחניית המחשבות וחזרי למשימה.",
  "הלמידה שלך היא מתנה שאת נותנת לעצמך.",
  "שאלה טובה היא כבר חצי הבנה.",
  "מי שסוגרת היום משימה קטנה, פותחת לעצמה מחר דלת גדולה.",
  "את לא צריכה ללמוד את הכול היום. רק את מה שתכננת.",
  "חזרה קצרה בערב נשארת בזיכרון הרבה יותר זמן.",
  "כל תחילה קשה, וכל המשך קל ממנה.",
  "הקשב שלך הוא כוח. תני לו לנוח ואז תחזירי אותו לעבודה.",
  "הצלחה היא לא ציון. היא לדעת שעשית את מה שהיית מסוגלת לו היום.",
  "בעזרת ה', צעד אחר צעד, את מגיעה לשם.",
  "כשהמשימה גדולה, חלקי אותה לצעדים קטנים, ורק אחר כך תתחילי.",
  "האחריות שלך על הלימודים היא הסימן שלך לבגרות.",
  "גם כשנדמה שלא התקדמת, הידע נבנה בשקט.",
  "חייכי, התחילי, והמשיכי עד שתסיימי את מה שתכננת להיום.",
  "הלימוד של היום הוא ההשקעה שתודי לעצמך עליה בעוד כמה שבועות.",
  "תתחילי מהחלק הכי קל במשימה, ותראי איך הגלגל מתחיל להסתובב.",
  "מי שמתמידה, מגיעה. זה פשוט כל כך.",
  "את ראויה להצלחה, וההצלחה נבנית מימים כמו היום.",
  "גם מבחן גדול הוא אוסף של שאלות קטנות. את יכולה עם כל אחת מהן.",
  "סיימת צעד קטן? עצרי רגע, ותגידי לעצמך כל הכבוד.",
  "המשימה של היום היא לא להיות מושלמת אלא להיות עקבית.",
  "בכל פעם שאת מחליטה ללמוד, את מחליטה על עצמך.",
  "עוד קצת כוח, ועוד צעד אחד. את שם.",
];

const HEBREW_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const HEBREW_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

/* ==================== מצב ==================== */
let appData = {
  days: {},
  parkingLot: [],
  darkMode: false,
  points: 0,
  pointsLog: [],
  pointsByDay: {},
  focus: {},
  rewards: [],
  events: [],
  lastCat: "study",
  lastActive: null,
};

// כשמוסיפים צעד קטן מציירים מחדש את הרשימה בלי להפעיל שוב את אנימציית הכניסה של כל הכרטיסים והצעדים.
// רק הצעד החדש עצמו נכנס באנימציה.
let quietRender = false;
let freshSubId = null;

let selectedDate = new Date();
let selectedYear = selectedDate.getFullYear();
let tunnelTaskId = null;
let editingTaskId = null;
let editingTaskCat = "study";
let activeFilter = "all";
let currentView = "daily";
let pendingRewards = [];

// טיימר
let timerMode = "flow";
let timerRunning = false;
let elapsedSeconds = 0;
let flowBreakLimit = (getPrefs().breakMinutes || 50) * 60;
let countdownMinutes = 50;
let remainingSeconds = 50 * 60;

const $ = (id) => document.getElementById(id);
const icon = (name, cls = "ic") =>
  `<svg class="${cls}"><use href="#${name}"/></svg>`;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
// מספר היום מאז 1.1.2026, כדי שהמשפט היומי יתחלף בכל יום ויהיה זהה לכולן באותו תאריך
const dailyLine = (d) => {
  const day = Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2026, 0, 1)) / 86400000);
  return DAY_LINES[((day % DAY_LINES.length) + DAY_LINES.length) % DAY_LINES.length];
};
const uid = () => String(Date.now()) + Math.random().toString(36).slice(2, 6);
const cleanForFirestore = (obj) => JSON.parse(JSON.stringify(obj));

// מזהה למכשיר/לשונית: מאפשר להתעלם מ"הד" של הכתיבות שלנו עצמנו מהענן
const CLIENT_ID = (() => {
  try {
    let id = sessionStorage.getItem("sp_client_id");
    if (!id) {
      id = "c_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      sessionStorage.setItem("sp_client_id", id);
    }
    return id;
  } catch (_) {
    return "c_" + Math.random().toString(36).slice(2, 10);
  }
})();
// Firestore מחזיר שדות ממויינים לפי א"ב, לכן משווים בצורה שלא תלויה בסדר המפתחות
const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === "object"
      ? Object.keys(v).sort().reduce((o, k) => ((o[k] = sortKeys(v[k])), o), {})
      : v;
const stable = (v) => JSON.stringify(sortKeys(v));

/* ==================== Firebase: התחברות ומעקב ==================== */
function getVisitorId() {
  let id = localStorage.getItem(VISITOR_KEY);
  if (!id) {
    id = "v_" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(VISITOR_KEY, id);
  }
  return id;
}

async function logActivity(type, details = "-", overrideUid = null) {
  try {
    const activeUid = overrideUid || auth.currentUser?.uid || getVisitorId();
    await addDoc(collection(db, "events"), {
      type,
      details,
      userId: activeUid,
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Firestore log failed:", err);
  }
}

/* ==================== הודעה גלובלית: מוצגת פעם אחת בלבד ==================== */
const ANN_SEEN_PREFIX = "sp_ann_seen_";
let annCheckBusy = false;

function hashText(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return "t" + Math.abs(h).toString(36);
}

function hideGlobalAnnouncement() {
  const banner = $("globalAnnouncement");
  if (!banner) return;
  banner.classList.add("hidden");
  banner.innerHTML = "";
}

$("globalAnnouncement")?.addEventListener("click", (e) => {
  if (e.target.closest("[data-ann-ok]")) hideGlobalAnnouncement();
});

async function loadGlobalAnnouncement(user = auth.currentUser) {
  const banner = $("globalAnnouncement");
  if (!banner || !user || annCheckBusy) return;
  annCheckBusy = true;
  try {
    let snap = await getDoc(doc(db, "settings", "announcement"));
    if (!snap.exists()) snap = await getDoc(doc(db, "announcements", "global"));
    if (!snap.exists()) return;

    const data = snap.data();
    const msg = String(data.text || data.message || "").trim();
    const announcementTitle = (splitTitle(msg, data.title).title || "הודעת מערכת").slice(0, 120);
    if (!Boolean(data.active ?? data.enabled) || !msg) return;

    const annId = String(
      data.id || data.updatedAt?.toMillis?.() || hashText(msg),
    );
    const seenKey = ANN_SEEN_PREFIX + user.uid;
    if (localStorage.getItem(seenKey) === annId) return;

    const itemRef = doc(db, "users", user.uid, "inbox", "ann_" + annId);
    try {
      if ((await getDoc(itemRef)).exists()) {
        localStorage.setItem(seenKey, annId);
        return;
      }
    } catch (_) {
      /* ממשיכים: נסמוך על הסימון המקומי */
    }

    localStorage.setItem(seenKey, annId);
    banner.innerHTML = `<article class="announcement-card" role="region" aria-label="הודעת מערכת">
      <div class="announcement-card-head">
        <span class="announcement-label">${icon("i-bell")} הודעת מערכת</span>
        <button type="button" class="btn btn-icon btn-sm announcement-close" data-ann-ok aria-label="סגירת ההודעה" title="סגירה">${icon("i-x")}</button>
      </div>
      <h2 class="announcement-title">${escapeHtml(announcementTitle)}</h2>
      <div class="announcement-richtext msg-rich">${renderSafeMarkdown(msg)}</div>
      <div class="announcement-actions"><button type="button" class="btn btn-dark btn-sm" data-ann-ok>הבנתי</button></div>
    </article>`;
    banner.classList.remove("hidden");
    sendBrowserNotification(announcementTitle, plainTextForNotification(msg), "inbox");

    try {
      await setDoc(itemRef, {
        type: "announcement",
        title: announcementTitle,
        text: msg,
        status: "unread",
        annId,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn("Saving announcement to inbox failed:", err);
      localInbox.push({
        id: "local_" + annId,
        local: true,
        type: "announcement",
        title: announcementTitle,
        text: msg,
        status: "unread",
        createdAt: new Date(),
      });
      renderInbox();
    }
  } catch (err) {
    console.warn("Announcement fetch failed:", err);
  } finally {
    annCheckBusy = false;
  }
}

let lastAnnCheck = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !auth.currentUser) return;
  if (Date.now() - lastAnnCheck < 60000) return;
  lastAnnCheck = Date.now();
  loadGlobalAnnouncement(auth.currentUser);
});

/* ==================== התחברות Google (Popup + Redirect + הגנת דפדפן פנימי) ==================== */
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
let authInProgress = false;
const REDIRECT_FLAG = "sp_auth_redirect_pending";
// האם הגענו עכשיו חזרה מהפניה (redirect) של Google
const redirectPending =
  Date.now() - Number(localStorage.getItem(REDIRECT_FLAG) || 0) < 120000;

function isInAppBrowser() {
  const ua = navigator.userAgent || navigator.vendor || window.opera || "";
  return /FBAN|FBAV|Instagram|WhatsApp|Line|TikTok|Snapchat|Telegram|wv/i.test(
    ua,
  );
}

function initAuthGuardUI() {
  const banner = $("inapp-browser-banner");
  const copyBtn = $("btn-copy-app-link");
  const chromeBtn = $("btn-open-chrome");

  if (isInAppBrowser()) {
    banner?.classList.remove("hidden");
    if ($("gateError")) {
      $("gateError").textContent =
        "נראה שפתחת את הקישור מתוך וואטסאפ או אפליקציה אחרת. העתיקי את הקישור למעלה ופתחי ב-Chrome או ב-Safari.";
    }
    if (/Android/i.test(navigator.userAgent) && chromeBtn) {
      chromeBtn.classList.remove("hidden");
      chromeBtn.onclick = () => {
        const cleanUrl = window.location.href.replace(/^https?:\/\//, "");
        window.location.href = `intent://${cleanUrl}#Intent;scheme=https;package=com.android.chrome;end`;
      };
    }
  }

  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
      } catch (_) {
        const tmp = document.createElement("textarea");
        tmp.value = window.location.href;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        tmp.remove();
      }
      copyBtn.textContent = "הקישור הועתק! הדביקי בדפדפן ✓";
    };
  }
}

/* ---- בדיקת זמינות שירותי ההתחברות (סינונים כמו נטפרי חוסמים אותם) ---- */
function loadScriptProbe(src, testFn, timeout = 6000) {
  return new Promise((resolve) => {
    if (testFn()) return resolve(true);
    const s = document.createElement("script");
    const timer = setTimeout(() => {
      s.remove();
      resolve(false);
    }, timeout);
    s.onload = () => {
      clearTimeout(timer);
      resolve(Boolean(testFn()));
    };
    s.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    s.src = src;
    document.head.appendChild(s);
  });
}

async function fetchProbe(url, timeout = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    await fetch(url, { mode: "no-cors", signal: ctrl.signal, cache: "no-store" });
    return true;
  } catch (_) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function googleAuthReachable() {
  const results = await Promise.all([
    loadScriptProbe("https://apis.google.com/js/api.js", () => window.gapi),
    fetchProbe("https://identitytoolkit.googleapis.com/"),
    fetchProbe("https://securetoken.googleapis.com/"),
  ]);
  return results.every(Boolean);
}

function showGuestOption(msg) {
  if (msg && $("gateError")) $("gateError").textContent = msg;
  $("gateChecking")?.classList.add("hidden");
  $("gateLogin")?.classList.remove("hidden");
  $("btnGateGuest")?.classList.remove("hidden");
}

function enterGuestMode() {
  localStorage.setItem("sp_guest", "1");
  $("loginGate")?.classList.add("hidden");
  showToast("נכנסת בלי התחברות. הנתונים נשמרים רק במכשיר הזה", "i-user");
}
$("btnGateGuest")?.addEventListener("click", enterGuestMode);

function setAuthButtonsBusy(busy) {
  authInProgress = busy;
  const gateBtn = $("btnGateGoogle");
  const gateTxt = $("btnGateGoogleText");
  const deskBtn = $("btnGoogleAuth");
  const topBtn = $("btnGoogleAuthTop");

  if (gateBtn) gateBtn.disabled = busy;
  if (deskBtn) deskBtn.disabled = busy;
  if (topBtn) topBtn.disabled = busy;
  if (gateTxt) gateTxt.textContent = busy ? "מתחברת..." : "המשך עם Google";
}

async function handleGoogleAuthClick() {
  if (authInProgress) return;

  if (auth.currentUser) {
    await signOut(auth);
    localStorage.removeItem("sp_guest");
    showToast("התנתקת מהחשבון", "i-user");
    return;
  }

  if (isInAppBrowser()) {
    $("inapp-browser-banner")?.classList.remove("hidden");
    const msg =
      "Google חוסם התחברות מתוך דפדפן פנימי (וואטסאפ/אינסטגרם). העתיקי את הקישור מהפס הצהוב למעלה ופתחי ב-Chrome או Safari.";
    if ($("gateError")) $("gateError").textContent = msg;
    showToast("יש לפתוח בדפדפן Chrome או Safari", "i-lock");
    return;
  }

  if ($("gateError")) $("gateError").textContent = "";
  setAuthButtonsBusy(true);

  // לפני שמעבירים לדף של Google: בודקים שהשירותים נגישים ברשת הזו
  if (!(await googleAuthReachable())) {
    setAuthButtonsBusy(false);
    showGuestOption(
      "נראה שהרשת או הסינון שלך (למשל נטפרי) חוסמים את שירותי ההתחברות של Google. אפשר להתחבר באימייל וסיסמה, לבקש מהסינון לפתוח את הכתובות, או להמשיך בלי התחברות.",
    );
    noteAuthFailure("unreachable");
    showLoginTrouble(true);
    return;
  }

  const popupStarted = Date.now();
  try {
    const res = await signInWithPopup(auth, googleProvider);
    clearAuthFailures();
    const label = res.user.email || res.user.displayName || "משתמשת Google";
    await logActivity("התחברות עם Google", label, res.user.uid);
    showToast(
      `מחוברת בתור ${res.user.displayName || res.user.email}`,
      "i-check",
    );
  } catch (err) {
    const code = err?.code || "unknown";
    if (
      code === "auth/popup-closed-by-user" ||
      code === "auth/cancelled-popup-request"
    ) {
      // חלון שנסגר אחרי זמן ארוך = כנראה הוצג בו דף חסימה של הסינון
      if (code === "auth/popup-closed-by-user" && Date.now() - popupStarted > 8000) {
        noteAuthFailure("popup-closed");
      }
      return;
    }
    // אם הדפדפן או מצב אפליקציה מותקנת (PWA) חוסמים חלון קופץ -> עוברים ל-Redirect.
    // אבל רק אם לא נכשלה כבר הפניה לאחרונה: אחרת זו בדיוק לולאת "נטען-מתרענן-חוזר להתחברות".
    if (
      (code === "auth/popup-blocked" ||
        code === "auth/operation-not-supported-in-this-environment" ||
        code === "auth/web-storage-unsupported") &&
      recentAuthFailures() > 0
    ) {
      noteAuthFailure(code);
      showLoginTrouble(true);
      return;
    }
    if (
      code === "auth/popup-blocked" ||
      code === "auth/operation-not-supported-in-this-environment" ||
      code === "auth/web-storage-unsupported"
    ) {
      try {
        localStorage.setItem(REDIRECT_FLAG, String(Date.now()));
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirErr) {
        localStorage.removeItem(REDIRECT_FLAG);
        console.error("Redirect sign-in error:", redirErr);
      }
    }
    const messages = {
      "auth/unauthorized-domain":
        "הדומיין של האתר לא מורשה ב-Firebase (Authentication > Settings > Authorized domains)",
      "auth/operation-not-allowed":
        "כניסת Google לא מופעלת ב-Firebase (Authentication > Sign-in method)",
      "auth/network-request-failed":
        "אין חיבור לאינטרנט, בדקי את הרשת ונסי שוב",
      "auth/invalid-api-key": "מפתח ה-API ב-firebase-config.js לא תקין",
      "auth/account-exists-with-different-credential":
        "קיים כבר חשבון עם האימייל הזה בשיטת התחברות אחרת",
    };
    const errText = `${messages[code] || "שגיאה בהתחברות עם Google"} [${code}]`;
    showToast(errText, "i-lock");
    showGuestOption(errText);
    if (code === "auth/network-request-failed" || code === "auth/internal-error" || code === "unknown") {
      noteAuthFailure(code);
    }
    console.error("Google sign-in error:", err);
  } finally {
    setAuthButtonsBusy(false);
  }
}

(async () => {
  const wasPending = redirectPending;
  try {
    const res = await getRedirectResult(auth);
    localStorage.removeItem(REDIRECT_FLAG);
    if (res?.user) {
      clearAuthFailures();
      const label = res.user.email || res.user.displayName || "משתמשת Google";
      await logActivity("התחברות עם Google", label, res.user.uid);
      showToast(
        `מחוברת בתור ${res.user.displayName || res.user.email}`,
        "i-check",
      );
      return;
    }
    // חזרנו מההפניה אבל אין משתמשת: הדפדפן כנראה חסם אחסון בין אתרים
    if (wasPending) {
      await auth.authStateReady?.();
      if (!auth.currentUser) {
        const msg =
          "ההתחברות עם Google לא הושלמה. אם יש לך סינון (כמו נטפרי), כנראה שכתובת ההתחברות חסומה. אפשר להתחבר באימייל וסיסמה, או לראות למטה מה לבקש מהסינון.";
        showGuestOption(msg);
        noteAuthFailure("redirect-returned-empty");
        showLoginTrouble(true);
      }
    }
  } catch (err) {
    localStorage.removeItem(REDIRECT_FLAG);
    if (err && err.code !== "auth/popup-closed-by-user") {
      noteAuthFailure(err.code || "redirect-error");
      console.error("Redirect auth error:", err);
      if ($("gateError")) {
        $("gateError").textContent =
          `שגיאה בהשלמת ההתחברות [${err.code || "error"}]`;
      }
    }
  }
})();

// מהסרגל: מחוברת = התנתקות; לא מחוברת = מסך ההתחברות המלא (Google, אימייל, עזרה בסינון)
const sideAuthClick = () =>
  auth.currentUser ? handleGoogleAuthClick() : window.__authHelp?.openLoginGate();
$("btnGoogleAuth")?.addEventListener("click", sideAuthClick);
$("btnGoogleAuthTop")?.addEventListener("click", sideAuthClick);
$("btnGateGoogle")?.addEventListener("click", handleGoogleAuthClick);

async function registerUser(user) {
  let pendingName = "";
  try {
    pendingName =
      localStorage.getItem("sp_pending_name_" + user.uid) ||
      localStorage.getItem("sp_pending_signup_name") ||
      "";
  } catch (_) {}
  if (!pendingName && sessionStorage.getItem("sp_user_registered") === user.uid) return;
  try {
    const ref = doc(db, "users", user.uid);
    const snap = await getDoc(ref);
    const existing = snap.exists() ? snap.data() : {};
    const resolvedName = (pendingName || user.displayName || existing.name || "").trim();
    const data = {
      name: resolvedName,
      email: user.email || existing.email || "",
      photoURL: user.photoURL || existing.photoURL || "",
      authProvider: user.providerData?.[0]?.providerId || existing.authProvider || "",
      lastSeen: serverTimestamp(),
    };
    if (!snap.exists()) data.createdAt = serverTimestamp();
    await setDoc(ref, data, { merge: true });
    sessionStorage.setItem("sp_user_registered", user.uid);
    if (pendingName) {
      try {
        localStorage.removeItem("sp_pending_name_" + user.uid);
      } catch (_) {}
    }
  } catch (err) {
    console.warn("User registration failed:", err);
  }
}

/* ==================== סנכרון מלא של המשתמש מול Firestore ==================== */
// שומר ומסנכרן בזמן אמת את כל נתוני המשתמשת:
//   users/{uid}            - נקודות, יומן נקודות, נקודות לפי יום, מיקוד, רצף, פינוקים, חניית מחשבות והגדרות
//   users/{uid}/days/{יום} - כל המשימות והצעדים הקטנים של כל יום
let syncTimer = null;
let syncedUid = null;
let syncedDays = {};
let userDocUnsub = null;
let userDaysUnsub = null;
let isApplyingRemote = false;

function scheduleSync(delay = 1500) {
  if (!auth.currentUser || isApplyingRemote) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncToCloud();
  }, delay);
}

function mergeTasksList(localTasks = [], cloudTasks = []) {
  const map = new Map();
  cloudTasks.forEach((t) => {
    if (t?.id) map.set(t.id, cleanForFirestore(t));
  });
  localTasks.forEach((lt) => {
    if (!lt?.id) return;
    const ct = map.get(lt.id);
    if (!ct) {
      map.set(lt.id, cleanForFirestore(lt));
      return;
    }
    const localNewer = (lt.updatedAt || 0) >= (ct.updatedAt || 0);
    const primary = localNewer ? lt : ct;
    const secondary = localNewer ? ct : lt;

    const subMap = new Map();
    (secondary.subtasks || []).forEach((s) => {
      if (s?.id) subMap.set(s.id, cleanForFirestore(s));
    });
    (primary.subtasks || []).forEach((s) => {
      if (!s?.id) return;
      const other = subMap.get(s.id);
      subMap.set(
        s.id,
        cleanForFirestore({
          ...s,
          done: Boolean(s.done || other?.done),
          awarded: Boolean(s.awarded || other?.awarded),
        }),
      );
    });

    const mergedSubs = Array.from(subMap.values());
    const done =
      mergedSubs.length > 0
        ? mergedSubs.every((s) => s.done)
        : Boolean(lt.done || ct.done);

    map.set(
      lt.id,
      cleanForFirestore({
        ...primary,
        done,
        awarded: Boolean(lt.awarded || ct.awarded),
        subtasks: mergedSubs,
      }),
    );
  });
  return Array.from(map.values());
}

function mergeRewardsList(localRewards = [], cloudRewards = []) {
  const map = new Map();
  const keyOf = (r) => `${r.title}__${r.cost}`;
  cloudRewards.forEach((r) => {
    if (r?.title) map.set(keyOf(r), cleanForFirestore(r));
  });
  localRewards.forEach((r) => {
    if (!r?.title) return;
    const k = keyOf(r);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, cleanForFirestore(r));
    } else {
      map.set(
        k,
        cleanForFirestore({
          ...existing,
          notified: Boolean(existing.notified || r.notified),
          claimed: Boolean(existing.claimed || r.claimed),
        }),
      );
    }
  });
  return Array.from(map.values());
}

function mergeParkingList(localList = [], cloudList = []) {
  const map = new Map();
  cloudList.forEach((p) => {
    if (p?.text) map.set(p.id || p.text, cleanForFirestore(p));
  });
  localList.forEach((p) => {
    if (p?.text && !map.has(p.id || p.text)) {
      map.set(p.id || p.text, cleanForFirestore(p));
    }
  });
  return Array.from(map.values());
}

async function pullFromCloud(user) {
  const userRef = doc(db, "users", user.uid);
  const daysCol = collection(db, "users", user.uid, "days");

  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error("Cloud sync timeout")), 5000),
  );

  try {
    const [userSnap, daysSnap] = await Promise.race([
      Promise.all([getDoc(userRef), getDocs(daysCol)]),
      timeoutPromise,
    ]);

    isApplyingRemote = true;
    const hadLocalTasks = Object.values(appData.days).some(
      (d) => (d.tasks || []).length > 0,
    );

    if (userSnap.exists()) {
      const c = userSnap.data();
      appData.points = Math.max(appData.points, Number(c.points || 0));

      if (c.focus && typeof c.focus === "object") {
        for (const [k, sec] of Object.entries(c.focus)) {
          appData.focus[k] = Math.max(appData.focus[k] || 0, Number(sec || 0));
        }
      } else if (c.focusByDay && typeof c.focusByDay === "object") {
        for (const [k, mins] of Object.entries(c.focusByDay)) {
          appData.focus[k] = Math.max(
            appData.focus[k] || 0,
            Number(mins || 0) * 60,
          );
        }
      }

      if (c.pointsByDay && typeof c.pointsByDay === "object") {
        for (const [k, pts] of Object.entries(c.pointsByDay)) {
          appData.pointsByDay[k] = Math.max(
            appData.pointsByDay[k] || 0,
            Number(pts || 0),
          );
        }
      }

      if (Array.isArray(c.pointsLog) && c.pointsLog.length) {
        const logMap = new Map();
        [...c.pointsLog, ...appData.pointsLog].forEach((item) => {
          const k = item.id || `${item.ts}_${item.reason}_${item.amount}`;
          if (!logMap.has(k)) logMap.set(k, item);
        });
        appData.pointsLog = Array.from(logMap.values())
          .sort((a, b) => (b.ts || 0) - (a.ts || 0))
          .slice(0, 80);
      }

      if (Array.isArray(c.rewards) && c.rewards.length) {
        appData.rewards = mergeRewardsList(appData.rewards, c.rewards);
      }

      if (Array.isArray(c.parkingLot)) {
        appData.parkingLot = mergeParkingList(appData.parkingLot, c.parkingLot);
      }

      if (Array.isArray(c.events)) {
        const known = new Set((appData.events || []).map((e) => e.id));
        appData.events = [
          ...(appData.events || []),
          ...c.events.filter((e) => e && !known.has(e.id)),
        ];
      }

      // ערכת הצבעים נשמרת עכשיו לכל מכשיר בנפרד (בהגדרות)
      if (c.lastCat) {
        appData.lastCat = c.lastCat;
      }
    }

    if (!daysSnap.empty) {
      daysSnap.forEach((dSnap) => {
        const key = dSnap.id;
        const cDay = dSnap.data();
        const lDay = appData.days[key] || { tasks: [], bonus: false };
        const mergedTasks = mergeTasksList(lDay.tasks || [], cDay.tasks || []);
        const mergedBonus = Boolean(lDay.bonus || cDay.bonus);
        appData.days[key] = {
          tasks: mergedTasks,
          bonus: mergedBonus,
          updatedAt: Math.max(lDay.updatedAt || 0, cDay.clientUpdatedAt || 0),
        };
        syncedDays[key] = stable({
          tasks: mergedTasks,
          bonus: mergedBonus,
        });
      });
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
    renderAll();
  } catch (err) {
    console.warn("Initial cloud pull skipped:", err.message);
  } finally {
    isApplyingRemote = false;
  }

  carryOverUnfinished(false);
  await syncToCloud();
  startCloudListeners(user);
}

function startCloudListeners(user) {
  stopCloudListeners();

  userDocUnsub = onSnapshot(
    doc(db, "users", user.uid),
    (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites || isApplyingRemote)
        return;
      const c = snap.data();
      if (c.clientId === CLIENT_ID) return; // הד של הכתיבה שלנו
      const beforeJson = JSON.stringify(appData);
      isApplyingRemote = true;
      try {
        if (typeof c.points === "number") appData.points = c.points;
        if (c.focus && typeof c.focus === "object") {
          for (const [k, sec] of Object.entries(c.focus)) {
            appData.focus[k] = Math.max(
              appData.focus[k] || 0,
              Number(sec || 0),
            );
          }
        }
        if (c.pointsByDay && typeof c.pointsByDay === "object") {
          appData.pointsByDay = { ...appData.pointsByDay, ...c.pointsByDay };
        }
        if (Array.isArray(c.pointsLog)) {
          const logMap = new Map();
          [...c.pointsLog, ...appData.pointsLog].forEach((item) => {
            const k = item.id || `${item.ts}_${item.reason}_${item.amount}`;
            if (!logMap.has(k)) logMap.set(k, item);
          });
          appData.pointsLog = Array.from(logMap.values())
            .sort((a, b) => (b.ts || 0) - (a.ts || 0))
            .slice(0, 80);
        }
        if (Array.isArray(c.rewards) && c.rewards.length) {
          appData.rewards = c.rewards;
        }
        if (Array.isArray(c.parkingLot)) {
          appData.parkingLot = c.parkingLot;
        }
        if (Array.isArray(c.events)) {
          appData.events = c.events;
        }

        if (c.lastCat) {
          appData.lastCat = c.lastCat;
        }
        // מציירים מחדש רק אם באמת משהו השתנה (מונע "ריצוד" מהד של הכתיבה שלנו)
        if (JSON.stringify(appData) !== beforeJson) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
          renderAll();
        }
      } finally {
        isApplyingRemote = false;
      }
    },
    (err) => console.warn("User doc listener error:", err),
  );

  userDaysUnsub = onSnapshot(
    collection(db, "users", user.uid, "days"),
    (snap) => {
      if (snap.metadata.hasPendingWrites || isApplyingRemote) return;
      let changed = false;
      isApplyingRemote = true;
      try {
        snap.docChanges().forEach((ch) => {
          const key = ch.doc.id;
          if (ch.type === "removed") {
            delete appData.days[key];
            delete syncedDays[key];
            changed = true;
            return;
          }
          if (ch.doc.metadata.hasPendingWrites) return;
          const cDay = ch.doc.data();
          if (cDay.clientId === CLIENT_ID) return; // הד של הכתיבה שלנו
          const payload = {
            tasks: cDay.tasks || [],
            bonus: Boolean(cDay.bonus),
          };
          const json = stable(payload);
          if (syncedDays[key] !== json) {
            appData.days[key] = {
              ...payload,
              updatedAt: cDay.clientUpdatedAt || Date.now(),
            };
            syncedDays[key] = json;
            changed = true;
          }
        });
        if (changed) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
          renderAll();
        }
      } finally {
        isApplyingRemote = false;
      }
    },
    (err) => console.warn("User days listener error:", err),
  );
}

function stopCloudListeners() {
  if (userDocUnsub) userDocUnsub();
  if (userDaysUnsub) userDaysUnsub();
  userDocUnsub = null;
  userDaysUnsub = null;
}

let syncInFlight = false;
let syncAgain = false;

async function syncToCloud() {
  const user = auth.currentUser;
  if (!user || isApplyingRemote) return;
  if (syncInFlight) {
    syncAgain = true;
    return;
  }
  syncInFlight = true;
  if (syncedUid !== user.uid) {
    syncedUid = user.uid;
    syncedDays = {};
  }
  const userRef = doc(db, "users", user.uid);
  const errors = [];

  // 1) קודם הסיכום של המשתמשת, כדי שבלוח הניהול יופיעו נתונים גם אם סנכרון הימים נכשל
  try {
    let tasksTotal = 0;
    let tasksDone = 0;
    Object.values(appData.days).forEach((rec) =>
      (rec.tasks || []).forEach((t) => {
        tasksTotal++;
        if (calculateTaskProgress(t) === 100) tasksDone++;
      }),
    );
    const focusEntries = Object.entries(appData.focus || {});
    const focusMinutes = Math.round(
      focusEntries.reduce((a, [, sec]) => a + sec, 0) / 60,
    );
    const focusByDay = {};
    focusEntries
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 60)
      .forEach(([k, sec]) => (focusByDay[k] = Math.round(sec / 60)));

    await setDoc(
      userRef,
      {
        ...cleanForFirestore({
          points: appData.points,
          pointsByDay: appData.pointsByDay || {},
          focus: appData.focus || {},
          focusMinutes,
          focusByDay,
          streak: calcStreak(),
          tasksTotal,
          tasksDone,
          pointsLog: appData.pointsLog.slice(0, 50),
          rewards: appData.rewards || [],
          events: appData.events || [],
          parkingLot: appData.parkingLot || [],
          darkMode: Boolean(appData.darkMode),
          lastCat: appData.lastCat || "study",
          lastActive: appData.lastActive || formatDateKey(new Date()),
          clientId: CLIENT_ID,
          syncError: "",
        }),
        lastSync: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (err) {
    console.warn("Cloud sync (summary) failed:", err);
    errors.push(`summary: ${err?.code || ""} ${err?.message || err}`);
  }

  // 2) הימים ששונו מאז הסנכרון האחרון
  try {
    const changed = [];
    for (const [key, rec] of Object.entries(appData.days)) {
      const payload = cleanForFirestore({
        tasks: rec.tasks || [],
        bonus: Boolean(rec.bonus),
      });
      const json = stable(payload);
      if (syncedDays[key] === json) continue;
      if (syncedDays[key] === undefined && !payload.tasks.length) continue;
      changed.push({ key, json, payload });
    }
    for (let i = 0; i < changed.length; i += 400) {
      const batch = writeBatch(db);
      changed.slice(i, i + 400).forEach((c) => {
        batch.set(doc(db, "users", user.uid, "days", c.key), {
          ...c.payload,
          clientId: CLIENT_ID,
          clientUpdatedAt: Date.now(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      changed.slice(i, i + 400).forEach((c) => (syncedDays[c.key] = c.json));
    }
  } catch (err) {
    console.warn("Cloud sync (days) failed:", err);
    errors.push(`days: ${err?.code || ""} ${err?.message || err}`);
  }

  // 3) אם משהו נכשל, נשמור את הסיבה כדי שהמנהלת תוכל לראות אותה
  if (errors.length) {
    try {
      await setDoc(
        userRef,
        {
          syncError: errors.join(" | ").slice(0, 300),
          syncErrorAt: serverTimestamp(),
          clientId: CLIENT_ID,
        },
        { merge: true },
      );
    } catch (_) {}
  }

  syncInFlight = false;
  window.dispatchEvent(new Event("sp-synced"));
  if (syncAgain) {
    syncAgain = false;
    scheduleSync(500);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && auth.currentUser) {
    clearTimeout(syncTimer);
    syncTimer = null;
    syncToCloud();
  }
});

/* ==================== תיבת הודעות מהניהול ==================== */
let inboxUnsub = null;
const inboxSeen = new Set();
let inboxItems = [];
let localInbox = [];
let inboxNewIds = new Set();

const inboxTime = (it) => {
  const c = it.createdAt;
  const d = c?.toDate ? c.toDate() : c instanceof Date ? c : null;
  return d ? d.getTime() : Date.now();
};
const isUnread = (it) =>
  (it.type === "message" && it.status === "pending") ||
  ((it.type === "announcement" || it.type === "weekly") && it.status === "unread");
const visibleInbox = () =>
  [...inboxItems, ...localInbox]
    .filter(
      (it) =>
        it.status !== "dismissed" &&
        !(it.type === "bonus" && it.status !== "applied"),
    )
    .sort((a, b) => inboxTime(b) - inboxTime(a));

function renderInbox() {
  const items = visibleInbox();
  const unread = items.filter(isUnread).length;
  const badge = $("inboxBadge");
  if (badge) {
    badge.textContent = unread;
    badge.classList.toggle("hidden", !unread);
  }
  const list = $("inboxList");
  if (!list) return;
  if (!items.length) {
    list.innerHTML = '<li class="inbox-empty">אין הודעות כרגע.</li>';
    return;
  }
  list.innerHTML = items
    .map((it) => {
      const [ic, label] =
        it.type === "bonus"
          ? ["i-gift", "בונוס נקודות"]
          : it.type === "announcement"
            ? ["i-bell", "הודעת מערכת"]
            : it.type === "weekly"
              ? ["i-chart", "סיכום שבועי"]
              : ["i-heart", "הודעה אישית"];
      const body =
        it.type === "bonus"
          ? `${Number(it.amount) > 0 ? "+" : ""}${Number(it.amount)} נקודות${it.reason ? ` · ${escapeHtml(it.reason)}` : ""}`
          : it.type === "announcement"
            ? renderSafeMarkdown(it.text || "")
            : escapeHtml(it.text || "").replace(/\r?\n/g, "<br>");
      const itemTitle = it.type === "announcement" && it.title
        ? `<div class="inbox-announcement-title">${escapeHtml(plainText(it.title, { oneLine: true }))}</div>`
        : "";
      const when = new Date(inboxTime(it)).toLocaleString("he-IL", {
        day: "numeric",
        month: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      const isNew = isUnread(it) || inboxNewIds.has(it.id);
      return `<li class="inbox-item ${isNew ? "is-new" : ""}">
        <div class="inbox-item-top">
          <span class="inbox-kind">${icon(ic)} ${label}</span>
          <button class="btn btn-icon btn-sm" data-inbox-del="${escapeHtml(it.id)}" title="מחיקה">${icon("i-trash")}</button>
        </div>
        ${itemTitle}
        <div class="inbox-text ${it.type === "announcement" ? "inbox-richtext msg-rich" : ""}">${body}</div>
        <div class="inbox-date">${escapeHtml(when)}</div>
      </li>`;
    })
    .join("");
}

$("inboxList")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-inbox-del]");
  if (!btn) return;
  const id = btn.dataset.inboxDel;
  const local = localInbox.find((m) => m.id === id);
  if (local) {
    localInbox = localInbox.filter((m) => m.id !== id);
    renderInbox();
    return;
  }
  const item = inboxItems.find((m) => m.id === id);
  if (!item) return;
  item.status = "dismissed";
  renderInbox();
  try {
    await updateDoc(item.ref, {
      status: "dismissed",
      dismissedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Inbox dismiss failed:", err);
  }
});

function markInboxRead() {
  const unread = visibleInbox().filter(isUnread);
  if (!unread.length) return;
  const batch = writeBatch(db);
  let remote = 0;
  unread.forEach((it) => {
    inboxNewIds.add(it.id);
    it.status = "read";
    if (!it.local) {
      batch.update(it.ref, { status: "read", appliedAt: serverTimestamp() });
      remote++;
    }
  });
  renderInbox();
  if (remote) {
    batch.commit().catch((err) => console.warn("Mark read failed:", err));
  }
}

const inboxDrawerOpen = () => !$("inboxDrawer").classList.contains("hidden");

function openInbox() {
  $("parkingDrawer").classList.add("hidden");
  $("inboxDrawer").classList.remove("hidden");
  markInboxRead();
}
function closeInbox() {
  $("inboxDrawer").classList.add("hidden");
  inboxNewIds.clear();
  renderInbox();
}
$("btnToggleInbox")?.addEventListener("click", () =>
  inboxDrawerOpen() ? closeInbox() : openInbox(),
);
$("btnCloseInbox")?.addEventListener("click", closeInbox);

$("btnSendFeedback")?.addEventListener("click", async () => {
  const box = $("feedbackText");
  const btn = $("btnSendFeedback");
  const text = box.value.trim();
  const user = auth.currentUser;
  if (!text) return box.focus();
  if (!user) {
    showToast("כדי לכתוב למנהלת צריך להתחבר עם Google", "i-bell");
    return;
  }
  btn.disabled = true;
  try {
    await addDoc(collection(db, "feedback"), {
      uid: user.uid,
      name: String(user.displayName || "").slice(0, 100),
      email: user.email || "",
      text: text.slice(0, 1000),
      status: "new",
      createdAt: serverTimestamp(),
    });
    box.value = "";
    showToast("ההודעה נשלחה למנהלת", "i-send");
  } catch (err) {
    console.warn("Feedback send failed:", err);
    showToast("השליחה נכשלה. בדקי את החיבור ונסי שוב", "i-bell");
  } finally {
    btn.disabled = false;
  }
});

async function handleInboxItem(docSnap) {
  const data = docSnap.data();
  if (data.status !== "pending") return;
  if (inboxSeen.has(docSnap.id)) return;
  inboxSeen.add(docSnap.id);

  if (data.type === "message") {
    const text = String(data.text || "").trim();
    if (!text) return;
    showToast("הודעה חדשה מהניהול", "i-bell");
    sendBrowserNotification("הודעה אישית מהניהול", text, "inbox");
    return;
  }
  if (data.type === "bonus") {
    const amount = Math.round(Number(data.amount));
    if (!amount) return;
    try {
      await updateDoc(docSnap.ref, {
        status: "applied",
        appliedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn("Bonus claim failed:", err);
      inboxSeen.delete(docSnap.id);
      return;
    }
    const reason = String(data.reason || "").trim();
    addPoints(
      amount,
      reason
        ? `מהמנהלת: ${reason}`
        : amount > 0
          ? "בונוס מהמנהלת"
          : "התאמת נקודות",
      { icon: "i-gift", tone: amount > 0 ? "amber" : "pink" },
    );
    persist();
    renderAll();
    if (amount > 0) {
      showToast(
        `קיבלת ${amount} נקודות בונוס${reason ? `: ${reason}` : ""}`,
        "i-gift",
      );
      launchConfetti(60);
    }
  }
}

function startInbox(user) {
  stopInbox();
  inboxUnsub = onSnapshot(
    collection(db, "users", user.uid, "inbox"),
    (snap) => {
      inboxItems = snap.docs.map((d) => ({
        id: d.id,
        ref: d.ref,
        ...d.data(),
      }));
      snap.docChanges().forEach((ch) => {
        if (ch.type === "added") handleInboxItem(ch.doc);
      });
      renderInbox();
      if (inboxDrawerOpen()) markInboxRead();
    },
    (err) => console.warn("Inbox listener failed:", err),
  );
}

function stopInbox() {
  if (inboxUnsub) inboxUnsub();
  inboxUnsub = null;
  inboxSeen.clear();
  inboxItems = [];
  localInbox = [];
  inboxNewIds.clear();
  hideGlobalAnnouncement();
  renderInbox();
}

/* ==================== סיכום שבועי אוטומטי לתיבת ההודעות ==================== */
async function maybeWeeklySummary(user) {
  try {
    const prevStart = startOfWeek(new Date());
    prevStart.setDate(prevStart.getDate() - 7);
    const weekKey = formatDateKey(prevStart);
    const doneKey = "sp_weekly_done_" + user.uid;
    if (localStorage.getItem(doneKey) === weekKey) return;
    const w = collectWeek(prevStart);
    const before = new Date(prevStart);
    before.setDate(before.getDate() - 7);
    const p = collectWeek(before);
    localStorage.setItem(doneKey, weekKey);
    if (!w.totalTasks && !w.focusMin && !w.points) return; // שבוע ריק: לא שולחים כלום
    const ref = doc(db, "users", user.uid, "inbox", "wk_" + weekKey);
    if ((await getDoc(ref)).exists()) return;
    const last = w.days[6].date;
    const range = `${w.days[0].date.getDate()}.${w.days[0].date.getMonth() + 1}–${last.getDate()}.${last.getMonth() + 1}`;
    const best = [...w.days].sort((a, b) => b.done - a.done || b.focusMin - a.focusMin)[0];
    const lines = [
      `השבוע שעבר (${range}):`,
      `✔ ${w.doneTasks} משימות הושלמו מתוך ${w.totalTasks}`,
      `📅 ${w.activeDays} ימים פעילים`,
      `⏱ ${w.focusMin} דקות מיקוד`,
      `⭐ ${w.points} נקודות`,
    ];
    if (best && best.done) lines.push(`היום החזק שלך: יום ${HEBREW_DAYS[best.date.getDay()]} (${best.done} משימות).`);
    if (p.doneTasks && w.doneTasks > p.doneTasks) lines.push(`זה ${w.doneTasks - p.doneTasks} משימות יותר מהשבוע שלפניו. כל הכבוד!`);
    else if (p.focusMin && w.focusMin > p.focusMin) lines.push("זמן המיקוד שלך עלה. יפה מאוד!");
    else lines.push("כל שבוע הוא התחלה חדשה. מתחילות מצעד קטן אחד.");
    await setDoc(ref, {
      type: "weekly",
      text: lines.join("\n"),
      status: "unread",
      weekKey,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Weekly summary failed:", err);
  }
}

function logVisitOnce() {
  if (sessionStorage.getItem("sp_visit_logged")) return;
  sessionStorage.setItem("sp_visit_logged", "1");
  const deviceLabel = /Mobi|Android|iPhone/i.test(navigator.userAgent)
    ? "נייד"
    : "מחשב";
  logActivity("ביקור באתר", deviceLabel);
}

let authResolved = false;
const authCheckTimeout = setTimeout(() => {
  if (!authResolved) {
    $("gateChecking")?.classList.add("hidden");
    $("gateLogin")?.classList.remove("hidden");
    if (redirectPending) {
      showGuestOption(
        "ההתחברות לא הסתיימה. ייתכן שהרשת חוסמת את Google. אפשר לנסות שוב או להמשיך בלי התחברות.",
      );
    }
  }
}, redirectPending ? 20000 : 4500);

function updateLoginGate(user) {
  if (user) clearAuthFailures();
  authResolved = true;
  clearTimeout(authCheckTimeout);
  const gate = $("loginGate");
  if (!gate) return;
  if (user) localStorage.removeItem("sp_guest");
  const open = Boolean(user) || localStorage.getItem("sp_guest") === "1";
  gate.classList.toggle("hidden", open);
  $("gateChecking")?.classList.add("hidden");
  $("gateLogin")?.classList.toggle("hidden", open);
  if (user && $("gateError")) $("gateError").textContent = "";
}

onAuthStateChanged(auth, (user) => {
  updateLoginGate(user);
  logVisitOnce();
  if (user) {
    registerUser(user)
      .then(() => pullFromCloud(user))
      .then(() => maybeWeeklySummary(user));
    startInbox(user);
    loadGlobalAnnouncement(user);
  } else {
    syncedUid = null;
    syncedDays = {};
    stopCloudListeners();
    stopInbox();
  }
  const deskLabel = $("googleAuthLabel");
  const deskBtn = $("btnGoogleAuth");
  const topBtn = $("btnGoogleAuthTop");

  if (user) {
    const shortName = user.displayName || user.email || "מחוברת";
    if (deskLabel) deskLabel.textContent = shortName;
    if (deskBtn) deskBtn.title = `מחוברת (${user.email}) - לחצי להתנתקות`;
    if (topBtn) topBtn.title = `מחוברת (${user.email}) - לחצי להתנתקות`;
  } else {
    if (deskLabel) deskLabel.textContent = "התחברות עם Google";
    if (deskBtn) deskBtn.title = "התחברות עם חשבון Google";
    if (topBtn) topBtn.title = "התחברות עם Google";
  }
});

/* ==================== התקנת האפליקציה ==================== */
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  $("btnInstallApp")?.classList.remove("hidden");
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  $("btnInstallApp")?.classList.add("hidden");
  showToast("האפליקציה הותקנה", "i-check");
});
$("btnInstallApp")?.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $("btnInstallApp").classList.add("hidden");
});

/* ==================== אחסון ==================== */
function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      appData = {
        days: p.days || {},
        parkingLot: p.parkingLot || [],
        darkMode: Boolean(p.darkMode),
        points: Number(p.points) || 0,
        pointsLog: p.pointsLog || [],
        pointsByDay: p.pointsByDay || {},
        focus: p.focus || {},
        rewards: p.rewards || [],
        events: Array.isArray(p.events) ? p.events : [],
        lastCat: p.lastCat || "study",
        lastActive: p.lastActive || null,
      };
    }
  } catch (err) {
    console.error("Failed to load from localStorage:", err);
  }
  // מעבר מהגרסה הקודמת: מי שהייתה במצב כהה נשארת בו
  if (appData.darkMode && !localStorage.getItem("sp_prefs_v1")) {
    setPrefs({ theme: "dark" });
  }
  if (!appData.rewards.length) {
    appData.rewards = DEFAULT_REWARDS.map((r) => ({
      id: uid(),
      ...r,
      notified: false,
      claimed: false,
    }));
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
  } catch (err) {
    console.error("Failed to save to localStorage:", err);
  }
  window.dispatchEvent(new Event("sp-data-changed")); // מעדכן את הקבוצה מיד
  scheduleSync();
}

/* ==================== העברה אוטומטית של משימות שלא הושלמו ====================
   אם ההגדרה "משימות שלא הושלמו עוברות ליום הבא" דלוקה (הגדרות ← משימות),
   כל משימה שנשארה פתוחה ביום קודם עוברת להיום, יחד עם הצעדים הקטנים שלה והסימונים שכבר נעשו.
   המשימה עצמה עוברת (אותו מזהה), כך שבסנכרון בין מכשירים לא נוצרות כפילויות. */
const CARRY_LOOKBACK_DAYS = 14;
function carryOverUnfinished(rerender = true) {
  if (!getPrefs().carryOver) return 0;
  const todayKey = formatDateKey(new Date());
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - CARRY_LOOKBACK_DAYS);
  const minKey = formatDateKey(cutoff);
  const keys = Object.keys(appData.days)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k < todayKey && k >= minKey)
    .sort();
  let moved = 0;
  let today = null;
  keys.forEach((key) => {
    const rec = appData.days[key];
    const left = (rec.tasks || []).filter(
      (t) => !t.done && calculateTaskProgress(t) < 100,
    );
    if (!left.length) return;
    today = today || getDayRecord(todayKey);
    const ids = new Set(left.map((t) => t.id));
    rec.tasks = rec.tasks.filter((t) => !ids.has(t.id));
    rec.updatedAt = Date.now();
    left.forEach((t) => {
      if (today.tasks.some((x) => x.id === t.id)) return;
      t.carriedFrom = key;
      t.isTopPriority = false;
      t.updatedAt = Date.now();
      today.tasks.push(t);
      moved++;
    });
  });
  if (!moved) return 0;
  today.updatedAt = Date.now();
  persist();
  if (rerender) renderAll();
  setTimeout(
    () =>
      showToast(
        moved === 1
          ? "משימה אחת שלא הושלמה עברה להיום"
          : `${moved} משימות שלא הושלמו עברו להיום`,
        "i-sparkles",
      ),
    700,
  );
  return moved;
}

let lastCarryDay = formatDateKey(new Date());
function carryIfNewDay() {
  const k = formatDateKey(new Date());
  if (k === lastCarryDay) return;
  lastCarryDay = k;
  carryOverUnfinished();
}
setInterval(carryIfNewDay, 60000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") carryIfNewDay();
});

/* ==================== עזרים ==================== */
// kind: timer | encourage | events | inbox | chat (ראו notify.js)
function sendBrowserNotification(title, body, kind = "timer") {
  notify(kind, title, body).catch(() => {});
}

function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatClock(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Markdown מוגבל ובטוח: קודם בורחים מכל HTML, ורק אחר כך מוסיפים תגיות עיצוב משלנו.
const renderSafeMarkdown = (value) => renderSections(value);
const plainTextForNotification = (value) => plainText(value);

function getDayRecord(dateKey) {
  if (!appData.days[dateKey]) appData.days[dateKey] = { tasks: [] };
  return appData.days[dateKey];
}

function getCat(id) {
  return CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];
}

function calculateTaskProgress(task) {
  if (task.subtasks && task.subtasks.length > 0) {
    const done = task.subtasks.filter((s) => s.done).length;
    return Math.round((done / task.subtasks.length) * 100);
  }
  return task.done ? 100 : 0;
}

function daysBetween(aKey, bKey) {
  const [ay, am, ad] = aKey.split("-").map(Number);
  const [by, bm, bd] = bKey.split("-").map(Number);
  return Math.round(
    (new Date(by, bm - 1, bd) - new Date(ay, am - 1, ad)) / 86400000,
  );
}

function calcStreak() {
  const d = new Date();
  const hasDone = (date) =>
    (appData.days[formatDateKey(date)]?.tasks || []).some(
      (t) => calculateTaskProgress(t) === 100,
    );
  if (!hasDone(d)) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (hasDone(d) && streak < 3650) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function sortedRewards() {
  return [...appData.rewards].sort((a, b) => a.cost - b.cost);
}

function nextReward() {
  return sortedRewards().find((r) => appData.points < r.cost) || null;
}

/* ==================== אנימציות ==================== */
function showToast(text, iconName = "i-sparkles") {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<span class="t-ic">${icon(iconName)}</span><span>${escapeHtml(text)}</span>`;
  $("toastStack").appendChild(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 380);
  }, 3400);
}

function floatPoints(amount, originEl) {
  const el = document.createElement("div");
  el.className = "float-points" + (amount < 0 ? " minus" : "");
  el.textContent = (amount > 0 ? "+" : "") + amount;
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  if (originEl && originEl.getBoundingClientRect) {
    const r = originEl.getBoundingClientRect();
    if (r.width) {
      x = r.left + r.width / 2;
      y = r.top;
    }
  }
  el.style.left = x - 14 + "px";
  el.style.top = y - 10 + "px";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1150);
}

function popNumber(el) {
  if (!el) return;
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
}

const confettiCanvas = $("confetti");
const cctx = confettiCanvas.getContext("2d");
let confettiParts = [];
let confettiRunning = false;

function launchConfetti(count = 140) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  confettiCanvas.width = window.innerWidth;
  confettiCanvas.height = window.innerHeight;
  const colors = [
    "#b9d8f5",
    "#f8d9a8",
    "#b5e6d0",
    "#c9b8f2",
    "#f4bfd2",
    "#fbe7a1",
  ];
  for (let i = 0; i < count; i++) {
    confettiParts.push({
      x: window.innerWidth / 2 + (Math.random() - 0.5) * 200,
      y: window.innerHeight * 0.38,
      vx: (Math.random() - 0.5) * 14,
      vy: -Math.random() * 13 - 4,
      size: Math.random() * 7 + 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      color: pick(colors),
      life: 0,
      shape: Math.random() > 0.5 ? "rect" : "circle",
    });
  }
  if (!confettiRunning) {
    confettiRunning = true;
    requestAnimationFrame(tickConfetti);
  }
}

function tickConfetti() {
  cctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
  confettiParts.forEach((p) => {
    p.vy += 0.32;
    p.vx *= 0.99;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life++;
    cctx.save();
    cctx.translate(p.x, p.y);
    cctx.rotate(p.rot);
    cctx.globalAlpha = Math.max(0, 1 - p.life / 160);
    cctx.fillStyle = p.color;
    if (p.shape === "rect")
      cctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    else {
      cctx.beginPath();
      cctx.arc(0, 0, p.size / 3, 0, Math.PI * 2);
      cctx.fill();
    }
    cctx.restore();
  });
  confettiParts = confettiParts.filter(
    (p) => p.life < 160 && p.y < confettiCanvas.height + 40,
  );
  if (confettiParts.length) requestAnimationFrame(tickConfetti);
  else {
    confettiRunning = false;
    cctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
  }
}

/* ==================== מערכת נקודות ==================== */
function addPoints(amount, reason, opts = {}) {
  if (!amount) return;
  const before = appData.points;
  appData.points = Math.max(0, appData.points + amount);
  const todayKey = formatDateKey(new Date());
  appData.pointsByDay[todayKey] = (appData.pointsByDay[todayKey] || 0) + amount;
  appData.pointsLog.unshift({
    id: uid(),
    amount,
    reason,
    icon: opts.icon || "i-check",
    tone: opts.tone || "blue",
    ts: Date.now(),
  });
  appData.pointsLog = appData.pointsLog.slice(0, 80);

  floatPoints(amount, opts.origin);
  const mini = $("pointsMini");
  mini.classList.remove("bump");
  void mini.offsetWidth;
  mini.classList.add("bump");

  if (amount > 0) {
    const unlockedNow = checkRewards();
    if (
      !unlockedNow &&
      Math.floor(before / 50) < Math.floor(appData.points / 50)
    ) {
      showToast(`${appData.points} נקודות. ${pick(SMALL_WINS)}`, "i-trophy");
    }
  }
}

function checkRewards() {
  let any = false;
  sortedRewards().forEach((r) => {
    if (appData.points >= r.cost && !r.notified) {
      r.notified = true;
      pendingRewards.push(r);
      any = true;
    }
  });
  if (any) setTimeout(showNextRewardModal, 450);
  return any;
}

function showNextRewardModal() {
  if (!$("rewardModal").classList.contains("hidden")) return;
  const r = pendingRewards.shift();
  if (!r) return;
  $("rewardKicker").innerHTML = `${icon("i-sparkles")} הגעת ל-${r.cost} נקודות`;
  $("rewardTitle").textContent = "מגיע לך פינוק";
  $("rewardMsg").textContent = pick(TREAT_MESSAGES);
  $("rewardChip").innerHTML = `${icon("i-gift")} ${escapeHtml(r.title)}`;
  $("rewardModal").dataset.rewardId = r.id;
  $("rewardModal").classList.remove("hidden");
  launchConfetti();
  sendBrowserNotification(
    "מגיע לך פינוק",
    `${r.title}. ${pick(TREAT_MESSAGES)}`,
    "encourage",
  );
}

function closeRewardModal(claim) {
  const id = $("rewardModal").dataset.rewardId;
  const r = appData.rewards.find((x) => x.id === id);
  if (r && claim) r.claimed = true;
  $("rewardModal").classList.add("hidden");
  persist();
  renderAll();
  if (pendingRewards.length) setTimeout(showNextRewardModal, 400);
}

function syncTaskAwards(task, dayRecord, origin) {
  let delta = 0;
  if (task.done && !task.awarded) {
    delta += POINTS.task;
    task.awarded = true;
  }
  if (!task.done && task.awarded) {
    delta -= POINTS.task;
    task.awarded = false;
  }
  (task.subtasks || []).forEach((s) => {
    if (s.done && !s.awarded) {
      delta += POINTS.sub;
      s.awarded = true;
    }
    if (!s.done && s.awarded) {
      delta -= POINTS.sub;
      s.awarded = false;
    }
  });
  if (delta) {
    addPoints(
      delta,
      delta > 0 ? `הושלם: ${task.title}` : `בוטל סימון: ${task.title}`,
      {
        icon: getCat(task.category).icon,
        tone: delta > 0 ? "green" : "pink",
        origin,
      },
    );
    if (delta > 0) {
      logActivity("השלמת משימה", task.title);
    }
  }

  const tasks = dayRecord.tasks;
  const allDone =
    tasks.length >= 3 && tasks.every((t) => calculateTaskProgress(t) === 100);
  if (allDone && !dayRecord.bonus) {
    dayRecord.bonus = true;
    setTimeout(() => {
      addPoints(POINTS.dayBonus, "בונוס: כל משימות היום הושלמו", {
        icon: "i-trophy",
        tone: "amber",
      });
      showToast("סגרת את כל המשימות של היום. איזה יום!", "i-trophy");
      launchConfetti(90);
      persist();
      renderAll();
    }, 500);
  } else if (!allDone && dayRecord.bonus) {
    dayRecord.bonus = false;
    addPoints(-POINTS.dayBonus, "בונוס יום בוטל", {
      icon: "i-trophy",
      tone: "pink",
    });
  }
}

/* ==================== טיימר ==================== */
function updateTimerUI() {
  const secondsToShow =
    timerMode === "flow" ? elapsedSeconds : remainingSeconds;
  const formatted = formatClock(secondsToShow);
  $("timerDisplay").textContent = formatted;
  $("tunnelTimerDisplay").textContent = formatted;
  $("timerDot").classList.toggle("running", timerRunning);

  const mainBtn = $("btnTimerToggle");
  const tunnelBtn = $("btnTunnelTimerToggle");
  if (timerRunning) {
    mainBtn.innerHTML = `${icon("i-pause")} השהיה`;
    tunnelBtn.textContent = "השהיה";
  } else {
    const label =
      secondsToShow > 0 && timerMode === "flow" ? "המשיכי" : "התחילי ללמוד";
    mainBtn.innerHTML = `${icon("i-play")} ${label}`;
    tunnelBtn.textContent = "התחילי";
  }
}

function tickFocus() {
  const key = formatDateKey(new Date());
  appData.focus[key] = (appData.focus[key] || 0) + 1;
  if (appData.focus[key] % FOCUS_BLOCK === 0) {
    addPoints(POINTS.focus, "25 דקות מיקוד", {
      icon: "i-clock",
      tone: "green",
      origin: $("timerDisplay"),
    });
    persist();
    renderStats();
  } else if (appData.focus[key] % 15 === 0) {
    persist();
    if (currentView === "daily") renderStats();
  }
}

// הספירה לפי השעון ולא לפי מספר הפעימות, כדי שלא תיעצר כשהחלון ממוזער
const encourageEvery = () => (Number(getPrefs().encourageMinutes) || 0) * 60;
const MAX_GAP = 10 * 60; // פער ארוך יותר = המחשב היה במצב שינה, ולא נספר
const ENCOURAGEMENTS = [
  "כל הכבוד! עוד רבע שעה של למידה מאחורייך.",
  "את בקצב מעולה. המשיכי ככה!",
  "צעד אחרי צעד, את מתקדמת יפה.",
  "איזו התמדה! שלוק מים וממשיכות.",
];
let lastTick = 0;
let studiedSeconds = 0;

// Worker ממשיך לפעום גם כשהדפדפן מאט טיימרים בחלון מוסתר
const ticker = new Worker(
  URL.createObjectURL(
    new Blob(["setInterval(() => postMessage(0), 500)"], {
      type: "text/javascript",
    }),
  ),
);
ticker.onmessage = () => catchUp();
document.addEventListener("visibilitychange", () => catchUp());

function catchUp() {
  if (!timerRunning) return;
  let seconds = Math.floor((Date.now() - lastTick) / 1000);
  if (seconds < 1) return;
  lastTick += seconds * 1000;
  if (seconds > MAX_GAP) {
    lastTick = Date.now();
    return;
  }
  let encourage = false;
  while (seconds-- > 0 && timerRunning) {
    tickSecond();
    const every = encourageEvery();
    studiedSeconds++;
    if (every && studiedSeconds % every === 0) encourage = true;
  }
  updateTimerUI();
  if (encourage && timerRunning) showEncouragement();
}

function tickSecond() {
  tickFocus();
  if (timerMode === "flow") {
    elapsedSeconds += 1;
    if (elapsedSeconds === flowBreakLimit) {
      triggerBreakReminder(
        `עבדת ברצף ${Math.round(elapsedSeconds / 60)} דקות. זה זמן טוב להפסקה קצרה של 5 עד 10 דקות.`,
      );
    }
  } else {
    if (remainingSeconds > 0) remainingSeconds -= 1;
    if (remainingSeconds === 0) {
      setTimerRunning(false);
      triggerBreakReminder(
        `סיימת סשן של ${countdownMinutes} דקות! קחי הפסקה קצרה להתרעננות.`,
      );
    }
  }
}

function showEncouragement() {
  const text = pick(ENCOURAGEMENTS);
  document.getElementById("encouragePopup")?.remove();
  if (!getPrefs().notifEncourage) return;
  const box = document.createElement("div");
  box.id = "encouragePopup";
  box.className = "encourage-pop";
  box.dir = "rtl";
  box.setAttribute("role", "status");
  box.innerHTML = `<span class="encourage-ic">${icon("i-sparkles")}</span><p></p><button type="button" class="btn btn-dark btn-sm">תודה!</button>`;
  box.querySelector("p").textContent = text;
  box.querySelector("button").addEventListener("click", () => box.remove());
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 12000);
  sendBrowserNotification("כל הכבוד!", text, "encourage");
}

let runningSince = null;
function setTimerRunning(running) {
  if (!running) catchUpBeforePause();
  const changed = timerRunning !== running;
  timerRunning = running;
  runningSince = running ? runningSince || Date.now() : null;
  if (changed) window.dispatchEvent(new Event("sp-timer-changed"));
  if (running) {
    lastTick = Date.now();
    // הבקשה חייבת לצאת מלחיצה של המשתמשת, ולכן היא כאן
    if (notifPermission() === "default") requestNotifPermission();
  }
  updateTimerUI();
}

// משלים שניות שעברו מאז הפעימה האחרונה לפני עצירה
let pausing = false;
function catchUpBeforePause() {
  if (pausing) return;
  pausing = true;
  catchUp();
  pausing = false;
}

function triggerBreakReminder(message) {
  $("breakBannerText").textContent = message;
  $("breakBanner").classList.remove("hidden");
  if (getPrefs().notifTimer) chime();
  sendBrowserNotification("זמן להפסקה קצרה", message, "timer");
}

function resetTimer() {
  setTimerRunning(false);
  studiedSeconds = 0;
  elapsedSeconds = 0;
  flowBreakLimit = (getPrefs().breakMinutes || 50) * 60;
  remainingSeconds = countdownMinutes * 60;
  $("breakBanner").classList.add("hidden");
  updateTimerUI();
}

$("btnTimerToggle").addEventListener("click", () =>
  setTimerRunning(!timerRunning),
);
$("btnTunnelTimerToggle").addEventListener("click", () =>
  setTimerRunning(!timerRunning),
);
$("btnTimerReset").addEventListener("click", resetTimer);

$("timerModeSelect").addEventListener("change", (e) => {
  timerMode = e.target.value;
  $("countdownPresets").classList.toggle("hidden", timerMode !== "countdown");
  resetTimer();
});

$("countdownPresets").addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-btn");
  if (!btn) return;
  document
    .querySelectorAll(".preset-btn")
    .forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  countdownMinutes = Number(btn.dataset.mins);
  resetTimer();
});

$("btnTakeBreak").addEventListener("click", resetTimer);

$("btnSnoozeBreak").addEventListener("click", () => {
  $("breakBanner").classList.add("hidden");
  if (timerMode === "flow") {
    flowBreakLimit = elapsedSeconds + 15 * 60;
  } else {
    remainingSeconds = 15 * 60;
    setTimerRunning(true);
  }
  updateTimerUI();
});

/* ==================== רינדור ==================== */
// עוטף את הרינדור כך שהסמן והטקסט בשדה "הוסיפי צעד קטן" נשמרים (גם כשהרינדור
// מגיע מסנכרון בענן), וההקלדה הרציפה לא נקטעת
const DEBUG = new URLSearchParams(location.search).has("debug");
const dbg = { renders: 0, last: "", renderTimes: [] };
if (DEBUG) {
  const n = Number(sessionStorage.getItem("sp_dbg_loads") || 0) + 1;
  sessionStorage.setItem("sp_dbg_loads", String(n));
  dbg.loads = n;
  dbg.navType = performance.getEntriesByType("navigation")[0]?.type || "?";
  dbg.badge = document.createElement("div");
  dbg.badge.style.cssText =
    "position:fixed;bottom:8px;left:8px;z-index:99999;background:#000c;color:#fff;font:12px/1.4 monospace;padding:6px 10px;border-radius:8px;direction:ltr;max-width:90vw;pointer-events:none;white-space:pre-wrap";
  document.addEventListener("DOMContentLoaded", () =>
    document.body.appendChild(dbg.badge),
  );
  if (document.body) document.body.appendChild(dbg.badge);
  navigator.serviceWorker?.addEventListener("controllerchange", () => {
    dbg.sw = (dbg.sw || 0) + 1;
  });
  const showDbg = () => {
    const now = Date.now();
    dbg.renderTimes = dbg.renderTimes.filter((t) => now - t < 10000);
    dbg.badge.textContent =
      `page loads this session: ${dbg.loads} (${dbg.navType})\n` +
      `renders in last 10s: ${dbg.renderTimes.length} | total: ${dbg.renders}\n` +
      `last render from: ${dbg.last}` +
      (dbg.sw ? `\nsw controllerchange: ${dbg.sw}` : "");
  };
  setInterval(showDbg, 500);
  dbg.show = showDbg;
}

function renderAll() {
  if (DEBUG) {
    dbg.renders++;
    dbg.renderTimes.push(Date.now());
    dbg.last = (new Error().stack || "")
      .split("\n")
      .slice(2, 6)
      .map((l) => (l.match(/at (?:async )?([\w$.<>]+)/) || [])[1] || "?")
      .join(" < ");
    dbg.show?.();
  }
  const active = document.activeElement;
  let keep = null;
  if (
    active &&
    active.tagName === "INPUT" &&
    active.closest(".add-subtask-form")
  ) {
    keep = {
      taskId: active.closest(".add-subtask-form").dataset.taskId,
      inTunnel: Boolean(active.closest("#tunnelContent")),
      value: active.value,
      pos: active.selectionStart,
    };
  }
  renderAllInner();
  quietRender = false;
  freshSubId = null;
  if (keep) {
    const match = [
      ...document.querySelectorAll(
        `.add-subtask-form[data-task-id="${keep.taskId}"] input`,
      ),
    ].find((el) => Boolean(el.closest("#tunnelContent")) === keep.inTunnel);
    if (match) {
      match.value = keep.value;
      match.focus({ preventScroll: true });
      try {
        match.setSelectionRange(keep.pos, keep.pos);
      } catch (_) {}
    }
  }
}

function renderAllInner() {
  appData.darkMode = applyTheme();
  $("parkingBadge").textContent = appData.parkingLot.length;
  $("sidePoints").textContent = appData.points;
  $("navRewardDot").classList.toggle(
    "hidden",
    !appData.rewards.some((r) => appData.points >= r.cost && !r.claimed),
  );

  renderGreeting();
  renderDailyView();
  renderYearlyView();
  renderEvents();
  renderWeeklyView();
  renderRewardsView();
  renderParkingLot();
  renderTunnelView();
  updateTimerUI();
}

function renderGreeting() {
  const h = new Date().getHours();
  const g =
    h >= 5 && h < 12
      ? "בוקר טוב"
      : h >= 12 && h < 17
        ? "צהריים טובים"
        : h >= 17 && h < 22
          ? "ערב טוב"
          : "לילה טוב";
  $("greetTitle").textContent = g;
  // משפט מוטיבציה יומי בכרטיס בולט: אותו משפט כל היום, ומשפט אחר מחר (לפי תאריך)
  const todayKey = formatDateKey(new Date());
  const qEl = $("dailyQuoteText");
  if (qEl && qEl.dataset.set !== todayKey) {
    qEl.textContent = dailyLine(new Date());
    qEl.dataset.set = todayKey;
  }
}

function renderStats() {
  const dateKey = formatDateKey(selectedDate);
  const tasks = getDayRecord(dateKey).tasks;
  const done = tasks.filter((t) => calculateTaskProgress(t) === 100).length;
  let dailyPct = 0;
  if (tasks.length)
    dailyPct = Math.round(
      tasks.reduce((a, t) => a + calculateTaskProgress(t), 0) / tasks.length,
    );

  const setNum = (id, val) => {
    const el = $(id);
    if (el.textContent !== String(val)) {
      el.textContent = val;
      popNumber(el.closest(".stat-num") || el);
    }
  };
  setNum("statDone", done);
  $("statTotal").textContent = tasks.length;
  $("dailyProgressText").textContent = `${dailyPct}% מהיום`;
  $("dailyProgressFill").style.width = `${dailyPct}%`;
  setNum("statPointsToday", Math.max(0, appData.pointsByDay[dateKey] || 0));
  $("statPointsTotal").textContent = `סה"כ ${appData.points} נקודות`;
  setNum("statFocus", Math.floor((appData.focus[dateKey] || 0) / 60));
  const streak = calcStreak();
  setNum("statStreak", streak);
  $("statStreakFoot").textContent =
    streak >= 3 ? "רצף יפה, שמרי עליו" : "כל יום עם משימה שהושלמה";
  $("navTodayCount").textContent = getDayRecord(
    formatDateKey(new Date()),
  ).tasks.filter((t) => calculateTaskProgress(t) < 100).length;

  const nr = nextReward();
  if (nr) {
    const prev = sortedRewards()
      .filter((r) => r.cost <= appData.points)
      .pop();
    const base = prev ? prev.cost : 0;
    const pct = Math.min(
      100,
      Math.round(((appData.points - base) / (nr.cost - base)) * 100),
    );
    $("nrTitle").textContent = `הפינוק הבא: ${nr.title}`;
    $("nrRemain").textContent = `עוד ${nr.cost - appData.points} נקודות`;
    $("nrFill").style.width = `${pct}%`;
  } else {
    $("nrTitle").textContent = "פתחת את כל הפינוקים";
    $("nrRemain").textContent = "הוסיפי פינוק חדש";
    $("nrFill").style.width = "100%";
  }
}

function renderCatControls(tasks) {
  $("catPicker").innerHTML = CATEGORIES.map(
    (c) =>
      `<button type="button" class="cat-chip cat-${c.id} ${appData.lastCat === c.id ? "active" : ""}" data-cat="${c.id}" role="radio" aria-checked="${appData.lastCat === c.id}">${icon(c.icon)}${c.label}</button>`,
  ).join("");

  const counts = {};
  tasks.forEach(
    (t) =>
      (counts[t.category || "study"] =
        (counts[t.category || "study"] || 0) + 1),
  );
  const used = CATEGORIES.filter((c) => counts[c.id]);
  if (used.length < 2) {
    $("catFilter").classList.add("hidden");
    activeFilter = "all";
    return;
  }
  $("catFilter").classList.remove("hidden");
  $("catFilter").innerHTML =
    `<button type="button" class="cat-chip ${activeFilter === "all" ? "active" : ""}" style="--c: var(--text); --c-soft: var(--surface-3)" data-filter="all">הכול <span class="cnt">${tasks.length}</span></button>` +
    used
      .map(
        (c) =>
          `<button type="button" class="cat-chip cat-${c.id} ${activeFilter === c.id ? "active" : ""}" data-filter="${c.id}">${icon(c.icon)}${c.label} <span class="cnt">${counts[c.id]}</span></button>`,
      )
      .join("");
}

function subtaskHtml(task, sub, big = false) {
  return `
    <li class="subtask-item ${quietRender && sub.id !== freshSubId ? "no-enter" : ""}" ${big ? 'style="font-size:18px;padding:6px 8px;"' : `draggable="true" data-drag-task="${task.id}" data-drag-sub="${sub.id}"`}>
      ${big ? "" : `<span class="sub-grip" aria-hidden="true" title="גרירה למשימה אחרת">⋮⋮</span>`}
      <label class="subtask-left">
        <input type="checkbox" data-action="toggle-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" ${sub.done ? "checked" : ""} />
        <span class="${sub.done ? "completed-text" : ""}">${escapeHtml(sub.title)}</span>
      </label>
      ${big ? "" : `<button class="icon-btn" data-action="move-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" title="העברה למשימה אחרת" aria-label="העברת הצעד למשימה אחרת">↔</button>`}
      ${big ? "" : `<button class="icon-btn" data-action="edit-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" title="עריכת צעד">${icon("i-pen")}</button>`}
      ${big ? "" : `<button class="icon-btn danger" data-action="delete-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" title="מחיקת צעד">${icon("i-x")}</button>`}
    </li>`;
}

function renderDailyView() {
  const dateKey = formatDateKey(selectedDate);
  const todayKey = formatDateKey(new Date());
  const dayName = HEBREW_DAYS[selectedDate.getDay()];
  $("currentDateTitle").textContent =
    dateKey === todayKey ? `היום, יום ${dayName}` : `יום ${dayName}`;
  $("currentDateSub").textContent =
    `${selectedDate.getDate()} ב${HEBREW_MONTHS[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`;
  $("btnGoToday").classList.toggle("hidden", dateKey === todayKey);

  const tasks = getDayRecord(dateKey).tasks;
  renderStats();
  renderCatControls(tasks);

  const spotlightEl = $("spotlightContent");
  const topTask = tasks.find((t) => t.isTopPriority);
  if (topTask) {
    const c = getCat(topTask.category);
    spotlightEl.className = "spotlight-task-title";
    spotlightEl.innerHTML = `
      <span style="display:flex;align-items:center;gap:10px" class="cat-${c.id}">
        <span class="task-cat-icon">${icon(c.icon)}</span>
        <span class="${topTask.done ? "completed-text" : ""}">${escapeHtml(topTask.title)}</span>
      </span>
      <button class="btn btn-sm btn-dark" data-action="tunnel" data-id="${topTask.id}">${icon("i-target")} התמקדי עכשיו</button>`;
  } else {
    spotlightEl.className = "spotlight-empty";
    spotlightEl.textContent =
      "לחצי על הכוכב ליד משימה כדי להצמיד אותה לכאן כמוקד המרכזי להיום.";
  }

  const listEl = $("tasksList");
  const visible = tasks.filter(
    (t) => activeFilter === "all" || (t.category || "study") === activeFilter,
  );
  if (tasks.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        ${icon("i-sparkles")}
        <div>אין עדיין משימות ליום הזה. הוסיפי משימה אחת למעלה ופרקי אותה לצעדים קטנים.</div>
      </div>`;
    return;
  }

  listEl.innerHTML = visible
    .map((task, i) => {
      const c = getCat(task.category);
      const pct = calculateTaskProgress(task);
      const subs = task.subtasks || [];
      const subDone = subs.filter((s) => s.done).length;
      const potential = POINTS.task + subs.length * POINTS.sub;
      const tone = Number.isInteger(task.tone)
        ? task.tone % TONE_COUNT
        : tasks.indexOf(task) % TONE_COUNT;
      return `
      <article class="task-card cat-${c.id} tone-${tone} ${pct === 100 ? "is-done" : ""} ${quietRender ? "no-enter" : ""}" data-card="${task.id}" style="animation-delay:${i * 0.04}s">
        <div class="task-top">
          <div class="task-main-left">
            <input type="checkbox" data-action="toggle-task" data-id="${task.id}" ${task.done ? "checked" : ""} aria-label="סימון משימה" />
            <span class="task-cat-icon">${icon(c.icon)}</span>
            <div class="task-text">
              <span class="task-title ${task.done ? "completed-text" : ""}">${escapeHtml(task.title)}</span>
              <span class="task-meta"><span class="tag">${c.label}</span>${task.carriedFrom ? '<span class="tag tag-carried" title="עברה אוטומטית מיום קודם">↩ עברה מקודם</span>' : ""}${subs.length ? `<span>${subDone}/${subs.length} צעדים</span>` : ""}<span>${potential} נק׳</span></span>
            </div>
          </div>
          <div class="task-actions">
            <button class="icon-btn star ${task.isTopPriority ? "active" : ""}" data-action="star" data-id="${task.id}" title="סמני כמשימה המרכזית להיום">${icon("i-star")}</button>
            <button class="icon-btn ai-only" data-action="ai-breakdown" data-id="${task.id}" title="איך הכי קל להתקדם? (עוזר)" aria-label="איך הכי קל להתקדם במשימה, עם העוזר">${icon("i-sparkles")}</button>
            <button class="icon-btn" data-action="edit-task" data-id="${task.id}" title="עריכת משימה">${icon("i-pen")}</button>
            <button class="icon-btn" data-action="tunnel" data-id="${task.id}" title="מצב מנהרה">${icon("i-target")}</button>
            <button class="icon-btn danger" data-action="delete-task" data-id="${task.id}" title="מחיקת משימה">${icon("i-trash")}</button>
          </div>
        </div>
        ${subs.length ? `<div class="task-progress"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div><span>${pct}%</span></div>` : ""}
        <ul class="subtasks-list">${subs.map((s) => subtaskHtml(task, s)).join("")}</ul>
        <form class="add-subtask-form" data-task-id="${task.id}">
          <input type="text" placeholder="+ הוסיפי צעד קטן ולחצי Enter" autocomplete="off" />
        </form>
      </article>`;
    })
    .join("");
}

/* ==================== עריכה בתוך השורה (צעד קטן) ==================== */
function startInlineSubEdit(taskId, subId, li) {
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const task = dayRecord.tasks.find((t) => t.id === taskId);
  const sub = task?.subtasks?.find((s) => s.id === subId);
  const label = li?.querySelector(".subtask-left");
  if (!sub || !label) return;

  const input = document.createElement("input");
  input.type = "text";
  input.className = "inline-edit-input";
  input.value = sub.title;
  input.setAttribute("aria-label", "עריכת צעד");
  label.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    const v = input.value.trim();
    if (save && v && v !== sub.title) {
      sub.title = v;
      task.updatedAt = Date.now();
      dayRecord.updatedAt = Date.now();
      persist();
    }
    renderAll();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

// לחיצה כפולה על שם משימה פותחת את חלונית העריכה
document.addEventListener("dblclick", (e) => {
  const title = e.target.closest(".task-card .task-title");
  if (!title) return;
  const id = title.closest(".task-card")?.dataset.card;
  if (id) openEditTaskModal(id);
});

/* ==================== עריכת משימה ==================== */
function renderEditModalCategories() {
  $("editCatPicker").innerHTML = CATEGORIES.map(
    (c) =>
      `<button type="button" class="cat-chip cat-${c.id} ${editingTaskCat === c.id ? "active" : ""}" data-edit-cat="${c.id}">${icon(c.icon)}${c.label}</button>`,
  ).join("");
}

function createEditSubtaskRow(sub = null) {
  const row = document.createElement("div");
  row.className = "edit-subtask-row";
  if (sub?.id) row.dataset.subId = sub.id;
  row.innerHTML = `
    <input type="text" class="edit-subtask-input" value="${escapeHtml(sub?.title || "")}" placeholder="שם הצעד הקטן..." autocomplete="off" />
    <button type="button" class="icon-btn danger" data-remove-edit-sub title="מחיקת צעד">${icon("i-x")}</button>
  `;
  return row;
}

function openEditTaskModal(taskId) {
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const task = dayRecord.tasks.find((t) => t.id === taskId);
  if (!task) return;

  editingTaskId = taskId;
  editingTaskCat = task.category || "study";
  $("editTaskTitle").value = task.title || "";
  renderEditModalCategories();

  const list = $("editSubtasksList");
  list.innerHTML = "";
  (task.subtasks || []).forEach((s) =>
    list.appendChild(createEditSubtaskRow(s)),
  );

  $("editTaskModal").classList.remove("hidden");
  $("editTaskTitle").focus();
}

function closeEditTaskModal() {
  editingTaskId = null;
  $("editTaskModal").classList.add("hidden");
}

$("editCatPicker").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-edit-cat]");
  if (!chip) return;
  editingTaskCat = chip.dataset.editCat;
  renderEditModalCategories();
});

$("btnAddEditSubtask").addEventListener("click", () => {
  const row = createEditSubtaskRow();
  $("editSubtasksList").appendChild(row);
  row.querySelector("input").focus();
});

$("editSubtasksList").addEventListener("click", (e) => {
  if (e.target.closest("[data-remove-edit-sub]")) {
    e.target.closest(".edit-subtask-row")?.remove();
  }
});

$("btnDeleteEditTask")?.addEventListener("click", () => {
  if (!editingTaskId) return;
  if (!confirm("למחוק את המשימה הזו וכל הצעדים שלה?")) return;
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  dayRecord.tasks = dayRecord.tasks.filter((t) => t.id !== editingTaskId);
  dayRecord.updatedAt = Date.now();
  closeEditTaskModal();
  persist();
  renderAll();
  showToast("המשימה נמחקה", "i-trash");
});

$("btnCloseEditTask").addEventListener("click", closeEditTaskModal);
$("btnCancelEditTask").addEventListener("click", closeEditTaskModal);
$("editTaskModal").addEventListener("mousedown", (e) => {
  if (e.target === $("editTaskModal")) closeEditTaskModal();
});

$("editTaskForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!editingTaskId) return;

  const newTitle = $("editTaskTitle").value.trim();
  if (!newTitle) return;

  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const task = dayRecord.tasks.find((t) => t.id === editingTaskId);
  if (!task) return closeEditTaskModal();

  const oldSubMap = new Map((task.subtasks || []).map((s) => [s.id, s]));
  const rows = Array.from(
    $("editSubtasksList").querySelectorAll(".edit-subtask-row"),
  );
  const updatedSubtasks = rows
    .map((row) => {
      const title = row.querySelector(".edit-subtask-input").value.trim();
      if (!title) return null;
      const existing = row.dataset.subId
        ? oldSubMap.get(row.dataset.subId)
        : null;
      return {
        id: existing?.id || uid(),
        title,
        done: Boolean(existing?.done),
        awarded: Boolean(existing?.awarded),
      };
    })
    .filter(Boolean);

  task.title = newTitle;
  task.category = editingTaskCat;
  task.subtasks = updatedSubtasks;
  task.updatedAt = Date.now();
  if (updatedSubtasks.length > 0) {
    task.done = updatedSubtasks.every((s) => s.done);
  }
  dayRecord.updatedAt = Date.now();

  syncTaskAwards(task, dayRecord);
  closeEditTaskModal();
  persist();
  renderAll();
  showToast("המשימה עודכנה", "i-check");
});

/* ==================== אירועים חשובים ==================== */
const EVENT_TYPES = {
  exam: { label: "מבחן", color: "#f4a9a9" },
  final: { label: "מבחן מסכם", color: "#f5bd9c" },
  birthday: { label: "יום הולדת", color: "#f2b5da" },
  wedding: { label: "חתונה", color: "#c9b8f2" },
  family: { label: "אירוע משפחתי", color: "#a8e0c8" },
  other: { label: "אחר", color: "#b9d8f5" },
};
const REMIND_OPTIONS = [
  [0, "ביום האירוע בלבד"],
  [1, "גם יום לפני"],
  [3, "גם 3 ימים לפני"],
  [7, "גם שבוע לפני"],
];
const NOTIFIED_KEY = "sp_event_notified";
let editingEventId = null;

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDaysTo(date, n) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}
function occurrenceInYear(ev, year) {
  const [, m, d] = ev.date.split("-").map(Number);
  const day = Math.min(d, new Date(year, m, 0).getDate()); // 29.2 -> 28.2 בשנה רגילה
  return new Date(year, m - 1, day);
}
function eventOccursOn(ev, key) {
  if (!ev || !ev.date) return false;
  if (ev.date === key) return true;
  if (ev.repeat !== "yearly") return false;
  const y = Number(key.slice(0, 4));
  if (y <= Number(ev.date.slice(0, 4))) return false;
  return formatDateKey(occurrenceInYear(ev, y)) === key;
}
function eventsOnDay(key) {
  return (appData.events || []).filter((ev) => eventOccursOn(ev, key));
}
function nextOccurrence(ev, from) {
  const start = parseDateKey(ev.date);
  if (ev.repeat !== "yearly") return start >= from ? start : null;
  for (let y = Math.max(from.getFullYear(), start.getFullYear()); y <= from.getFullYear() + 1; y++) {
    const occ = y === start.getFullYear() ? start : occurrenceInYear(ev, y);
    if (occ >= from) return occ;
  }
  return null;
}
function daysUntilLabel(date) {
  const today = parseDateKey(formatDateKey(new Date()));
  const n = Math.round((date - today) / 86400000);
  if (n === 0) return "היום";
  if (n === 1) return "מחר";
  return `בעוד ${n} ימים`;
}

function renderEvents() {
  const list = $("eventsList");
  if (list) {
    const today = parseDateKey(formatDateKey(new Date()));
    const upcoming = (appData.events || [])
      .map((ev) => ({ ev, date: nextOccurrence(ev, today) }))
      .filter((x) => x.date)
      .sort((a, b) => a.date - b.date)
      .slice(0, 15);
    list.innerHTML = upcoming.length
      ? upcoming
          .map(({ ev, date }) => {
            const t = EVENT_TYPES[ev.type] || EVENT_TYPES.other;
            return `<button type="button" class="event-row" style="--ev:${t.color}" data-event-id="${escapeHtml(ev.id)}">
              <span class="event-bar"></span>
              <span class="event-main"><b>${escapeHtml(ev.title)}</b>
                <small>${t.label} · יום ${HEBREW_DAYS[date.getDay()]}, ${date.getDate()} ב${HEBREW_MONTHS[date.getMonth()]} ${date.getFullYear()}${ev.repeat === "yearly" ? " · חוזר כל שנה" : ""}</small>
                ${ev.notes ? `<small class="event-notes">${escapeHtml(ev.notes)}</small>` : ""}
              </span>
              <span class="event-when">${daysUntilLabel(date)}</span>
            </button>`;
          })
          .join("")
      : '<p class="subtitle">עדיין אין אירועים. הוסיפי מבחן, יום הולדת או חתונה, ותקבלי תזכורת.</p>';
  }
  const box = $("dayEvents");
  if (box) {
    const key = formatDateKey(selectedDate);
    const evs = eventsOnDay(key);
    box.classList.toggle("hidden", !evs.length);
    box.innerHTML = evs
      .map((ev) => {
        const t = EVENT_TYPES[ev.type] || EVENT_TYPES.other;
        return `<button type="button" class="event-chip" style="--ev:${t.color}" data-event-id="${escapeHtml(ev.id)}">${icon("i-bell")}<b>${escapeHtml(ev.title)}</b><span>${t.label}</span></button>`;
      })
      .join("");
  }
}

/* ---------- ייצוא ליומן (iCalendar / .ics) ---------- */
function icsEscape(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\n|\r/g, "\\n");
}
function icsFoldLine(line) {
  const encoder = new TextEncoder();
  let out = "";
  let chunk = "";
  let bytes = 0;
  let limit = 75;
  for (const char of String(line)) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit && chunk) {
      out += chunk + "\r\n ";
      chunk = char;
      bytes = size;
      limit = 74; // הרווח בתחילת שורת ההמשך כבר נכתב
    } else {
      chunk += char;
      bytes += size;
    }
  }
  return out + chunk;
}
function icsDate(key) {
  return String(key || "").replace(/-/g, "");
}
function addDateKey(key, days) {
  return formatDateKey(addDaysTo(parseDateKey(key), days));
}
function downloadCalendar() {
  const events = (appData.events || []).filter((ev) => ev?.date && ev?.title);
  if (!events.length) {
    showToast("עדיין אין אירועים לייצוא", "i-calendar");
    return;
  }
  const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Study Planner//Hebrew Calendar//HE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:מתכנן הלמידה",
    "X-WR-TIMEZONE:Asia/Jerusalem",
  ];
  events.forEach((ev) => {
    const typeLabel = (EVENT_TYPES[ev.type] || EVENT_TYPES.other).label;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsEscape(ev.id || uid())}@study-planner.local`,
      `DTSTAMP:${now}`,
      `SUMMARY:${icsEscape(ev.title)}`,
      `DTSTART;VALUE=DATE:${icsDate(ev.date)}`,
      `DTEND;VALUE=DATE:${icsDate(addDateKey(ev.date, 1))}`,
      `CATEGORIES:${icsEscape(typeLabel)}`,
      `DESCRIPTION:${icsEscape(ev.notes || "")}`,
      "STATUS:CONFIRMED",
    );
    if (ev.repeat === "yearly") lines.push("RRULE:FREQ=YEARLY");
    // תזכורת ביום האירוע בבוקר, ותזכורת מוקדמת לפי ההגדרה באירוע.
    const alarmTriggers = ["PT9H"];
    const remind = Number(ev.remind) || 0;
    if (remind > 0) alarmTriggers.push(`-P${remind}D`);
    [...new Set(alarmTriggers)].forEach((trigger) => {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `TRIGGER:${trigger}`,
        `DESCRIPTION:${icsEscape(`תזכורת: ${ev.title}`)}`,
        "END:VALARM",
      );
    });
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  const content = "\uFEFF" + lines.map(icsFoldLine).join("\r\n") + "\r\n";
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `study-planner-events-${formatDateKey(new Date())}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  showToast(`יוצאו ${events.length} אירועים לקובץ יומן`, "i-calendar");
}
$("btnExportCalendar")?.addEventListener("click", downloadCalendar);

function googleCalendarUrl(ev) {
  const start = icsDate(ev.date);
  const end = icsDate(addDateKey(ev.date, 1));
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title || "אירוע",
    dates: `${start}/${end}`,
    details: [ev.notes || "", Number(ev.remind) > 0 ? `תזכורת במתכנן: ${ev.remind} ימים לפני וביום האירוע.` : "תזכורת ביום האירוע."].filter(Boolean).join("\n\n"),
    ctz: "Asia/Jerusalem",
  });
  if (ev.repeat === "yearly") params.set("recur", "RRULE:FREQ=YEARLY");
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/* ---------- תכנון לקראת מבחן ---------- */
let examPlanDraft = null;
function closeExamPlanModal() {
  $("examPlanModal")?.classList.add("hidden");
  examPlanDraft = null;
  $("examPlanPreview")?.classList.add("hidden");
  $("examPlanPreview").innerHTML = "";
  $("btnSaveExamPlan").disabled = true;
}
function openExamPlanModal() {
  const today = formatDateKey(new Date());
  $("examPlanName").value = "";
  $("examPlanDate").min = addDateKey(today, 1);
  $("examPlanDate").value = addDateKey(today, 7);
  $("examPlanChapters").value = "";
  $("examPlanCount").value = "8";
  $("examNoSaturday").checked = true;
  $("examReviewDays").value = "2";
  examPlanDraft = null;
  $("examPlanPreview").classList.add("hidden");
  $("examPlanPreview").innerHTML = "";
  $("btnSaveExamPlan").disabled = true;
  $("examPlanModal").classList.remove("hidden");
  setTimeout(() => $("examPlanName").focus(), 50);
}
function invalidateExamPreview() {
  examPlanDraft = null;
  $("btnSaveExamPlan").disabled = true;
  $("examPlanPreview").classList.add("hidden");
}
function buildExamPlan() {
  const name = $("examPlanName").value.trim().slice(0, 70);
  const dateKey = $("examPlanDate").value;
  const rawChapters = $("examPlanChapters").value
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 200);
  const rawCountText = $("examPlanCount").value.trim();
  const rawCount = Number(rawCountText);
  const validCount = Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= 200;
  const chapters = rawChapters.length
    ? rawChapters
    : validCount
      ? Array.from({ length: rawCount }, (_, i) => `פרק ${i + 1}`)
      : [];
  const noSaturday = $("examNoSaturday").checked;
  const wantedReviewDays = Number($("examReviewDays").value) || 2;
  const preview = $("examPlanPreview");
  const todayKey = formatDateKey(new Date());
  const error = (message) => {
    preview.innerHTML = `<p class="exam-plan-error">${escapeHtml(message)}</p>`;
    preview.classList.remove("hidden");
    examPlanDraft = null;
    $("btnSaveExamPlan").disabled = true;
    return null;
  };
  if (!name) return error("כתבי שם למבחן.");
  if (!dateKey) return error("בחרי תאריך למבחן.");
  if (dateKey <= todayKey) return error("תאריך המבחן צריך להיות בעתיד.");
  if (!rawChapters.length && !validCount) {
    return error("הזיני רשימת פרקים או מספר שלם בין 1 ל-200.");
  }
  const examDate = parseDateKey(dateKey);
  const available = [];
  for (let day = parseDateKey(todayKey); day < examDate; day = addDaysTo(day, 1)) {
    if (noSaturday && day.getDay() === 6) continue;
    available.push(formatDateKey(day));
  }
  if (available.length < 2) return error("אין מספיק ימים עד המבחן כדי לשלב לימוד וחזרה. בחרי תאריך מאוחר יותר.");
  const reviewCount = Math.min(wantedReviewDays, available.length - 1);
  const studyDates = available.slice(0, -reviewCount);
  const reviewDates = available.slice(-reviewCount);
  const slots = Math.min(chapters.length, studyDates.length);
  const studyPlan = [];
  for (let i = 0; i < slots; i++) {
    const start = Math.floor((i * chapters.length) / slots);
    const end = Math.floor(((i + 1) * chapters.length) / slots);
    const assigned = chapters.slice(start, end);
    const dayIndex = slots === 1
      ? Math.floor((studyDates.length - 1) / 2)
      : Math.floor((i * (studyDates.length - 1)) / (slots - 1));
    studyPlan.push({ key: studyDates[dayIndex], chapters: assigned, review: false });
  }
  reviewDates.forEach((key, i) => studyPlan.push({ key, chapters: chapters, review: true, reviewIndex: i + 1 }));
  studyPlan.sort((a, b) => a.key.localeCompare(b.key));
  const dateLabel = (key) => {
    const d = parseDateKey(key);
    return `${HEBREW_DAYS[d.getDay()]}, ${d.getDate()}.${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const cards = studyPlan.map((day) => {
    const detail = day.review
      ? `חזרה על כל ${chapters.length} הפרקים`
      : day.chapters.join(" · ");
    return `<div class="exam-plan-day ${day.review ? "is-review" : ""}"><b>${dateLabel(day.key)}${day.review ? " · יום חזרה" : ""}</b><span>${escapeHtml(detail)}</span></div>`;
  }).join("");
  preview.innerHTML = `<h3>כך תתחלק התוכנית</h3><p>${chapters.length} פרקים · ${studyPlan.filter((x) => !x.review).length} ימי לימוד · ${reviewDates.length} ימי חזרה${noSaturday ? " · ללא שבת" : ""}</p>${cards}<p>המבחן יתווסף אוטומטית לאירועים עם תזכורת 3 ימים מראש.</p>`;
  preview.classList.remove("hidden");
  examPlanDraft = { name, date: dateKey, chapters, studyPlan, noSaturday };
  $("btnSaveExamPlan").disabled = false;
  return examPlanDraft;
}
function saveExamPlan() {
  if (!examPlanDraft) return;
  const plan = examPlanDraft;
  const examId = uid();
  plan.studyPlan.forEach((day) => {
    const rec = getDayRecord(day.key);
    const titles = day.review
      ? [`חזרה למבחן ${plan.name}: כל ${plan.chapters.length} הפרקים`]
      : [`לימוד למבחן ${plan.name}: ${day.chapters.join(" · ")}`];
    titles.forEach((title) => {
      const prev = rec.tasks[rec.tasks.length - 1];
      const prevTone = prev ? (Number.isInteger(prev.tone) ? prev.tone : rec.tasks.length - 1) : -1;
      rec.tasks.push({
        id: uid(),
        title: title.slice(0, 120),
        tone: (prevTone + 1) % TONE_COUNT,
        category: day.review ? "practice" : "study",
        done: false,
        isTopPriority: rec.tasks.length === 0,
        subtasks: [],
        examPlanId: examId,
        updatedAt: Date.now(),
      });
    });
    rec.updatedAt = Date.now();
  });
  if (!Array.isArray(appData.events)) appData.events = [];
  appData.events.push({
    id: examId,
    title: `מבחן: ${plan.name}`,
    type: "exam",
    date: plan.date,
    repeat: "none",
    remind: 3,
    notes: `תוכנית לימוד שנוצרה במתכנן: ${plan.chapters.length} פרקים, ${plan.studyPlan.filter((x) => x.review).length} ימי חזרה${plan.noSaturday ? ", ללא לימוד בשבת" : ""}.`,
  });
  persist();
  renderAll();
  closeExamPlanModal();
  checkEventReminders();
  showToast("תוכנית הלימוד נשמרה והמבחן נוסף לאירועים", "i-check");
}

$("btnExamPlan")?.addEventListener("click", openExamPlanModal);
$("btnCloseExamPlan")?.addEventListener("click", closeExamPlanModal);
$("btnCancelExamPlan")?.addEventListener("click", closeExamPlanModal);
$("examPlanModal")?.addEventListener("mousedown", (e) => {
  if (e.target === $("examPlanModal")) closeExamPlanModal();
});
$("btnBuildExamPreview")?.addEventListener("click", buildExamPlan);
$("examPlanForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!examPlanDraft) buildExamPlan();
  if (examPlanDraft) saveExamPlan();
});
["examPlanName", "examPlanDate", "examPlanChapters", "examPlanCount", "examNoSaturday", "examReviewDays"].forEach((id) => {
  $(id)?.addEventListener("input", invalidateExamPreview);
  $(id)?.addEventListener("change", invalidateExamPreview);
});

function openEventModal(id = null, presetKey = null) {
  const ev = id ? (appData.events || []).find((e) => e.id === id) : null;
  editingEventId = ev ? ev.id : null;
  $("eventModalTitle").textContent = ev ? "עריכת אירוע" : "אירוע חדש";
  $("eventTitle").value = ev?.title || "";
  $("eventType").innerHTML = Object.entries(EVENT_TYPES)
    .map(([k, t]) => `<option value="${k}">${t.label}</option>`)
    .join("");
  $("eventType").value = ev?.type || "exam";
  $("eventDate").value = ev?.date || presetKey || formatDateKey(selectedDate);
  $("eventRepeat").checked = ev ? ev.repeat === "yearly" : false;
  $("eventRemind").innerHTML = REMIND_OPTIONS.map(
    ([v, l]) => `<option value="${v}">${l}</option>`,
  ).join("");
  $("eventRemind").value = String(ev?.remind ?? 1);
  $("eventNotes").value = ev?.notes || "";
  $("btnDeleteEvent").classList.toggle("hidden", !ev);
  $("btnEventGoogle").classList.toggle("hidden", !ev);
  $("eventModal").classList.remove("hidden");
  setTimeout(() => $("eventTitle").focus(), 50);
}
function closeEventModal() {
  $("eventModal").classList.add("hidden");
  editingEventId = null;
}

$("eventType").addEventListener("change", () => {
  if (!editingEventId && $("eventType").value === "birthday") {
    $("eventRepeat").checked = true;
  }
});
$("btnAddEvent")?.addEventListener("click", () => openEventModal());
$("btnAddEventDaily")?.addEventListener("click", () =>
  openEventModal(null, formatDateKey(selectedDate)),
);
$("btnCloseEvent").addEventListener("click", closeEventModal);
$("btnCancelEvent").addEventListener("click", closeEventModal);
$("eventModal").addEventListener("mousedown", (e) => {
  if (e.target === $("eventModal")) closeEventModal();
});
["eventsList", "dayEvents"].forEach((id) =>
  $(id)?.addEventListener("click", (e) => {
    const el = e.target.closest("[data-event-id]");
    if (el) openEventModal(el.dataset.eventId);
  }),
);

$("eventForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("eventTitle").value.trim().slice(0, 80);
  const date = $("eventDate").value;
  if (!title || !date) return;
  const data = {
    title,
    type: $("eventType").value,
    date,
    repeat: $("eventRepeat").checked ? "yearly" : "none",
    remind: Number($("eventRemind").value) || 0,
    notes: $("eventNotes").value.trim().slice(0, 140),
  };
  if (!Array.isArray(appData.events)) appData.events = [];
  if (editingEventId) {
    appData.events = appData.events.map((ev) =>
      ev.id === editingEventId ? { ...ev, ...data } : ev,
    );
  } else {
    appData.events.push({ id: uid(), ...data });
  }
  persist();
  closeEventModal();
  renderAll();
  showToast("האירוע נשמר", "i-check");
  if (notifPermission() === "default") requestNotifPermission();
  checkEventReminders();
});

$("btnEventGoogle")?.addEventListener("click", () => {
  if (!editingEventId) return;
  const ev = (appData.events || []).find((x) => x.id === editingEventId);
  if (!ev) return;
  window.open(googleCalendarUrl(ev), "_blank", "noopener,noreferrer");
});

$("btnDeleteEvent").addEventListener("click", () => {
  if (!editingEventId || !confirm("למחוק את האירוע?")) return;
  appData.events = appData.events.filter((ev) => ev.id !== editingEventId);
  persist();
  closeEventModal();
  renderAll();
});

/* תזכורות: מופיעות כשהאפליקציה פתוחה (הודעה בתוך האפליקציה + התראת דפדפן אם אושרה) */
function loadNotified() {
  try {
    return JSON.parse(localStorage.getItem(NOTIFIED_KEY) || "{}");
  } catch (_) {
    return {};
  }
}
function checkEventReminders() {
  if (!Array.isArray(appData.events) || !appData.events.length) return;
  const today = parseDateKey(formatDateKey(new Date()));
  const notified = loadNotified();
  let changed = false;
  appData.events.forEach((ev) => {
    const offsets = ev.remind > 0 ? [0, ev.remind] : [0];
    offsets.forEach((off) => {
      const target = formatDateKey(addDaysTo(today, off));
      if (!eventOccursOn(ev, target)) return;
      const k = `${ev.id}|${target}|${off}`;
      if (notified[k]) return;
      notified[k] = 1;
      changed = true;
      const label = (EVENT_TYPES[ev.type] || EVENT_TYPES.other).label;
      const msg =
        off === 0
          ? `היום: ${ev.title}`
          : off === 1
            ? `מחר: ${ev.title}`
            : `בעוד ${off} ימים: ${ev.title}`;
      showToast(msg, "i-bell");
      sendBrowserNotification(label, msg, "events");
    });
  });
  if (changed) {
    const limit = formatDateKey(addDaysTo(today, -30));
    Object.keys(notified).forEach((k) => {
      if (k.split("|")[1] < limit) delete notified[k];
    });
    try {
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify(notified));
    } catch (_) {}
  }
}
setInterval(checkEventReminders, 60000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkEventReminders();
});
setTimeout(checkEventReminders, 3000);

function renderYearlyView() {
  $("yearTitle").textContent = selectedYear;
  const now = new Date();
  const todayKey = formatDateKey(now);

  $("monthsGrid").innerHTML = HEBREW_MONTHS.map((monthName, monthIdx) => {
    const firstDay = new Date(selectedYear, monthIdx, 1).getDay();
    const daysInMonth = new Date(selectedYear, monthIdx + 1, 0).getDate();
    let cells = ["א", "ב", "ג", "ד", "ה", "ו", "ש"]
      .map((w) => `<div class="weekday-label">${w}</div>`)
      .join("");
    for (let i = 0; i < firstDay; i++) cells += `<div></div>`;
    for (let day = 1; day <= daysInMonth; day++) {
      const key = formatDateKey(new Date(selectedYear, monthIdx, day));
      const tasks = appData.days[key]?.tasks || [];
      let cls = "";
      let dot = '<span class="day-dot"></span>';
      if (tasks.length) {
        const allDone = tasks.every((t) => calculateTaskProgress(t) === 100);
        cls = allDone ? "has-done" : "has-active";
        dot = `<span class="day-dot ${allDone ? "dot-done" : "dot-active"}"></span>`;
      }
      const evs = eventsOnDay(key);
      const evAttr = evs.length
        ? ` style="--ev:${EVENT_TYPES[evs[0].type]?.color || "#b9d8f5"}" title="${escapeHtml(evs.map((e) => e.title).join(" · "))}"`
        : "";
      cells += `<button class="day-cell ${cls} ${evs.length ? "has-event" : ""} ${key === todayKey ? "today" : ""}" data-date="${key}"${evAttr}><span>${day}</span>${dot}</button>`;
    }
    const isCurrent =
      selectedYear === now.getFullYear() && monthIdx === now.getMonth();
    return `
      <div class="month-card ${isCurrent ? "current" : ""}" style="animation-delay:${monthIdx * 0.03}s">
        <div class="month-name">${monthName}</div>
        <div class="days-grid">${cells}</div>
      </div>`;
  }).join("");
}

/* ==================== סיכום שבועי ==================== */
function startOfWeek(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}
let selectedWeekStart = startOfWeek(new Date());

function collectWeek(start) {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + i,
    );
    const key = formatDateKey(date);
    const tasks = appData.days[key]?.tasks || [];
    const done = tasks.filter((t) => calculateTaskProgress(t) === 100).length;
    const pct = tasks.length
      ? Math.round(
          tasks.reduce((a, t) => a + calculateTaskProgress(t), 0) /
            tasks.length,
        )
      : null;
    days.push({
      date,
      key,
      tasks,
      done,
      pct,
      focusMin: Math.floor((appData.focus[key] || 0) / 60),
      points: Math.max(0, appData.pointsByDay[key] || 0),
    });
  }
  const allTasks = days.flatMap((d) => d.tasks);
  const withTasks = days.filter((d) => d.pct !== null);
  return {
    days,
    allTasks,
    totalTasks: allTasks.length,
    doneTasks: days.reduce((a, d) => a + d.done, 0),
    avgPct: withTasks.length
      ? Math.round(withTasks.reduce((a, d) => a + d.pct, 0) / withTasks.length)
      : 0,
    activeDays: days.filter((d) => d.done > 0 || d.focusMin > 0).length,
    focusMin: days.reduce((a, d) => a + d.focusMin, 0),
    points: days.reduce((a, d) => a + d.points, 0),
  };
}

function renderWeeklyView() {
  const w = collectWeek(selectedWeekStart);
  const prevStart = new Date(selectedWeekStart);
  prevStart.setDate(prevStart.getDate() - 7);
  const prev = collectWeek(prevStart);
  const todayKey = formatDateKey(new Date());

  const first = w.days[0].date;
  const last = w.days[6].date;
  const sameMonth = first.getMonth() === last.getMonth();
  $("weekTitle").textContent = sameMonth
    ? `${first.getDate()}–${last.getDate()} ב${HEBREW_MONTHS[first.getMonth()]} ${last.getFullYear()}`
    : `${first.getDate()} ב${HEBREW_MONTHS[first.getMonth()]} – ${last.getDate()} ב${HEBREW_MONTHS[last.getMonth()]} ${last.getFullYear()}`;

  let msg;
  if (!w.totalTasks && !w.focusMin) {
    msg = "אין עדיין נתונים לשבוע הזה. אפשר להתחיל ממשימה אחת קטנה.";
  } else if (prev.doneTasks && w.doneTasks > prev.doneTasks) {
    msg = `השלמת ${w.doneTasks - prev.doneTasks} משימות יותר מהשבוע הקודם. כל הכבוד.`;
  } else if (w.activeDays >= 4) {
    msg = `למדת ב-${w.activeDays} ימים השבוע. זו התמדה אמיתית.`;
  } else if (w.doneTasks) {
    msg = `השלמת ${w.doneTasks} משימות השבוע. כל צעד נחשב.`;
  } else {
    msg = "שבוע שקט עד עכשיו. מספיק צעד קטן אחד כדי להתחיל.";
  }
  $("weekMessage").textContent = msg;

  const diff = (cur, old) =>
    old || cur
      ? (cur >= old ? `+${cur - old}` : `${cur - old}`) + " משבוע קודם"
      : "";
  const stat = (cls, label, value, foot) =>
    `<div class="week-stat ${cls}"><span class="ws-label">${label}</span><strong class="ws-num">${value}</strong><small>${foot}</small></div>`;
  $("weekStats").innerHTML =
    stat(
      "cat-study",
      "משימות שהושלמו",
      `${w.doneTasks}<em>/${w.totalTasks}</em>`,
      diff(w.doneTasks, prev.doneTasks),
    ) +
    stat(
      "cat-personal",
      "ימים פעילים",
      `${w.activeDays}<em>/7</em>`,
      diff(w.activeDays, prev.activeDays),
    ) +
    stat(
      "cat-write",
      "דקות מיקוד",
      w.focusMin,
      diff(w.focusMin, prev.focusMin),
    ) +
    stat("cat-practice", "נקודות", w.points, diff(w.points, prev.points));

  $("weekMap").innerHTML = w.days
    .map((d) => {
      const h = d.pct === null ? 0 : Math.max(d.pct, 4);
      const cls = d.pct === null ? "empty" : d.pct === 100 ? "full" : "";
      return `<button class="wm-day ${cls} ${d.key === todayKey ? "today" : ""}" data-date="${d.key}" title="${d.done}/${d.tasks.length} משימות">
        <span class="wm-pct">${d.pct === null ? "–" : d.pct + "%"}</span>
        <span class="wm-bar"><span class="wm-fill" style="height:${h}%"></span></span>
        <span class="wm-name">${HEBREW_DAYS[d.date.getDay()]}</span>
        <span class="wm-date">${d.date.getDate()}/${d.date.getMonth() + 1}</span>
        <span class="wm-meta">${d.done}/${d.tasks.length} · ${d.focusMin} דק׳</span>
      </button>`;
    })
    .join("");

  const rows = CATEGORIES.map((c) => {
    const list = w.allTasks.filter((t) => (t.category || "study") === c.id);
    if (!list.length) return "";
    const done = list.filter((t) => calculateTaskProgress(t) === 100).length;
    const pct = Math.round(
      list.reduce((a, t) => a + calculateTaskProgress(t), 0) / list.length,
    );
    return `<div class="wc-row cat-${c.id}">
      <span class="wc-name">${icon(c.icon)} ${c.label}</span>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:var(--c)"></div></div>
      <span class="wc-num">${done}/${list.length}</span>
    </div>`;
  }).join("");
  $("weekCats").innerHTML =
    rows || '<p class="week-empty">אין משימות השבוע.</p>';
}

function renderRewardsView() {
  const pts = appData.points;
  $("heroPoints").textContent = pts;
  const list = sortedRewards();
  const nr = nextReward();
  const prev = list.filter((r) => r.cost <= pts).pop();
  const base = prev ? prev.cost : 0;
  const pct = nr ? (pts - base) / (nr.cost - base) : 1;
  $("ringFg").style.strokeDashoffset = String(
    327 - 327 * Math.min(1, Math.max(0, pct)),
  );

  const unlocked = list.filter((r) => pts >= r.cost && !r.claimed).length;
  if (nr) {
    $("heroTitle").textContent = unlocked
      ? `יש לך ${unlocked === 1 ? "פינוק אחד שמחכה" : unlocked + " פינוקים שמחכים"}`
      : "כל צעד קטן נספר";
    $("heroSub").textContent = `עוד ${nr.cost - pts} נקודות עד "${nr.title}".`;
  } else {
    $("heroTitle").textContent = "פתחת את כל הפינוקים";
    $("heroSub").textContent = "הוסיפי פינוק חדש עם רף גבוה יותר כדי להמשיך.";
  }

  $("rewardsGrid").innerHTML = list
    .map((r, i) => {
      const isUnlocked = pts >= r.cost;
      const state = r.claimed ? "claimed" : isUnlocked ? "unlocked" : "";
      const p = Math.min(100, Math.round((pts / r.cost) * 100));
      let action = "";
      if (r.claimed)
        action = `<button class="btn btn-ghost" data-action="unclaim-reward" data-id="${r.id}">${icon("i-check")} מומש</button>`;
      else if (isUnlocked)
        action = `<button class="btn btn-dark" data-action="claim-reward" data-id="${r.id}">${icon("i-gift")} מימשתי</button>`;
      return `
        <div class="reward-item ${state}" style="animation-delay:${i * 0.04}s">
          <button class="icon-btn danger r-del" data-action="delete-reward" data-id="${r.id}" title="מחיקה">${icon("i-x")}</button>
          <span class="r-icon">${icon(r.claimed ? "i-check" : isUnlocked ? "i-gift" : "i-lock")}</span>
          <span class="r-title">${escapeHtml(r.title)}</span>
          <span class="r-cost">${r.cost} נקודות</span>
          ${isUnlocked ? "" : `<div class="progress-track gold"><div class="progress-fill" style="width:${p}%"></div></div>`}
          ${action ? `<div class="r-actions">${action}</div>` : ""}
        </div>`;
    })
    .join("");

  const toneVar = {
    blue: "blue",
    green: "green",
    amber: "amber",
    violet: "violet",
    pink: "pink",
  };
  $("pointsLog").innerHTML = appData.pointsLog.length
    ? appData.pointsLog
        .slice(0, 40)
        .map((l) => {
          const t = toneVar[l.tone] || "blue";
          const when = new Date(l.ts).toLocaleString("he-IL", {
            day: "numeric",
            month: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });
          return `
          <li>
            <span class="pl-ic" style="background:var(--${t}-soft);color:var(--${t})">${icon(l.icon || "i-check")}</span>
            <span class="pl-text">${escapeHtml(l.reason)}<small>${when}</small></span>
            <span class="pl-amt ${l.amount > 0 ? "plus" : "minus"}">${l.amount > 0 ? "+" : ""}${l.amount}</span>
          </li>`;
        })
        .join("")
    : `<li class="subtitle">עוד אין פעילות. סמני משימה ראשונה כדי לצבור נקודות.</li>`;
}

function renderTunnelView() {
  const overlay = $("tunnelView");
  if (!tunnelTaskId) {
    overlay.classList.add("hidden");
    return;
  }
  const task = getDayRecord(formatDateKey(selectedDate)).tasks.find(
    (t) => t.id === tunnelTaskId,
  );
  if (!task) {
    tunnelTaskId = null;
    overlay.classList.add("hidden");
    return;
  }
  overlay.classList.remove("hidden");
  const c = getCat(task.category);
  const pct = calculateTaskProgress(task);
  $("tunnelContent").innerHTML = `
    <div class="cat-${c.id}">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
        <span class="task-cat-icon">${icon(c.icon)}</span>
        <h2 style="font-size:26px" class="${task.done ? "completed-text" : ""}">${escapeHtml(task.title)}</h2>
      </div>
      <div class="progress-track" style="height:10px;margin-bottom:18px"><div class="progress-fill" style="width:${pct}%;background:var(--c)"></div></div>
      <ul class="subtasks-list">${(task.subtasks || []).map((s) => subtaskHtml(task, s, true)).join("")}</ul>
      <form class="add-subtask-form" style="margin-top:16px" data-task-id="${task.id}">
        <input type="text" placeholder="+ הוסיפי צעד קטן למשימה זו" autocomplete="off" />
      </form>
    </div>`;
}

function renderParkingLot() {
  const list = $("parkingList");
  if (!appData.parkingLot.length) {
    list.innerHTML = `<li class="subtitle">אין מחשבות ממתינות כרגע.</li>`;
    return;
  }
  list.innerHTML = appData.parkingLot
    .map(
      (item) => `
      <li class="parking-item" draggable="true" data-drag-park="${item.id}" title="אפשר לגרור למשימה כדי להפוך לצעד קטן שלה">
        <span>${escapeHtml(item.text)}</span>
        <div class="parking-item-actions">
          <button class="btn btn-sm btn-ghost" data-action="park-to-sub" data-id="${item.id}" title="הוספה כצעד קטן במשימה">${icon("i-plus")} לצעד קטן</button>
          <button class="btn btn-sm btn-ghost" data-action="promote-parking" data-id="${item.id}" title="העברה למשימות היום">${icon("i-plus")} להיום</button>
          <button class="icon-btn danger" data-action="delete-parking" data-id="${item.id}">${icon("i-x")}</button>
        </div>
      </li>`,
    )
    .join("");
}

/* ==================== ניווט ==================== */
function switchView(view) {
  currentView = view;
  $("dailyView").classList.toggle("hidden", view !== "daily");
  $("yearlyView").classList.toggle("hidden", view !== "yearly");
  $("weeklyView").classList.toggle("hidden", view !== "weekly");
  $("rewardsView").classList.toggle("hidden", view !== "rewards");
  $("teamsView")?.classList.toggle("hidden", view !== "teams");
  $("forumView")?.classList.toggle("hidden", view !== "forum");
  $("cardsView")?.classList.toggle("hidden", view !== "cards");
  document
    .querySelectorAll(".nav-item[data-view]")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  if (view === "yearly") renderYearlyView();
  if (view === "weekly") renderWeeklyView();
  if (view === "rewards") renderRewardsView();
  if (view === "teams") window.dispatchEvent(new Event("sp-view-teams"));
  if (view === "forum") window.dispatchEvent(new Event("sp-view-forum"));
  if (view === "cards") window.dispatchEvent(new Event("sp-view-cards"));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("btnViewDaily").addEventListener("click", () => switchView("daily"));
$("btnViewTeams")?.addEventListener("click", () => switchView("teams"));
$("btnViewForum")?.addEventListener("click", () => switchView("forum"));
$("btnViewCards")?.addEventListener("click", () => switchView("cards"));
$("btnViewYearly").addEventListener("click", () => {
  selectedYear = selectedDate.getFullYear();
  switchView("yearly");
});
$("btnViewWeekly").addEventListener("click", () => {
  selectedWeekStart = startOfWeek(selectedDate);
  switchView("weekly");
});
$("btnPrevWeek").addEventListener("click", () => {
  selectedWeekStart.setDate(selectedWeekStart.getDate() - 7);
  renderWeeklyView();
});
$("btnNextWeek").addEventListener("click", () => {
  selectedWeekStart.setDate(selectedWeekStart.getDate() + 7);
  renderWeeklyView();
});
$("btnThisWeek").addEventListener("click", () => {
  selectedWeekStart = startOfWeek(new Date());
  renderWeeklyView();
});
$("weekMap").addEventListener("click", (e) => {
  const cell = e.target.closest(".wm-day");
  if (!cell) return;
  const [y, m, d] = cell.dataset.date.split("-").map(Number);
  selectedDate = new Date(y, m - 1, d);
  activeFilter = "all";
  switchView("daily");
  renderDailyView();
});
$("btnViewRewards").addEventListener("click", () => switchView("rewards"));
$("pointsMini").addEventListener("click", () => switchView("rewards"));
$("nextRewardCard").addEventListener("click", () => switchView("rewards"));

$("btnPrevDay").addEventListener("click", () => {
  selectedDate.setDate(selectedDate.getDate() - 1);
  renderDailyView();
});
$("btnNextDay").addEventListener("click", () => {
  selectedDate.setDate(selectedDate.getDate() + 1);
  renderDailyView();
});
$("btnGoToday").addEventListener("click", () => {
  selectedDate = new Date();
  renderDailyView();
});
$("btnPrevYear").addEventListener("click", () => {
  selectedYear -= 1;
  renderYearlyView();
});
$("btnNextYear").addEventListener("click", () => {
  selectedYear += 1;
  renderYearlyView();
});

$("monthsGrid").addEventListener("click", (e) => {
  const cell = e.target.closest(".day-cell");
  if (!cell) return;
  const [y, m, d] = cell.dataset.date.split("-").map(Number);
  selectedDate = new Date(y, m - 1, d);
  activeFilter = "all";
  switchView("daily");
  renderDailyView();
});

["btnToggleTheme", "btnToggleThemeTop"].forEach((id) =>
  $(id).addEventListener("click", () => {
    setPrefs({ theme: resolveDark() ? "light" : "dark" });
    persist();
    renderAll();
  }),
);
window.addEventListener("sp-prefs-changed", () => {
  appData.darkMode = applyTheme();
  carryOverUnfinished();
  if (!timerRunning) flowBreakLimit = (getPrefs().breakMinutes || 50) * 60;
});

$("btnToggleParking").addEventListener("click", () => {
  if (inboxDrawerOpen()) closeInbox();
  $("parkingDrawer").classList.toggle("hidden");
});
$("btnCloseParking").addEventListener("click", () =>
  $("parkingDrawer").classList.add("hidden"),
);
$("btnExitTunnel").addEventListener("click", () => {
  tunnelTaskId = null;
  renderTunnelView();
});

$("btnRewardOk").addEventListener("click", () => closeRewardModal(true));
$("btnRewardLater").addEventListener("click", () => closeRewardModal(false));

/* ==================== הגדרות והתראות: ראו settings.js ==================== */

/* ==================== משימות ==================== */
$("catPicker").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-cat]");
  if (!chip) return;
  appData.lastCat = chip.dataset.cat;
  persist();
  renderCatControls(getDayRecord(formatDateKey(selectedDate)).tasks);
  $("newTaskInput").focus();
});

$("catFilter").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-filter]");
  if (!chip) return;
  activeFilter = chip.dataset.filter;
  renderDailyView();
});

$("addTaskForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("newTaskInput");
  const title = input.value.trim();
  if (!title) return;
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  // גוון הכרטיס החדש שונה מהכרטיס שלפניו
  const prev = dayRecord.tasks[dayRecord.tasks.length - 1];
  const prevTone = prev
    ? Number.isInteger(prev.tone)
      ? prev.tone
      : (dayRecord.tasks.length - 1) % TONE_COUNT
    : -1;
  dayRecord.tasks.push({
    id: uid(),
    title,
    tone: (prevTone + 1) % TONE_COUNT,
    category: appData.lastCat,
    done: false,
    isTopPriority: dayRecord.tasks.length === 0,
    subtasks: [],
    updatedAt: Date.now(),
  });
  dayRecord.updatedAt = Date.now();
  if (activeFilter !== "all" && activeFilter !== appData.lastCat)
    activeFilter = "all";
  input.value = "";
  persist();
  renderAll();
});

document.addEventListener("submit", (e) => {
  if (!e.target.classList.contains("add-subtask-form")) return;
  e.preventDefault();
  const taskId = e.target.dataset.taskId;
  const input = e.target.querySelector("input");
  const title = input.value.trim();
  if (!title) return;
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const task = dayRecord.tasks.find((t) => t.id === taskId);
  if (task) {
    const sub = { id: uid(), title, done: false };
    task.subtasks.push(sub);
    task.done = false;
    task.updatedAt = Date.now();
    dayRecord.updatedAt = Date.now();
    syncTaskAwards(task, dayRecord);
    input.value = "";
    persist();
    quietRender = true; // בלי הבהוב של שאר הצעדים
    freshSubId = sub.id;
    renderAll(); // הפוקוס חוזר לשדה אוטומטית
  }
});

/* ==================== העברת צעדים קטנים בין משימות (גרירה או כפתור) ==================== */
function moveSubtask(fromTaskId, subId, toTaskId, beforeSubId = null, originEl = null) {
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const from = dayRecord.tasks.find((t) => t.id === fromTaskId);
  const to = dayRecord.tasks.find((t) => t.id === toTaskId);
  if (!from || !to) return;
  const idx = (from.subtasks || []).findIndex((x) => x.id === subId);
  if (idx < 0) return;
  const [sub] = from.subtasks.splice(idx, 1);
  to.subtasks = to.subtasks || [];
  let at = beforeSubId ? to.subtasks.findIndex((x) => x.id === beforeSubId) : -1;
  if (at < 0) at = to.subtasks.length;
  to.subtasks.splice(at, 0, sub);
  const now = Date.now();
  [from, to].forEach((t) => {
    // משימה עם צעדים נחשבת שהושלמה רק כשכל הצעדים שלה הושלמו
    if (t.subtasks.length) t.done = t.subtasks.every((x) => x.done);
    t.updatedAt = now;
  });
  dayRecord.updatedAt = now;
  const rect = (originEl || document.body).getBoundingClientRect();
  const fakeOrigin = { getBoundingClientRect: () => rect };
  if (from !== to) {
    syncTaskAwards(from, dayRecord, fakeOrigin);
    syncTaskAwards(to, dayRecord, fakeOrigin);
  }
  persist();
  renderAll();
}

// מחשבה מ"חניית מחשבות" שהופכת לצעד קטן במשימה (גרירה או כפתור)
function parkingToSubtask(parkId, taskId, originEl = null) {
  const item = appData.parkingLot.find((p) => p.id === parkId);
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const task = dayRecord.tasks.find((t) => t.id === taskId);
  if (!item || !task) return;
  const now = Date.now();
  task.subtasks = task.subtasks || [];
  task.subtasks.push({ id: uid(), title: String(item.text).slice(0, 120), done: false });
  task.done = false;
  task.updatedAt = now;
  dayRecord.updatedAt = now;
  appData.parkingLot = appData.parkingLot.filter((p) => p.id !== parkId);
  const rect = (originEl || document.body).getBoundingClientRect();
  syncTaskAwards(task, dayRecord, { getBoundingClientRect: () => rect });
  persist();
  renderAll();
  showToast("המחשבה נוספה כצעד קטן במשימה", "i-check");
}

function openParkMenu(parkId, anchor) {
  document.getElementById("moveSubMenu")?.remove();
  const tasks = getDayRecord(formatDateKey(selectedDate)).tasks;
  const menu = document.createElement("div");
  menu.id = "moveSubMenu";
  menu.className = "move-sub-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = tasks.length
    ? `<div class="move-sub-title">להוסיף כצעד קטן במשימה:</div>${tasks
        .map((t) => `<button type="button" role="menuitem" data-to="${t.id}">${escapeHtml(t.title)}</button>`)
        .join("")}`
    : '<div class="move-sub-title">אין משימות ביום הזה. אפשר ללחוץ "להיום".</div>';
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 6) + window.scrollY}px`;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.left)) + window.scrollX}px`;
  const close = (ev) => {
    if (menu.contains(ev.target) && ev.target.dataset.to) parkingToSubtask(parkId, ev.target.dataset.to, anchor);
    if (!menu.contains(ev.target) || ev.target.dataset.to) {
      menu.remove();
      document.removeEventListener("click", close, true);
    }
  };
  setTimeout(() => document.addEventListener("click", close, true), 0);
}

let dragSub = null;
let dragPark = null;
document.addEventListener("dragstart", (e) => {
  const park = e.target.closest?.(".parking-item[data-drag-park]");
  if (park) {
    dragPark = park.dataset.dragPark;
    park.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragPark);
    return;
  }
  const li = e.target.closest?.(".subtask-item[data-drag-sub]");
  if (!li) return;
  dragSub = { taskId: li.dataset.dragTask, subId: li.dataset.dragSub };
  li.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragSub.subId);
});
document.addEventListener("dragend", () => {
  dragSub = null;
  dragPark = null;
  document
    .querySelectorAll(".dragging, .drop-target, .drop-before")
    .forEach((el) => el.classList.remove("dragging", "drop-target", "drop-before"));
});
document.addEventListener("dragover", (e) => {
  if (!dragSub && !dragPark) return;
  const card = e.target.closest?.(".task-card");
  if (!card) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  document.querySelectorAll(".drop-target, .drop-before").forEach((el) => el.classList.remove("drop-target", "drop-before"));
  card.classList.add("drop-target");
  const overSub = e.target.closest(".subtask-item");
  if (dragSub && overSub && overSub.dataset.dragSub !== dragSub.subId) overSub.classList.add("drop-before");
});
document.addEventListener("drop", (e) => {
  if (dragPark) {
    const card = e.target.closest?.(".task-card");
    if (!card) return;
    e.preventDefault();
    const id = dragPark;
    dragPark = null;
    parkingToSubtask(id, card.dataset.card, card);
    return;
  }
  if (!dragSub) return;
  const card = e.target.closest?.(".task-card");
  if (!card) return;
  e.preventDefault();
  const overSub = e.target.closest(".subtask-item");
  const before = overSub && overSub.dataset.dragSub !== dragSub.subId ? overSub.dataset.dragSub : null;
  const { taskId, subId } = dragSub;
  dragSub = null;
  moveSubtask(taskId, subId, card.dataset.card, before, card);
});

// כפתור "העברה": תפריט קטן עם כל משימות היום (למסכי מגע, שבהם אי אפשר לגרור)
function openMoveMenu(taskId, subId, anchor) {
  document.getElementById("moveSubMenu")?.remove();
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const others = dayRecord.tasks.filter((t) => t.id !== taskId);
  const menu = document.createElement("div");
  menu.id = "moveSubMenu";
  menu.className = "move-sub-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = others.length
    ? `<div class="move-sub-title">להעביר למשימה:</div>${others
        .map((t) => `<button type="button" role="menuitem" data-to="${t.id}">${escapeHtml(t.title)}</button>`)
        .join("")}`
    : '<div class="move-sub-title">אין משימה אחרת ביום הזה</div>';
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 6) + window.scrollY}px`;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.left)) + window.scrollX}px`;
  const close = (ev) => {
    if (menu.contains(ev.target) && ev.target.dataset.to) {
      moveSubtask(taskId, subId, ev.target.dataset.to, null, anchor);
    }
    if (!menu.contains(ev.target) || ev.target.dataset.to) {
      menu.remove();
      document.removeEventListener("click", close, true);
    }
  };
  setTimeout(() => document.addEventListener("click", close, true), 0);
}

document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action]");
  if (!target || target.tagName === "INPUT") return;
  if (target.dataset.action === "park-to-sub") {
    openParkMenu(target.dataset.id, target);
    return;
  }
  if (target.dataset.action === "move-sub") {
    openMoveMenu(target.dataset.taskId, target.dataset.subId, target);
    return;
  }
  const action = target.dataset.action;
  const dayRecord = getDayRecord(formatDateKey(selectedDate));

  if (action === "star") {
    const id = target.dataset.id;
    dayRecord.tasks.forEach((t) => {
      t.isTopPriority = t.id === id ? !t.isTopPriority : false;
      t.updatedAt = Date.now();
    });
    dayRecord.updatedAt = Date.now();
  } else if (action === "edit-task") {
    openEditTaskModal(target.dataset.id);
    return;
  } else if (action === "edit-sub") {
    startInlineSubEdit(
      target.dataset.taskId,
      target.dataset.subId,
      target.closest(".subtask-item"),
    );
    return;
  } else if (action === "tunnel") {
    tunnelTaskId = target.dataset.id;
    renderTunnelView();
    return;
  } else if (action === "delete-task") {
    const card = target.closest(".task-card");
    const id = target.dataset.id;
    const finish = () => {
      dayRecord.tasks = dayRecord.tasks.filter((t) => t.id !== id);
      dayRecord.updatedAt = Date.now();
      persist();
      renderAll();
    };
    if (card) {
      card.style.transition = "opacity .25s, transform .25s";
      card.style.opacity = "0";
      card.style.transform = "translateX(-20px)";
      setTimeout(finish, 240);
    } else finish();
    return;
  } else if (action === "delete-sub") {
    const task = dayRecord.tasks.find((t) => t.id === target.dataset.taskId);
    if (task) {
      task.subtasks = task.subtasks.filter(
        (s) => s.id !== target.dataset.subId,
      );
      task.updatedAt = Date.now();
      dayRecord.updatedAt = Date.now();
    }
  } else if (action === "delete-parking") {
    appData.parkingLot = appData.parkingLot.filter(
      (p) => p.id !== target.dataset.id,
    );
  } else if (action === "promote-parking") {
    const item = appData.parkingLot.find((p) => p.id === target.dataset.id);
    if (item) {
      dayRecord.tasks.push({
        id: uid(),
        title: item.text,
        category: appData.lastCat,
        done: false,
        isTopPriority: false,
        subtasks: [],
        updatedAt: Date.now(),
      });
      dayRecord.updatedAt = Date.now();
      appData.parkingLot = appData.parkingLot.filter(
        (p) => p.id !== target.dataset.id,
      );
      showToast("המחשבה עברה למשימות היום", "i-check");
    }
  } else if (action === "claim-reward" || action === "unclaim-reward") {
    const r = appData.rewards.find((x) => x.id === target.dataset.id);
    if (r) r.claimed = action === "claim-reward";
    if (action === "claim-reward") {
      launchConfetti(70);
      showToast("תיהני! הפינוק הזה מגיע לך.", "i-gift");
    }
  } else if (action === "delete-reward") {
    appData.rewards = appData.rewards.filter((x) => x.id !== target.dataset.id);
  } else return;

  persist();
  renderAll();
});

document.addEventListener("change", (e) => {
  const action = e.target.dataset.action;
  if (!action) return;
  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  const origin = e.target;
  const rect = origin.getBoundingClientRect();
  const fakeOrigin = { getBoundingClientRect: () => rect };

  if (action === "toggle-task") {
    const task = dayRecord.tasks.find((t) => t.id === e.target.dataset.id);
    if (!task) return;
    task.done = e.target.checked;
    if (task.subtasks) task.subtasks.forEach((s) => (s.done = task.done));
    task.updatedAt = Date.now();
    dayRecord.updatedAt = Date.now();
    syncTaskAwards(task, dayRecord, fakeOrigin);
    persist();
    renderAll();
    if (task.done) {
      const card = document.querySelector(`[data-card="${task.id}"]`);
      if (card) card.classList.add("just-done");
    }
  } else if (action === "toggle-sub") {
    const task = dayRecord.tasks.find((t) => t.id === e.target.dataset.taskId);
    if (!task) return;
    const sub = task.subtasks.find((s) => s.id === e.target.dataset.subId);
    if (!sub) return;
    sub.done = e.target.checked;
    task.done = task.subtasks.length > 0 && task.subtasks.every((s) => s.done);
    task.updatedAt = Date.now();
    dayRecord.updatedAt = Date.now();
    syncTaskAwards(task, dayRecord, fakeOrigin);
    persist();
    renderAll();
  }
});

$("parkingForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("parkingInput");
  const text = input.value.trim();
  if (!text) return;
  appData.parkingLot.unshift({ id: uid(), text });
  input.value = "";
  persist();
  renderAll();
});

$("addRewardForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("rewardTitleInput").value.trim();
  const cost = Math.max(
    10,
    Math.round(Number($("rewardCostInput").value) || 0),
  );
  if (!title || !$("rewardCostInput").value) {
    showToast("כתבי שם לפינוק ורף נקודות", "i-gift");
    return;
  }
  appData.rewards.push({
    id: uid(),
    title,
    cost,
    notified: appData.points >= cost,
    claimed: false,
  });
  $("rewardTitleInput").value = "";
  $("rewardCostInput").value = "";
  persist();
  renderAll();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeEditTaskModal();
  $("settingsModal").classList.add("hidden");
  $("parkingDrawer").classList.add("hidden");
  if (inboxDrawerOpen()) closeInbox();
  if (!$("rewardModal").classList.contains("hidden")) closeRewardModal(false);
});

/* ==================== אתחול ==================== */
initAuthGuardUI();
loadData();

(function welcomeBack() {
  const todayKey = formatDateKey(new Date());
  if (appData.lastActive && appData.lastActive !== todayKey) {
    const gap = daysBetween(appData.lastActive, todayKey);
    if (gap >= 3) {
      setTimeout(() => {
        showToast("טוב שחזרת. מתחילים מצעד קטן אחד, בלי לחץ.", "i-heart");
        addPoints(POINTS.comeback, "בונוס חזרה", {
          icon: "i-heart",
          tone: "pink",
        });
        persist();
        renderAll();
      }, 900);
    }
  }
  appData.lastActive = todayKey;
  persist();
})();

carryOverUnfinished(false);

renderAll();

// גישה לקריאה בלבד עבור מודול הקבוצות (teams.js)
window.__sp = {
  getData: () => appData,
  calcStreak,
  calculateTaskProgress,
  formatDateKey,
  showToast,
  persist,
  renderAll,
  switchView,
  addPoints: (n, reason, ic = "i-sparkles") => {
    addPoints(n, reason, { icon: ic, tone: "violet" });
    persist();
    renderAll();
  },
  timer: {
    running: () => timerRunning,
    since: () => runningSince,
    // מפעיל ספירה לאחור של מספר שניות (חדר לימוד משותף)
    startCountdown: (sec) => {
      sec = Math.max(60, Math.round(sec));
      timerMode = "countdown";
      $("timerModeSelect").value = "countdown";
      $("countdownPresets").classList.remove("hidden");
      countdownMinutes = Math.round(sec / 60);
      document.querySelectorAll(".preset-btn").forEach((b) =>
        b.classList.toggle("active", Number(b.dataset.mins) === countdownMinutes),
      );
      remainingSeconds = sec;
      $("breakBanner").classList.add("hidden");
      setTimerRunning(true);
    },
    stop: () => setTimerRunning(false),
  },
  planner: {
    addTask: (key, title, category = "study", subtasks = []) => {
      const rec = getDayRecord(key);
      const prev = rec.tasks[rec.tasks.length - 1];
      const prevTone = prev ? (Number.isInteger(prev.tone) ? prev.tone : rec.tasks.length - 1) : -1;
      rec.tasks.push({
        id: uid(),
        title: String(title).slice(0, 120),
        tone: (prevTone + 1) % TONE_COUNT,
        category,
        done: false,
        isTopPriority: rec.tasks.length === 0,
        subtasks: subtasks.map((t) => ({ id: uid(), title: String(t).slice(0, 120), done: false })),
        updatedAt: Date.now(),
      });
      rec.updatedAt = Date.now();
    },
    addEvent: (ev) => {
      if (!Array.isArray(appData.events)) appData.events = [];
      appData.events.push({ id: uid(), repeat: "none", remind: 1, notes: "", ...ev });
    },
    // הוספת צעדים קטנים למשימה קיימת (עוזר AI)
    addSubtasks: (key, taskId, titles) => {
      const rec = getDayRecord(key);
      const task = rec.tasks.find((t) => t.id === taskId);
      if (!task) return 0;
      task.subtasks = task.subtasks || [];
      const have = new Set(task.subtasks.map((s) => s.title.trim()));
      let n = 0;
      titles.forEach((t) => {
        const title = String(t).trim().slice(0, 120);
        if (!title || have.has(title)) return;
        task.subtasks.push({ id: uid(), title, done: false });
        n++;
      });
      if (n) {
        task.done = false;
        task.updatedAt = Date.now();
        rec.updatedAt = Date.now();
        syncTaskAwards(task, rec);
      }
      return n;
    },
    // סידור מחדש של משימות היום והגדרת המשימה המרכזית (עוזר AI)
    applyOrder: (key, ids, focusId) => {
      const rec = getDayRecord(key);
      const pos = new Map(ids.map((id, i) => [id, i]));
      rec.tasks.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 999) - (pos.has(b.id) ? pos.get(b.id) : 999));
      if (focusId) rec.tasks.forEach((t) => (t.isTopPriority = t.id === focusId));
      rec.tasks.forEach((t) => (t.updatedAt = Date.now()));
      rec.updatedAt = Date.now();
    },
    dayTasks: (key) =>
      (appData.days[key]?.tasks || []).map((t) => ({
        id: t.id,
        title: t.title,
        category: t.category || "study",
        done: calculateTaskProgress(t) === 100,
        steps: (t.subtasks || []).length,
        stepsDone: (t.subtasks || []).filter((s) => s.done).length,
        subtasks: (t.subtasks || []).map((s) => s.title),
      })),
    selectedKey: () => formatDateKey(selectedDate),
    commit: () => {
      persist();
      renderAll();
    },
  },
  collectWeek,
  startOfWeek,
  exportBackup: () => JSON.stringify({ app: "study-planner", v: 1, at: Date.now(), data: appData }, null, 2),
  importBackup: (json) => {
    const parsed = JSON.parse(json);
    const d = parsed?.data || parsed;
    if (!d || typeof d !== "object" || typeof d.days !== "object") throw new Error("bad file");
    // מיזוג: לא מוחקים נתונים קיימים, רק מוסיפים
    Object.entries(d.days || {}).forEach(([k, rec]) => {
      const cur = getDayRecord(k);
      const ids = new Set(cur.tasks.map((t) => t.id));
      (rec.tasks || []).forEach((t) => t?.id && !ids.has(t.id) && cur.tasks.push(t));
    });
    appData.points = Math.max(appData.points, Number(d.points) || 0);
    (d.events || []).forEach((ev) => {
      if (ev?.id && !appData.events.some((e) => e.id === ev.id)) appData.events.push(ev);
    });
    persist();
    renderAll();
  },
  // שליטה מרחוק מוגבלת (screenshare.js): הוספה, שינוי שם ומחיקה של משימות שלא הושלמו.
  // אין כאן השלמת משימות, נקודות, הגדרות או חשבון.
  remote: {
    list: (key) =>
      (appData.days[key]?.tasks || []).map((t) => ({
        id: t.id,
        title: t.title,
        done: calculateTaskProgress(t) === 100,
      })),
    add: (key, title, by) => {
      const rec = getDayRecord(key);
      rec.tasks.push({
        id: uid(),
        title,
        tone: rec.tasks.length % TONE_COUNT,
        category: appData.lastCat,
        done: false,
        isTopPriority: rec.tasks.length === 0,
        subtasks: [],
        addedBy: by || "",
        updatedAt: Date.now(),
      });
      rec.updatedAt = Date.now();
      persist();
      renderAll();
    },
    rename: (key, id, title) => {
      const t = (appData.days[key]?.tasks || []).find((x) => x.id === id);
      if (!t) return false;
      t.title = title;
      t.updatedAt = Date.now();
      appData.days[key].updatedAt = Date.now();
      persist();
      renderAll();
      return true;
    },
    remove: (key, id) => {
      const rec = appData.days[key];
      const t = rec?.tasks.find((x) => x.id === id);
      if (!t) return false;
      if (
        calculateTaskProgress(t) === 100 ||
        t.done ||
        t.awarded ||
        (t.subtasks || []).some((s) => s.done || s.awarded)
      )
        return false;
      rec.tasks = rec.tasks.filter((x) => x.id !== id);
      rec.updatedAt = Date.now();
      persist();
      renderAll();
      return true;
    },
  },
};

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch((err) => console.error("SW registration failed:", err));
  });
}

