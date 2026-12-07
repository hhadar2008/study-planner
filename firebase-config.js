import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDSOVOGCAOJuzzwYK3eM3EesWe8qcT0l_M",
  authDomain: "study-planner-56901.firebaseapp.com",
  projectId: "study-planner-56901",
  storageBucket: "study-planner-56901.firebasestorage.app",
  messagingSenderId: "1083441061476",
  appId: "1:1083441061476:web:32d93c748d421576214971",
  measurementId: "G-ESEC5S297M",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
