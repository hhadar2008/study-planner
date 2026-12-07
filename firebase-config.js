// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyDSOVOGCAOJuzzwYK3eM3EesWe8qcT0l_M",
  authDomain: "study-planner-56901.firebaseapp.com",
  projectId: "study-planner-56901",
  storageBucket: "study-planner-56901.firebasestorage.app",
  messagingSenderId: "1083441061476",
  appId: "1:1083441061476:web:32d93c748d421576214971",
  measurementId: "G-ESEC5S297M",
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
