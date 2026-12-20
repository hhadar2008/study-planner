import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { doc, onSnapshot, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* ==================== פרופיל אישי ====================
   users/{uid}: nickname (שם שהיא בחרה), status (סטטוס קצר), avatar (תמונה קטנה כ-data URL), avatarIcon (אייקון).
   השם והתמונה של החשבון (Google/אימייל) לא נמחקים: הפרופיל רק מחליף אותם בתצוגה.
   כל שאר המודולים קוראים דרך window.__profile ומאזינים ל-sp-profile-changed. */

const NICK_MAX = 20;
const STATUS_MAX = 60;
const AVATAR_PX = 256;
const AVATAR_MAX_CHARS = 70000; // כ-50KB, כדי שכרטיסי החברות בקבוצה יישארו קלים
const ICONS = ["🦊", "🐱", "🐼", "🦋", "🌸", "🌟", "📚", "🎧", "🍓", "🌈", "🦄", "🐢", "☕", "🎨", "🚀", "🍀"];

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const toast = (t, ic = "i-check") => window.__sp?.showToast?.(t, ic);

let uid = null;
let data = { nickname: "", status: "", avatar: "", icon: "", gender: "f" };
let draft = null;
let unsub = null;

const clean = (v, max) => String(v ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
// תמונה חייבת להיות data URL של תמונה, ולא כתובת חיצונית
const safeAvatar = (v) => (typeof v === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= AVATAR_MAX_CHARS ? v : "");

window.__profile = {
  get nickname() {
    return data.nickname;
  },
  get status() {
    return data.status;
  },
  get avatar() {
    return data.avatar;
  },
  get icon() {
    return data.icon;
  },
  get gender() {
    return data.gender;
  },
};

function apply(d) {
  data = {
    nickname: clean(d?.nickname, NICK_MAX),
    status: clean(d?.status, STATUS_MAX),
    avatar: safeAvatar(d?.avatar),
    icon: ICONS.includes(d?.avatarIcon) ? d.avatarIcon : "",
    gender: d?.gender === "m" ? "m" : "f",
  };
  window.__gender?.sync(data.gender); // לשון זכר/נקבה לפי הבחירה בפרופיל
  window.dispatchEvent(new Event("sp-profile-changed"));
}

onAuthStateChanged(auth, (user) => {
  unsub?.();
  unsub = null;
  uid = user?.uid || null;
  if (!uid) return apply(null);
  unsub = onSnapshot(
    doc(db, "users", uid),
    (snap) => apply(snap.data()),
    (err) => console.warn("Profile listen failed:", err),
  );
});

/* ---------- תמונה: חיתוך לריבוע וכיווץ בדפדפן ---------- */
async function fileToAvatar(file) {
  if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error("בחרי קובץ תמונה (JPG, PNG או WebP).");
  if (file.size > 8 * 1024 * 1024) throw new Error("התמונה גדולה מדי. בחרי תמונה עד 8MB.");
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_PX;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, AVATAR_PX, AVATAR_PX);
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, AVATAR_PX, AVATAR_PX);
  bmp.close?.();
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if (url.length <= AVATAR_MAX_CHARS) return url;
  }
  throw new Error("לא הצלחנו לכווץ את התמונה. נסי תמונה אחרת.");
}

/* ---------- חלון עריכה ---------- */
function ensureModal() {
  if ($("profileModal")) return;
  const el = document.createElement("div");
  el.className = "modal-backdrop hidden";
  el.id = "profileModal";
  el.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="profileModalTitle">
    <h2 id="profileModalTitle">הפרופיל שלי</h2>
    <div class="profile-edit-avatar">
      <span id="profileEditAvatar" class="member-avatar member-avatar-letter profile-edit-preview"></span>
      <div class="profile-edit-actions">
        <button type="button" class="btn btn-ghost btn-sm" id="btnProfilePhoto">העלאת תמונה</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btnProfilePhotoClear">הסרת תמונה</button>
        <input type="file" id="profilePhotoInput" accept="image/*" hidden />
      </div>
    </div>
    <p class="subtitle">או לבחור אייקון (התמונה, אם יש, מוצגת במקומו)</p>
    <div class="profile-icons" id="profileIcons" role="group" aria-label="אייקון לפרופיל"></div>
    <label class="edit-label" for="profileGender">אני</label>
    <select class="event-field" id="profileGender"><option value="f">בת (לשון נקבה)</option><option value="m">בן (לשון זכר)</option></select>
    <label class="edit-label" for="profileNickname">השם שלי</label>
    <input class="event-field" id="profileNickname" maxlength="${NICK_MAX}" placeholder="איך לקרוא לך בקבוצות ובכיתה" />
    <label class="edit-label" for="profileStatus">סטטוס</label>
    <input class="event-field" id="profileStatus" maxlength="${STATUS_MAX}" placeholder="למשל: לומדת למבחן במתמטיקה" />
    <p class="ai-error hidden" id="profileError" role="alert"></p>
    <div class="setting-footer">
      <button type="button" class="btn btn-dark" id="btnProfileSave">שמירה</button>
      <button type="button" class="btn btn-ghost" id="btnProfileCancel">ביטול</button>
    </div>
  </div>`;
  document.body.appendChild(el);

  el.addEventListener("mousedown", (e) => e.target === el && close());
  $("btnProfileCancel").addEventListener("click", close);
  $("btnProfilePhoto").addEventListener("click", () => $("profilePhotoInput").click());
  $("btnProfilePhotoClear").addEventListener("click", () => {
    draft.avatar = "";
    paint();
  });
  $("profilePhotoInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      draft.avatar = await fileToAvatar(file);
      showError("");
      paint();
    } catch (err) {
      showError(err.message || "העלאת התמונה נכשלה.");
    }
  });
  $("profileIcons").addEventListener("click", (e) => {
    const b = e.target.closest("[data-icon]");
    if (!b) return;
    draft.icon = draft.icon === b.dataset.icon ? "" : b.dataset.icon;
    paint();
  });
  $("btnProfileSave").addEventListener("click", save);
  document.addEventListener("keydown", (e) => e.key === "Escape" && !el.classList.contains("hidden") && close());
}

function showError(msg) {
  const el = $("profileError");
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
}

function paint() {
  const name = $("profileNickname").value.trim() || auth.currentUser?.displayName || "?";
  const prev = $("profileEditAvatar");
  prev.innerHTML = draft.avatar ? `<img src="${esc(draft.avatar)}" alt="" class="profile-edit-img" />` : draft.icon || esc(name.charAt(0));
  $("profileIcons").innerHTML = ICONS.map(
    (i) => `<button type="button" class="profile-icon ${draft.icon === i ? "active" : ""}" data-icon="${i}" aria-pressed="${draft.icon === i}">${i}</button>`,
  ).join("");
  $("btnProfilePhotoClear").classList.toggle("hidden", !draft.avatar);
}

function open() {
  if (!auth.currentUser) return toast("כדי לערוך פרופיל צריך להתחבר", "i-lock");
  ensureModal();
  draft = { avatar: data.avatar, icon: data.icon };
  $("profileNickname").value = data.nickname;
  $("profileStatus").value = data.status;
  $("profileGender").value = data.gender;
  showError("");
  paint();
  $("profileModal").classList.remove("hidden");
  setTimeout(() => $("profileNickname").focus(), 50);
}
function close() {
  $("profileModal")?.classList.add("hidden");
  draft = null;
}

async function save() {
  if (!uid || !draft) return;
  const btn = $("btnProfileSave");
  btn.disabled = true;
  try {
    await setDoc(
      doc(db, "users", uid),
      {
        nickname: clean($("profileNickname").value, NICK_MAX),
        status: clean($("profileStatus").value, STATUS_MAX),
        avatar: safeAvatar(draft.avatar),
        avatarIcon: draft.icon,
        gender: $("profileGender").value === "m" ? "m" : "f",
        profileUpdatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    close();
    toast("הפרופיל נשמר", "i-check");
  } catch (err) {
    console.warn("Profile save failed:", err);
    showError("השמירה נכשלה. בדקי את החיבור ונסי שוב.");
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener("click", (e) => {
  if (e.target.closest("#btnProfileEdit")) {
    $("profileMenu")?.classList.add("hidden");
    open();
  }
});
