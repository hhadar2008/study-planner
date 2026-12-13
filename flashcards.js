import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  setDoc,
  onSnapshot,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* ==================== כרטיסיות חזרה (חזרה במרווחים) ====================
   שיטת לייטנר: לכל כרטיס "קופסה" 1–5. ידעתי = עולה קופסה והחזרה הבאה מתרחקת
   (1, 2, 4, 8, 16 ימים). לא ידעתי = חוזר לקופסה 1 ומופיע שוב עוד באותה חזרה.
   נשמר במכשיר, ולמחוברות גם בענן: users/{uid}/decks/{deckId} */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const sp = () => window.__sp;
const toast = (t, ic = "i-book") => sp()?.showToast?.(t, ic);
const icon = (n) => `<svg class="ic"><use href="#${n}"/></svg>`;
const LS = "sp_cards_v1";
const INTERVALS = [0, 1, 2, 4, 8, 16]; // לפי קופסה
const MAX_CARDS = 400;

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayKey = () => keyOf(new Date());
const addDaysKey = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return keyOf(d);
};
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

let user = null;
let decks = load(); // id -> deck
let unsub = null;
let editing = null; // deckId בעריכה
let session = null; // { queue:[{deckId, cardId}], i, flipped, known, total, again }

function load() {
  try {
    return JSON.parse(localStorage.getItem(LS)) || {};
  } catch (_) {
    return {};
  }
}
function saveLocal() {
  try {
    localStorage.setItem(LS, JSON.stringify(decks));
  } catch (_) {}
}
async function saveDeck(d) {
  d.updatedAt = Date.now();
  decks[d.id] = d;
  saveLocal();
  updateBadge();
  if (!user) return;
  try {
    await setDoc(doc(db, "users", user.uid, "decks", d.id), JSON.parse(JSON.stringify(d)));
  } catch (err) {
    console.warn("Deck sync failed:", err);
  }
}
const liveDecks = () =>
  Object.values(decks)
    .filter((d) => !d.deleted)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const dueCards = (d) => (d.cards || []).filter((c) => (c.due || "") <= todayKey());
const totalDue = () => liveDecks().reduce((a, d) => a + dueCards(d).length, 0);

function updateBadge() {
  const b = $("cardsBadge");
  if (!b) return;
  const n = totalDue();
  b.textContent = n > 99 ? "99+" : String(n);
  b.classList.toggle("hidden", !n);
}

/* ---------- סנכרון ענן: החפיסה החדשה יותר מנצחת ---------- */
onAuthStateChanged(auth, (u) => {
  user = u;
  unsub?.();
  unsub = null;
  if (!u) return;
  unsub = onSnapshot(
    collection(db, "users", u.uid, "decks"),
    (snap) => {
      const remote = {};
      snap.forEach((s) => (remote[s.id] = s.data()));
      let changed = false;
      Object.entries(remote).forEach(([id, r]) => {
        if ((r.updatedAt || 0) > (decks[id]?.updatedAt || 0)) {
          decks[id] = r;
          changed = true;
        }
      });
      // חפיסות שקיימות רק במכשיר: מעלות לענן
      Object.values(decks).forEach((d) => {
        if (!remote[d.id] || (d.updatedAt || 0) > (remote[d.id].updatedAt || 0)) {
          setDoc(doc(db, "users", u.uid, "decks", d.id), JSON.parse(JSON.stringify(d))).catch(() => {});
        }
      });
      if (changed) {
        saveLocal();
        render();
      }
      updateBadge();
    },
    (err) => console.warn("Decks listener failed:", err),
  );
});

/* ---------- תצוגה ---------- */
function render() {
  const root = $("cardsRoot");
  if (!root || $("cardsView")?.classList.contains("hidden")) return updateBadge();
  if (editing && decks[editing] && !decks[editing].deleted) return renderEditor(root, decks[editing]);
  editing = null;
  const list = liveDecks();
  const due = totalDue();
  root.innerHTML = `
    <header class="teams-hero">
      <span class="kicker">${icon("i-book")} חזרה חכמה</span>
      <h2>כרטיסיות חזרה</h2>
      <p class="subtitle">שאלה מצד אחד, תשובה מהצד השני. כרטיס שיודעים חוזר בעוד כמה ימים, וכרטיס שקשה חוזר מהר.</p>
    </header>
    <section class="panel team-box cards-hero">
      <div><strong class="cards-due-num">${due}</strong><span class="subtitle">כרטיסים לחזרה היום</span></div>
      <button class="btn btn-dark" id="btnReviewAll" ${due ? "" : "disabled"}>${icon("i-play")} חזרה על הכול</button>
    </section>
    <section class="decks-grid">
      ${
        list
          .map((d) => {
            const n = (d.cards || []).length;
            const dn = dueCards(d).length;
            const mastered = (d.cards || []).filter((c) => c.box >= 4).length;
            const pct = n ? Math.round((mastered / n) * 100) : 0;
            return `<article class="panel deck-card">
              <h3>${esc(d.name)}</h3>
              <p class="subtitle">${n} כרטיסים · ${dn} לחזרה היום</p>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
              <small class="subtitle">${pct}% כבר שולטת</small>
              <div class="team-form">
                <button class="btn btn-dark btn-sm" data-review="${esc(d.id)}" ${dn ? "" : "disabled"}>חזרה (${dn})</button>
                <button class="btn btn-ghost btn-sm" data-edit="${esc(d.id)}">כרטיסים</button>
              </div>
            </article>`;
          })
          .join("") || '<p class="subtitle">עוד אין חפיסות. פתחי חפיסה ראשונה, למשל "מושגים בביולוגיה".</p>'
      }
    </section>
    <section class="panel team-box">
      <form class="team-form" id="newDeckForm">
        <input class="team-input" id="newDeckName" maxlength="50" placeholder="שם לחפיסה חדשה" aria-label="שם לחפיסה חדשה" />
        <button class="btn btn-dark" type="submit">${icon("i-plus")} יצירת חפיסה</button>
      </form>
    </section>`;
  updateBadge();
}

function renderEditor(root, d) {
  const cards = d.cards || [];
  root.innerHTML = `
    <header class="teams-hero">
      <button class="btn btn-ghost btn-sm" id="btnDeckBack">${icon("i-chev-r")} כל החפיסות</button>
      <h2>${esc(d.name)}</h2>
      <p class="subtitle">${cards.length} כרטיסים (עד ${MAX_CARDS} בחפיסה)</p>
    </header>
    <section class="panel team-box">
      <h3>כרטיס חדש</h3>
      <form id="addCardForm" class="card-form">
        <textarea class="feedback-box" id="cardFront" rows="2" maxlength="300" placeholder="צד א׳: שאלה או מושג" aria-label="צד א׳"></textarea>
        <textarea class="feedback-box" id="cardBack" rows="2" maxlength="500" placeholder="צד ב׳: תשובה או הסבר" aria-label="צד ב׳"></textarea>
        <button class="btn btn-dark" type="submit">${icon("i-plus")} הוספה</button>
      </form>
      <details class="member-details">
        <summary>הוספה מהירה של הרבה כרטיסים</summary>
        <p class="subtitle">כל שורה היא כרטיס. מפרידים בין השאלה לתשובה בקו: <code>שאלה | תשובה</code></p>
        <textarea class="feedback-box" id="bulkCards" rows="5" placeholder="תא | היחידה הבסיסית של החיים&#10;מיטוכונדריה | מפיקה אנרגיה בתא"></textarea>
        <div class="team-form"><button class="btn btn-ghost" id="btnBulkAdd" type="button">הוספת כל השורות</button></div>
      </details>
    </section>
    <section class="panel team-box">
      <ul class="card-list">
        ${
          cards
            .map(
              (c) => `<li>
            <span class="box-pill" title="קופסה ${c.box}">${c.box}</span>
            <div class="card-qa"><b>${esc(c.front)}</b><span>${esc(c.back)}</span></div>
            <button class="icon-btn danger" data-del-card="${esc(c.id)}" aria-label="מחיקת כרטיס">${icon("i-x")}</button>
          </li>`,
            )
            .join("") || '<li class="subtitle">אין עדיין כרטיסים בחפיסה הזו.</li>'
        }
      </ul>
      <div class="team-form">
        <button class="btn btn-ghost btn-sm" id="btnRenameDeck">שינוי שם</button>
        <button class="btn btn-ghost btn-sm btn-danger-text" id="btnDeleteDeck">מחיקת החפיסה</button>
      </div>
    </section>`;
}

/* ---------- פעולות ---------- */
function newCard(front, back) {
  return { id: rid(), front: front.slice(0, 300), back: back.slice(0, 500), box: 1, due: todayKey(), created: Date.now() };
}
function addCards(d, pairs) {
  d.cards = d.cards || [];
  const room = MAX_CARDS - d.cards.length;
  const add = pairs.slice(0, Math.max(0, room)).map(([f, b]) => newCard(f, b));
  d.cards.push(...add);
  if (pairs.length > room) toast(`החפיסה מלאה (${MAX_CARDS}). פתחי חפיסה נוספת`, "i-lock");
  saveDeck(d);
  return add.length;
}

function startReview(deckId = null) {
  const queue = [];
  liveDecks()
    .filter((d) => !deckId || d.id === deckId)
    .forEach((d) => dueCards(d).forEach((c) => queue.push({ deckId: d.id, cardId: c.id })));
  if (!queue.length) return toast("אין כרטיסים לחזרה כרגע", "i-check");
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  session = { queue, i: 0, flipped: false, known: 0, total: queue.length, again: 0 };
  ensureReviewModal();
  $("reviewModal").classList.remove("hidden");
  renderReview();
}

function ensureReviewModal() {
  if ($("reviewModal")) return;
  const el = document.createElement("div");
  el.className = "modal-backdrop hidden";
  el.id = "reviewModal";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "חזרה על כרטיסיות");
  el.innerHTML = '<div class="modal-card review-card" id="reviewCard"></div>';
  document.body.appendChild(el);
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-rv]")?.dataset.rv;
    if (a === "flip") flip();
    if (a === "yes") answer(true);
    if (a === "no") answer(false);
    if (a === "close") endReview();
  });
}

function currentCard() {
  const q = session?.queue[session.i];
  if (!q) return null;
  const d = decks[q.deckId];
  return { d, c: d?.cards?.find((x) => x.id === q.cardId) };
}

function renderReview() {
  const box = $("reviewCard");
  if (!session || !box) return;
  const cur = currentCard();
  if (!cur?.c) {
    const pts = Math.min(30, session.known);
    box.innerHTML = `<div class="review-done">
      <div class="gift-anim" aria-hidden="true">${icon("i-trophy")}</div>
      <h2>סיימת את החזרה!</h2>
      <p class="subtitle">ידעת ${session.known} מתוך ${session.total} כרטיסים${session.again ? `, ו-${session.again} חזרו לתרגול נוסף` : ""}.</p>
      <button class="btn btn-dark" data-rv="close">סיום</button></div>`;
    if (pts && !session.awarded) {
      session.awarded = true;
      sp()?.addPoints?.(pts, "חזרה על כרטיסיות", "i-book");
    }
    return;
  }
  const { d, c } = cur;
  box.innerHTML = `
    <div class="review-top">
      <span class="subtitle">${esc(d.name)} · ${session.i + 1}/${session.queue.length}</span>
      <button class="btn btn-icon" data-rv="close" aria-label="יציאה מהחזרה">${icon("i-x")}</button>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${Math.round((session.i / session.queue.length) * 100)}%"></div></div>
    <button type="button" class="flash ${session.flipped ? "flipped" : ""}" data-rv="flip" aria-live="polite">
      <span class="flash-side">${session.flipped ? "תשובה" : "שאלה"}</span>
      <span class="flash-text">${esc(session.flipped ? c.back : c.front)}</span>
      ${session.flipped ? "" : '<span class="subtitle">לחיצה או רווח להפוך</span>'}
    </button>
    <div class="review-actions">
      ${
        session.flipped
          ? `<button class="btn btn-ghost" data-rv="no">לא ידעתי <kbd>1</kbd></button>
             <button class="btn btn-dark" data-rv="yes">ידעתי <kbd>2</kbd></button>`
          : `<button class="btn btn-dark" data-rv="flip">הצגת התשובה</button>`
      }
    </div>`;
  box.querySelector(session.flipped ? "[data-rv=yes]" : ".flash")?.focus();
}

function flip() {
  if (!session) return;
  session.flipped = !session.flipped;
  renderReview();
}

function answer(knew) {
  const cur = currentCard();
  if (!cur?.c || !session.flipped) return;
  const { d, c } = cur;
  if (knew) {
    c.box = Math.min(5, (c.box || 1) + 1);
    c.due = addDaysKey(INTERVALS[c.box]);
    session.known++;
  } else {
    c.box = 1;
    c.due = todayKey();
    // חוזר לסוף התור של החזרה הזו
    session.queue.push({ deckId: d.id, cardId: c.id });
    session.again++;
  }
  c.last = Date.now();
  saveDeck(d);
  session.i++;
  session.flipped = false;
  renderReview();
}

function endReview() {
  $("reviewModal")?.classList.add("hidden");
  session = null;
  render();
}

document.addEventListener("keydown", (e) => {
  if (!session || $("reviewModal")?.classList.contains("hidden")) return;
  if (e.key === "Escape") return endReview();
  if (e.target.closest?.("button") && (e.key === " " || e.key === "Enter")) return; // לחיצת כפתור רגילה
  if (e.key === " ") {
    e.preventDefault();
    flip();
  }
  if (e.key === "1") answer(false);
  if (e.key === "2") answer(true);
});

document.addEventListener("submit", (e) => {
  if (e.target?.id === "newDeckForm") {
    e.preventDefault();
    const name = $("newDeckName").value.trim().slice(0, 50);
    if (!name) return;
    const d = { id: rid(), name, cards: [], createdAt: Date.now() };
    saveDeck(d);
    editing = d.id;
    render();
  }
  if (e.target?.id === "addCardForm") {
    e.preventDefault();
    const f = $("cardFront").value.trim();
    const b = $("cardBack").value.trim();
    if (!f || !b) return toast("כתבי את שני הצדדים של הכרטיס", "i-lock");
    addCards(decks[editing], [[f, b]]);
    render();
    $("cardFront")?.focus();
  }
});

document.addEventListener("click", (e) => {
  const root = $("cardsRoot");
  if (!root?.contains(e.target)) return;
  const b = e.target.closest("button");
  if (!b) return;
  if (b.id === "btnReviewAll") return startReview();
  if (b.dataset.review) return startReview(b.dataset.review);
  if (b.dataset.edit) {
    editing = b.dataset.edit;
    return render();
  }
  if (b.id === "btnDeckBack") {
    editing = null;
    return render();
  }
  const d = decks[editing];
  if (!d) return;
  if (b.id === "btnBulkAdd") {
    const pairs = $("bulkCards")
      .value.split("\n")
      .map((l) => l.split(/\s*[|\t]\s*/))
      .filter((p) => p.length >= 2 && p[0].trim() && p.slice(1).join(" ").trim())
      .map((p) => [p[0].trim(), p.slice(1).join(" | ").trim()]);
    if (!pairs.length) return toast("לא נמצאו שורות בפורמט שאלה | תשובה", "i-lock");
    const n = addCards(d, pairs);
    toast(`נוספו ${n} כרטיסים`, "i-check");
    return render();
  }
  if (b.dataset.delCard) {
    d.cards = d.cards.filter((c) => c.id !== b.dataset.delCard);
    saveDeck(d);
    return render();
  }
  if (b.id === "btnRenameDeck") {
    const n = window.prompt("שם חדש לחפיסה", d.name);
    if (n && n.trim()) {
      d.name = n.trim().slice(0, 50);
      saveDeck(d);
      render();
    }
  }
  if (b.id === "btnDeleteDeck" && confirm(`למחוק את החפיסה "${d.name}" עם כל הכרטיסים?`)) {
    // סימון כמחוקה (ולא מחיקה), כדי שגם מכשירים אחרים יידעו
    saveDeck({ id: d.id, name: d.name, deleted: true, cards: [], createdAt: d.createdAt });
    editing = null;
    render();
  }
});

window.addEventListener("sp-view-cards", render);

// גישה לעוזר ה-AI: רשימת חפיסות והוספת כרטיסים
window.__cards = {
  decks: () => liveDecks().map((d) => ({ id: d.id, name: d.name, count: (d.cards || []).length })),
  add: (deckId, newName, pairs) => {
    let d = deckId && decks[deckId] && !decks[deckId].deleted ? decks[deckId] : null;
    if (!d) {
      d = { id: rid(), name: String(newName || "כרטיסיות מהעוזר").slice(0, 50), cards: [], createdAt: Date.now() };
    }
    const n = addCards(d, pairs);
    render();
    return { n, deckId: d.id, name: d.name };
  },
};
updateBadge();
setInterval(updateBadge, 60000);
