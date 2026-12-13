import { app, auth, db, VAPID_KEY } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, setDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { getPrefs, setPrefs } from "./prefs.js";
import { requestNotifPermission } from "./notify.js";

/* ==================== התראות Push (גם כשהאפליקציה סגורה) ====================
   המכשיר נרשם ב-Firebase Cloud Messaging ושומר "כתובת" (token) ב-
   users/{uid}/tokens/{token}. השרת (functions/index.js) שולח לשם התראות על:
   הודעות מהניהול, צ'אט בקבוצה, חדר לימוד שנפתח, ותזכורות לאירועים בבוקר.
   ההעדפות של המשתמשת נשמרות ב-users/{uid}.pushPrefs, והשרת מכבד אותן. */

const MSG_URL = "https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging.js";
let messaging = null;

export const pushConfigured = () => Boolean(VAPID_KEY);

async function getMsg() {
  if (messaging) return messaging;
  const m = await import(MSG_URL);
  if (!(await m.isSupported().catch(() => false))) throw new Error("unsupported");
  messaging = { mod: m, inst: m.getMessaging(app) };
  return messaging;
}

export async function pushSupported() {
  if (!pushConfigured() || !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  try {
    await getMsg();
    return true;
  } catch (_) {
    return false;
  }
}

async function registerToken() {
  const user = auth.currentUser;
  if (!user) throw new Error("login");
  const { mod, inst } = await getMsg();
  const reg = await navigator.serviceWorker.ready;
  const token = await mod.getToken(inst, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new Error("no token");
  const old = getPrefs().pushToken;
  if (old && old !== token) deleteDoc(doc(db, "users", user.uid, "tokens", old)).catch(() => {});
  await setDoc(doc(db, "users", user.uid, "tokens", token), {
    token,
    ua: navigator.userAgent.slice(0, 120),
    updatedAt: serverTimestamp(),
  });
  setPrefs({ push: true, pushToken: token });
  await syncPushPrefs();
  return token;
}

export async function enablePush() {
  if (!pushConfigured()) throw new Error("not-configured");
  if ((await requestNotifPermission()) !== "granted") throw new Error("denied");
  return registerToken();
}

export async function disablePush() {
  const user = auth.currentUser;
  const token = getPrefs().pushToken;
  setPrefs({ push: false, pushToken: "" });
  try {
    if (user && token) await deleteDoc(doc(db, "users", user.uid, "tokens", token));
    const { mod, inst } = await getMsg();
    await mod.deleteToken(inst);
  } catch (_) {}
  // גם כשה-Push כבוי, השרת עדיין צריך לדעת אם מצב "לא להפריע" פעיל.
  await syncPushPrefs();
}

export async function syncPushPrefs() {
  const user = auth.currentUser;
  if (!user) return;
  const p = getPrefs();
  await setDoc(
    doc(db, "users", user.uid),
    {
      pushPrefs: {
        on: Boolean(p.push),
        chat: p.notifChat,
        inbox: p.notifInbox,
        events: p.notifEvents,
        room: p.notifRoom,
        dnd: p.dndTimer,
      },
    },
    { merge: true },
  ).catch(() => {});
}

let prefTimer = null;
window.addEventListener("sp-prefs-changed", () => {
  // מסנכרנים גם כשה-Push כבוי: השרת משתמש בהעדפת dnd כדי להחליט
  // אם להשתיק הודעות צ'אט בזמן שהטיימר רץ.
  clearTimeout(prefTimer);
  prefTimer = setTimeout(() => syncPushPrefs(), 700);
});

// בכל כניסה: מסנכרנים את ההעדפות לשרת. אם Push פעיל, מרעננים גם את ה-token.
onAuthStateChanged(auth, (u) => {
  if (!u) return;
  syncPushPrefs();
  if (!getPrefs().push || !pushConfigured()) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  setTimeout(() => registerToken().catch((e) => console.warn("Push refresh failed:", e)), 4000);
});

window.__push = { enablePush, disablePush, pushSupported, pushConfigured };
