import { auth, db } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  addDoc,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* ==================== עזרה בהתחברות (נטפרי ומסננים) ====================
   למה זה נתקע אצל משתמשות נטפרי:
   התחברות עם Google עוברת דרך כתובת נוספת של Firebase (authDomain, למשל
   study-planner-56901.firebaseapp.com). כשהסינון פתח רק את כתובת האתר,
   החלון של Google נחסם. הקוד הישן עבר אז אוטומטית ל"הפניה" (redirect),
   שנכשלת מאותה סיבה: הדף נטען, מתרענן, וחוזר למסך ההתחברות, שוב ושוב.

   מה יש כאן:
   1. זיהוי כשל חוזר: אחרי כשל אחד לא מפנים שוב אוטומטית (שובר את הלולאה).
   2. חלון עזרה עם רשימת הכתובות המדויקות לבקש מהסינון, ונוסח בקשה מוכן להעתקה.
   3. התחברות באימייל וסיסמה: לא צריכה חלון Google ולא את כתובת ה-authDomain,
      ולכן עובדת גם כשהיא חסומה. */

const $ = (id) => document.getElementById(id);
const FAIL_KEY = "sp_auth_fail";
const FAIL_WINDOW = 15 * 60 * 1000;

/* ---------- מונה כשלים ---------- */
function readFails() {
  try {
    const f = JSON.parse(localStorage.getItem(FAIL_KEY)) || {};
    return Date.now() - (f.at || 0) < FAIL_WINDOW ? f : { count: 0, at: 0 };
  } catch (_) {
    return { count: 0, at: 0 };
  }
}
export function noteAuthFailure(reason = "") {
  const f = readFails();
  const next = { count: (f.count || 0) + 1, at: Date.now(), reason: String(reason).slice(0, 60) };
  try {
    localStorage.setItem(FAIL_KEY, JSON.stringify(next));
  } catch (_) {}
  showLoginTrouble(next.count >= 2);
  return next.count;
}
export const recentAuthFailures = () => readFails().count || 0;
export function clearAuthFailures() {
  localStorage.removeItem(FAIL_KEY);
}

/* ---------- רשימת הכתובות שהסינון צריך לפתוח ---------- */
export function requiredDomains() {
  const authDomain = auth.config?.authDomain || "study-planner-56901.firebaseapp.com";
  const site = location.hostname;
  const list = [
    [authDomain, "כתובת ההתחברות של האתר (הכי חשוב)"],
    ["accounts.google.com", "מסך הבחירה בחשבון Google"],
    ["apis.google.com", "ספריית ההתחברות של Google"],
    ["identitytoolkit.googleapis.com", "אימות החשבון"],
    ["securetoken.googleapis.com", "שמירת ההתחברות"],
    ["firestore.googleapis.com", "שמירת הנתונים בענן"],
    ["www.gstatic.com", "קבצי Firebase"],
  ];
  if (site && site !== authDomain && !/^(localhost|127\.)/.test(site)) list.unshift([site, "האתר עצמו"]);
  return list;
}

function requestText() {
  const lines = requiredDomains().map(([d]) => `https://${d}`);
  return [
    "שלום,",
    `אני משתמשת באתר מתכנן הלימודים (${location.origin}).`,
    "האתר נפתח, אבל ההתחברות עם Google נתקעת וחוזרת כל הזמן למסך ההתחברות.",
    "אשמח שתפתחו גם את הכתובות שהאתר משתמש בהן להתחברות:",
    ...lines,
    "תודה רבה!",
  ].join("\n");
}

/* ---------- תצוגה ---------- */
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function renderHelp() {
  const box = $("loginHelp");
  if (!box) return;
  box.innerHTML = `
    <h2 class="login-help-title" id="loginHelpTitle">ההתחברות עם Google נתקעת?</h2>
    <p>זה קורה בדרך כלל בגלל סינון (כמו נטפרי): האתר עצמו פתוח, אבל כתובת ההתחברות של Google עדיין חסומה.
       לכן הדף נטען, מתרענן וחוזר למסך הזה.</p>
    <div class="login-help-steps">
      <div class="login-help-step">
        <span class="step-num" aria-hidden="true">1</span>
        <div><b>הכי מהיר: התחברות באימייל וסיסמה</b>
          <p>עובדת גם כשהסינון חוסם את Google. ההרשמה לוקחת חצי דקה.</p>
          <button type="button" class="btn btn-dark btn-sm" data-help="email">התחברות באימייל</button></div>
      </div>
      <div class="login-help-step">
        <span class="step-num" aria-hidden="true">2</span>
        <div><b>לבקש מהסינון לפתוח את הכתובות האלה</b>
          <ul class="domain-list">${requiredDomains()
            .map(([d, why]) => `<li><code dir="ltr">${esc(d)}</code><span>${esc(why)}</span></li>`)
            .join("")}</ul>
          <button type="button" class="btn btn-ghost btn-sm" data-help="copy">העתקת נוסח בקשה לנטפרי</button></div>
      </div>
      <div class="login-help-step">
        <span class="step-num" aria-hidden="true">3</span>
        <div><b>בינתיים, אפשר להמשיך בלי התחברות</b>
          <p>הנתונים יישמרו רק במכשיר הזה, ואפשר להתחבר אחר כך.</p>
          <button type="button" class="btn btn-ghost btn-sm" data-help="guest">המשך בלי התחברות</button></div>
      </div>
    </div>`;
}

export function showLoginTrouble(openPanel = false) {
  $("btnLoginHelp")?.classList.remove("hidden");
  $("btnGateGuest")?.classList.remove("hidden");
  if (openPanel) toggleHelp(true);
}

function toggleHelp(open) {
  const box = $("loginHelp");
  if (!box) return;
  const show = open ?? box.classList.contains("hidden");
  if (show) renderHelp();
  box.classList.toggle("hidden", !show);
  $("btnLoginHelp")?.setAttribute("aria-expanded", String(show));
  if (show) box.querySelector("button")?.focus();
}

function showEmailForm(mode = "login") {
  const form = $("emailAuthForm");
  if (!form) return;
  form.classList.remove("hidden");
  form.dataset.mode = mode;
  $("emailNameRow").classList.toggle("hidden", mode !== "signup");
  $("emailPassRow").classList.toggle("hidden", mode === "reset");
  $("emailSubmit").textContent = mode === "signup" ? "יצירת חשבון" : mode === "reset" ? "שליחת קישור לאיפוס" : "כניסה";
  $("emailModeSignup").classList.toggle("hidden", mode === "signup");
  $("emailModeLogin").classList.toggle("hidden", mode === "login");
  $("emailModeReset").classList.toggle("hidden", mode !== "login");
  $("emailPass").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("emailMsg").textContent = "";
  $("btnGateEmail")?.setAttribute("aria-expanded", "true");
  (mode === "signup" ? $("emailName") : $("emailAddr")).focus();
}

const ERRORS = {
  "auth/invalid-email": "כתובת האימייל לא תקינה.",
  "auth/missing-password": "צריך להקליד סיסמה.",
  "auth/weak-password": "הסיסמה קצרה מדי. לפחות 6 תווים.",
  "auth/email-already-in-use":
    "האימייל הזה כבר רשום. אם נרשמת בעבר עם Google, אפשר להמשיך רק דרך Google. אחרת לחצי \"כניסה\".",
  "auth/invalid-credential": "האימייל או הסיסמה לא נכונים.",
  "auth/wrong-password": "הסיסמה לא נכונה.",
  "auth/user-not-found": "לא נמצא חשבון עם האימייל הזה. אפשר ליצור חשבון חדש.",
  "auth/too-many-requests": "יותר מדי ניסיונות. חכי כמה דקות ונסי שוב.",
  "auth/network-request-failed": "אין חיבור לשרת. ייתכן שהסינון חוסם את identitytoolkit.googleapis.com.",
  "auth/operation-not-allowed":
    "התחברות באימייל עוד לא הופעלה באתר. (למנהלת: Firebase Console ← Authentication ← Sign-in method ← Email/Password)",
};

function getDirectorySaveError(err) {
  const code = String(err?.code || "");
  if (code.includes("permission-denied")) {
    return "התחברת בהצלחה, אבל Firebase חסם את שמירת המשתמשת ברשימת הניהול. צריך לפרסם את firestore.rules המעודכן ולוודא שכללי users מאפשרים למשתמשת לשמור את המסמך של עצמה.";
  }
  if (code.includes("unavailable") || code.includes("network")) {
    return "התחברת בהצלחה, אבל לא הצלחנו לשמור את החשבון בענן בגלל בעיית חיבור. רענני את האתר או התחברי שוב כדי לנסות לשמור מחדש.";
  }
  return `התחברת בהצלחה, אבל שמירת החשבון ברשימת הניהול נכשלה (${code || err?.message || "שגיאה"}). נסי להתחבר שוב; אם התקלה חוזרת, יש לבדוק את הרשאות Firestore.`;
}

async function saveEmailUserToDirectory(user, preferredName = "") {
  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef);
  const existing = userSnap.exists() ? userSnap.data() : {};
  const fallbackName = (user.email || "").split("@")[0];
  const resolvedName = (preferredName || user.displayName || existing.name || fallbackName || "").trim().slice(0, 60);

  const userData = {
    email: user.email || existing.email || "",
    authProvider: "password",
    lastSeen: serverTimestamp(),
  };
  if (resolvedName) userData.name = resolvedName;
  if (user.photoURL || existing.photoURL) userData.photoURL = user.photoURL || existing.photoURL;
  if (!userSnap.exists()) userData.createdAt = serverTimestamp();

  // אין לבלוע שגיאה כאן: בלי המסמך הזה המשתמשת לא תופיע בלוח הניהול.
  await setDoc(userRef, userData, { merge: true });
}

async function logEmailAuthEvent(type, email, uid) {
  try {
    await addDoc(collection(db, "events"), {
      type,
      details: email || "",
      userId: uid,
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    // יומן הפעילות אינו תנאי ליצירת החשבון או לשמירתו.
    console.warn("Email auth event was not saved:", err);
  }
}

async function submitEmail(e) {
  e.preventDefault();
  const mode = $("emailAuthForm").dataset.mode || "login";
  const email = $("emailAddr").value.trim();
  const pass = $("emailPass").value;
  const name = $("emailName").value.trim().slice(0, 60);
  const msg = $("emailMsg");
  const btn = $("emailSubmit");
  let authenticatedUser = null;
  msg.className = "email-msg";
  if (!email) return (msg.textContent = "צריך להקליד אימייל.");
  if (mode === "signup" && !name) return (msg.textContent = "איך לקרוא לך? כתבי שם פרטי.");
  btn.disabled = true;
  msg.textContent = "רגע…";

  try {
    if (mode === "reset") {
      await sendPasswordResetEmail(auth, email);
      msg.className = "email-msg ok";
      msg.textContent = "נשלח אימייל עם קישור לאיפוס. אם הקישור חסום בסינון, בקשי לפתוח את הכתובת שמופיעה בו.";
      return;
    }

    if (mode === "signup") {
      try {
        localStorage.setItem("sp_pending_signup_name", name);
      } catch (_) {}
      const result = await createUserWithEmailAndPassword(auth, email, pass);
      authenticatedUser = result.user;
      try {
        localStorage.setItem("sp_pending_name_" + result.user.uid, name);
        localStorage.removeItem("sp_pending_signup_name");
      } catch (_) {}
      await updateProfile(result.user, { displayName: name }).catch((err) => {
        console.warn("Could not update the Firebase display name; Firestore profile will still be saved:", err);
      });
      await saveEmailUserToDirectory(result.user, name);
      await logEmailAuthEvent("הרשמה באימייל", result.user.email || email, result.user.uid);
    } else {
      const result = await signInWithEmailAndPassword(auth, email, pass);
      authenticatedUser = result.user;
      // גם משתמשת ותיקה נכנסת לרשימת הניהול אם מסמך Firestore שלה חסר.
      await saveEmailUserToDirectory(result.user);
      await logEmailAuthEvent("התחברות באימייל", result.user.email || email, result.user.uid);
    }

    clearAuthFailures();
    msg.className = "email-msg ok";
    msg.textContent = mode === "signup" ? "החשבון נוצר ונשמר בהצלחה." : "התחברת והחשבון עודכן בהצלחה.";
  } catch (err) {
    if (mode === "signup" && !authenticatedUser) {
      try {
        localStorage.removeItem("sp_pending_signup_name");
      } catch (_) {}
    }
    msg.className = "email-msg error";
    msg.textContent = authenticatedUser
      ? getDirectorySaveError(err)
      : (ERRORS[err?.code] || `ההתחברות לא הצליחה (${err?.code || "שגיאה"}).`);
    console.error("Email authentication / profile save failed:", err);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- חיבור לממשק ---------- */
document.addEventListener("click", async (e) => {
  const t = e.target.closest?.("button");
  if (!t) return;
  if (t.id === "btnLoginHelp") return toggleHelp();
  if (t.id === "btnGateEmail") return showEmailForm("login");
  if (t.id === "emailModeSignup") return showEmailForm("signup");
  if (t.id === "emailModeLogin") return showEmailForm("login");
  if (t.id === "emailModeReset") return showEmailForm("reset");
  const act = t.dataset.help;
  if (act === "email") {
    toggleHelp(false);
    showEmailForm("login");
  } else if (act === "guest") {
    $("btnGateGuest")?.click();
  } else if (act === "copy") {
    const text = requestText();
    try {
      await navigator.clipboard.writeText(text);
      t.textContent = "הנוסח הועתק ✓ אפשר להדביק בפנייה לנטפרי";
    } catch (_) {
      window.prompt("העתיקי את הנוסח:", text);
    }
  }
});
$("emailAuthForm")?.addEventListener("submit", submitEmail);

// בעת טעינת האתר, אם המשתמשת כבר מחוברת באימייל, משלימים את מסמך המשתמשת ב-Firestore.
// כך גם חשבונות קיימים יופיעו ברשימת הניהול בלי צורך ב-Cloud Functions.
let lastEmailDirectoryUid = "";
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    lastEmailDirectoryUid = "";
    return;
  }
  const providers = (user.providerData || []).map((p) => p.providerId);
  if (!providers.includes("password") || lastEmailDirectoryUid === user.uid) return;
  lastEmailDirectoryUid = user.uid;
  try {
    await saveEmailUserToDirectory(user);
  } catch (err) {
    lastEmailDirectoryUid = "";
    console.error("Could not save signed-in email user to Firestore:", err);
  }
});

// פתיחה מחדש של מסך ההתחברות (למשל מתוך ההגדרות, למי שנכנסה בלי התחברות)
export function openLoginGate() {
  localStorage.removeItem("sp_guest");
  $("loginGate")?.classList.remove("hidden");
  $("gateChecking")?.classList.add("hidden");
  $("gateLogin")?.classList.remove("hidden");
  $("btnGateGoogle")?.focus();
}

// אם כבר היו כשלים לאחרונה, מציגים מיד את העזרה במקום לחכות לכשל נוסף
if (recentAuthFailures() >= 1) {
  setTimeout(() => showLoginTrouble(recentAuthFailures() >= 2), 0);
}

window.__authHelp = { noteAuthFailure, recentAuthFailures, clearAuthFailures, openLoginGate, requiredDomains };