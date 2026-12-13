import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  browserPopupRedirectResolver,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// כשהאתר רץ על Firebase Hosting, משתמשים באותו דומיין לאימות.
// כך ההתחברות בהפניה (redirect) לא נשברת בדפדפנים שחוסמים אחסון בין אתרים.
const host = location.hostname;
const onFirebaseHosting = /\.(web\.app|firebaseapp\.com)$/.test(host);

export const firebaseConfig = {
  apiKey: "AIzaSyDSOVOGCAOJuzzwYK3eM3EesWe8qcT0l_M",
  authDomain: onFirebaseHosting
    ? host
    : "study-planner-56901.firebaseapp.com",
  projectId: "study-planner-56901",
  storageBucket: "study-planner-56901.firebasestorage.app",
  messagingSenderId: "1083441061476",
  appId: "1:1083441061476:web:32d93c748d421576214971",
  measurementId: "G-ESEC5S297M",
};

// מפתח להתראות Push (כשהאפליקציה סגורה). איפה מוצאים אותו:
// Firebase Console ← הגדרות הפרויקט ← Cloud Messaging ← Web Push certificates ← Generate key pair
// מעתיקים את ה-Key pair לכאן. כל עוד זה ריק, האפליקציה עובדת רגיל, רק בלי Push.
export const VAPID_KEY = "";

export const app = initializeApp(firebaseConfig);
export const auth = initializeAuth(app, {
  persistence: [
    indexedDBLocalPersistence,
    browserLocalPersistence,
    browserSessionPersistence,
  ],
  popupRedirectResolver: browserPopupRedirectResolver,
});
export const db = getFirestore(app);
