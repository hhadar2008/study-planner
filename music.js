/* ==================== מוזיקה רגועה לכרטיס "משפט היום" ====================
   מוזיקה שנוצרת בדפדפן (Web Audio), בלי קבצי שמע ובלי זכויות יוצרים:
   אקורדים רכים שמתחלפים לאט, ומעליהם צלילי "תיבת נגינה" אקראיים בסולם פנטטוני.
   דפדפנים לא מאפשרים נגינה אוטומטית, לכן היא מתחילה בלחיצה על הכפתור.
   אם המוזיקה הייתה פועלת בפעם הקודמת, היא תתחיל שוב בלחיצה הראשונה בכל מקום בדף. */

const $ = (id) => document.getElementById(id);
const LS_ON = "quote_music_on";
const LS_VOL = "quote_music_vol";
const CHORDS = [
  [130.81, 196.0, 261.63, 329.63, 493.88], // Cmaj7
  [110.0, 164.81, 220.0, 261.63, 392.0], // Am7
  [87.31, 130.81, 174.61, 220.0, 329.63], // Fmaj7
  [98.0, 146.83, 196.0, 246.94, 293.66], // G6
];
const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
const CHORD_LEN = 8;

let ctx = null;
let master = null;
let echoIn = null;
let timer = null;
let playing = false;
let chordIdx = 0;
let nextChordAt = 0;
let nextNoteAt = 0;
let noteIdx = 2;

const vol = () => {
  const v = Number($("quoteMusicVol")?.value);
  return Number.isFinite(v) ? v / 100 : 0.4;
};
const level = () => vol() * 0.22;

function playChord(t, notes) {
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1300;
  lp.connect(master);
  notes.forEach((f, i) => {
    const o = ctx.createOscillator();
    o.type = i % 2 ? "triangle" : "sine";
    o.frequency.value = f;
    o.detune.value = (Math.random() - 0.5) * 8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 2.4);
    g.gain.setValueAtTime(0.16, t + CHORD_LEN - 1);
    g.gain.linearRampToValueAtTime(0.0001, t + CHORD_LEN + 2.6);
    o.connect(g).connect(lp);
    o.start(t);
    o.stop(t + CHORD_LEN + 2.8);
  });
}

function playNote(t, freq) {
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.2, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
  o.connect(g);
  g.connect(master);
  g.connect(echoIn);
  o.start(t);
  o.stop(t + 2.5);
}

function tick() {
  if (!ctx || !playing) return;
  const horizon = ctx.currentTime + 1.5;
  while (nextChordAt < horizon) {
    playChord(nextChordAt, CHORDS[chordIdx % CHORDS.length]);
    chordIdx++;
    nextChordAt += CHORD_LEN;
  }
  while (nextNoteAt < horizon) {
    // הליכה אקראית קטנה בסולם, כדי שהמנגינה תהיה רכה ולא קופצנית
    noteIdx = Math.max(0, Math.min(PENTA.length - 1, noteIdx + Math.round((Math.random() - 0.5) * 4)));
    playNote(nextNoteAt, PENTA[noteIdx]);
    nextNoteAt += 1.3 + Math.random() * 2.4;
  }
}

function paint() {
  const b = $("btnQuoteMusic");
  if (!b) return;
  b.setAttribute("aria-pressed", String(playing));
  b.classList.toggle("is-on", playing);
  b.querySelector("use")?.setAttribute("href", playing ? "#i-pause" : "#i-play");
  const label = b.querySelector("span");
  if (label) label.textContent = playing ? "עצירת מוזיקה" : "מוזיקה רגועה";
}

function start() {
  if (playing) return;
  disarm();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    ctx = new AC();
    ctx.resume?.();
    master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.linearRampToValueAtTime(Math.max(0.0001, level()), ctx.currentTime + 2.5);
    master.connect(ctx.destination);
    // הד רך
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.46;
    const fb = ctx.createGain();
    fb.gain.value = 0.36;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 2200;
    echoIn = ctx.createGain();
    echoIn.gain.value = 0.55;
    echoIn.connect(delay);
    delay.connect(tone);
    tone.connect(fb);
    fb.connect(delay);
    tone.connect(master);
    chordIdx = 0;
    nextChordAt = nextNoteAt = ctx.currentTime + 0.15;
    nextNoteAt += 1.2;
    playing = true;
    tick();
    timer = setInterval(tick, 400);
    try { localStorage.setItem(LS_ON, "1"); } catch (_) {}
  } catch (_) {
    playing = false;
  }
  paint();
}

function stop(remember = true) {
  if (!ctx) return;
  playing = false;
  clearInterval(timer);
  const c = ctx;
  try {
    master.gain.cancelScheduledValues(c.currentTime);
    master.gain.setValueAtTime(master.gain.value, c.currentTime);
    master.gain.linearRampToValueAtTime(0.0001, c.currentTime + 0.8);
  } catch (_) {}
  setTimeout(() => c.close?.().catch?.(() => {}), 1000);
  ctx = null;
  if (remember) {
    try { localStorage.setItem(LS_ON, "0"); } catch (_) {}
  }
  paint();
}

// אם המוזיקה פעלה בפעם הקודמת: מתחילים בלחיצה הראשונה בדף (הדפדפן לא מאפשר אחרת)
function arm(e) {
  if (e.target.closest?.("#btnQuoteMusic, #quoteMusicVol")) return;
  start();
}
function disarm() {
  document.removeEventListener("pointerdown", arm, true);
  document.removeEventListener("keydown", arm, true);
}

function init() {
  const btn = $("btnQuoteMusic");
  const slider = $("quoteMusicVol");
  if (!btn || !slider) return;
  try {
    const v = localStorage.getItem(LS_VOL);
    if (v !== null) slider.value = v;
  } catch (_) {}
  btn.addEventListener("click", () => (playing ? stop() : start()));
  slider.addEventListener("input", () => {
    try { localStorage.setItem(LS_VOL, slider.value); } catch (_) {}
    if (playing && master) master.gain.setTargetAtTime(Math.max(0.0001, level()), ctx.currentTime, 0.15);
  });
  paint();
  let wasOn = false;
  try { wasOn = localStorage.getItem(LS_ON) === "1"; } catch (_) {}
  if (wasOn) {
    document.addEventListener("pointerdown", arm, true);
    document.addEventListener("keydown", arm, true);
  }
}
init();
