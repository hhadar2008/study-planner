/* ==================== התראות מערכת ====================
   הסיבות שההתראות לא עבדו קודם:
   1. בטלפונים (Android) ובאפליקציה מותקנת, new Notification() זורק שגיאה.
      צריך להציג דרך ה-Service Worker: registration.showNotification().
   2. השגיאה לא נתפסה, ולכן גם הקוד שאחריה (למשל שמירת הודעה בתיבה) נעצר.
   3. לא היה טיפול בלחיצה על ההתראה ב-sw.js.
   כאן יש פונקציה אחת שמטפלת בכל זה, ומכבדת את ההגדרות של המשתמשת. */

import { getPrefs } from "./prefs.js";

const KIND_PREF = {
  timer: "notifTimer",
  encourage: "notifEncourage",
  events: "notifEvents",
  inbox: "notifInbox",
  chat: "notifChat",
  room: "notifRoom",
};

// "לא להפריע": בזמן שהטיימר רץ לא מקפיצים הודעות צ'אט
export const dndActive = () =>
  Boolean(getPrefs().dndTimer && window.__sp?.timer?.running?.());

export const notifSupported = () => "Notification" in window;
export const notifPermission = () =>
  notifSupported() ? Notification.permission : "unsupported";

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  navigator.standalone === true;

export async function requestNotifPermission() {
  if (!notifSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch (_) {
    // דפדפנים ישנים: גרסת callback
    return new Promise((res) => Notification.requestPermission(res));
  }
}

/** kind: timer | encourage | events | inbox | chat | test */
export async function notify(kind, title, body, opts = {}) {
  const pref = KIND_PREF[kind];
  if (pref && !getPrefs()[pref]) return false;
  if (notifPermission() !== "granted") return false;

  const options = {
    body: String(body || ""),
    icon: "icon-192.png",
    badge: "icon-192.png",
    dir: "rtl",
    lang: "he",
    tag: opts.tag || kind,
    renotify: true,
    silent: false,
    data: { url: opts.url || "./index.html" },
  };

  try {
    const reg = await Promise.race([
      navigator.serviceWorker?.ready,
      new Promise((r) => setTimeout(() => r(null), 1500)),
    ]);
    if (reg?.showNotification) {
      await reg.showNotification(title, options);
      return true;
    }
  } catch (err) {
    console.warn("SW notification failed:", err);
  }
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch (err) {
    console.warn("Notification failed:", err);
    return false;
  }
}

/* צליל עדין (בלי קובץ), כגיבוי כשההתראות חסומות */
let audioCtx = null;
export function chime() {
  if (!getPrefs().sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.18, now + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.5);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + i * 0.18);
      o.stop(now + i * 0.18 + 0.55);
    });
  } catch (_) {}
}
