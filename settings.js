import { auth } from "./firebase-config.js";
import { signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getPrefs, setPrefs, loadFont, FONT_URLS } from "./prefs.js";
import {
  notify,
  chime,
  requestNotifPermission,
  notifPermission,
  isIOS,
  isStandalone,
} from "./notify.js";

/* ==================== הגדרות מרוכזות ====================
   חלון אחד עם כל ההגדרות: מראה, התראות, טיימר, תזכורת גלישה, קבוצות, חשבון ונתונים.
   ההגדרות נשמרות במכשיר (prefs.js), חוץ מהנתונים עצמם שמסונכרנים בענן. */

const $ = (id) => document.getElementById(id);
const sp = () => window.__sp;
const toast = (t, ic = "i-check") => sp()?.showToast?.(t, ic);
const GUARD_KEY = "sp_guard";
const SHARE_KEY = "sp_team_share_tasks";

/* ---------- תזכורת גלישה (מסונכרן עם התוסף דרך localStorage) ---------- */
export function readGuard() {
  try {
    return JSON.parse(localStorage.getItem(GUARD_KEY));
  } catch (_) {
    return null;
  }
}
function saveGuard(settings) {
  try {
    localStorage.setItem(
      GUARD_KEY,
      JSON.stringify({ ...settings, updatedAt: Date.now() }),
    );
  } catch (_) {}
  window.dispatchEvent(new Event("sp-guard-change")); // התוסף מאזין לזה
}
const extensionConnected = () =>
  document.documentElement.dataset.studyGuard === "1";

/* ---------- תצוגה ---------- */
const SECTIONS = [
  ["lang", "שפה · Language", "i-sparkles"],
  ["look", "מראה ועיצוב", "i-sun"],
  ["notif", "התראות", "i-bell"],
  ["tasks", "משימות", "i-check"],
  ["timer", "טיימר", "i-clock"],
  ["guard", "תזכורת גלישה", "i-target"],
  ["teams", "קבוצות", "i-users"],
  ["account", "חשבון ונתונים", "i-user"],
];
let current = "look";

const icon = (n) => `<svg class="ic"><use href="#${n}"/></svg>`;
const sw = (id, label, checked, hint = "") => `
  <label class="set-row set-switch">
    <span class="set-text"><b>${label}</b>${hint ? `<small>${hint}</small>` : ""}</span>
    <input type="checkbox" role="switch" id="${id}" ${checked ? "checked" : ""} />
  </label>`;

function permissionHtml() {
  const p = notifPermission();
  if (p === "unsupported") {
    return isIOS() && !isStandalone()
      ? `<div class="set-note warn">באייפון התראות עובדות רק אחרי התקנה למסך הבית: בספארי לחצי על כפתור השיתוף ואז "הוספה למסך הבית", ופתחי משם.</div>`
      : `<div class="set-note warn">הדפדפן הזה לא תומך בהתראות. נסי Chrome, Edge או Firefox.</div>`;
  }
  if (p === "granted") {
    return `<div class="set-note ok">${icon("i-check")} ההתראות מאושרות במכשיר הזה.</div>`;
  }
  if (p === "denied") {
    return `<div class="set-note warn">ההתראות חסומות בדפדפן. כדי לפתוח: לחצי על סמל המנעול שליד הכתובת ← הרשאות ← התראות ← "אישור", ורענני את הדף.
      במחשב Windows בדקי גם: הגדרות ← מערכת ← התראות, ש-Chrome מופעל ו"נא לא להפריע" כבוי.</div>`;
  }
  return `<div class="set-note">ההתראות עוד לא אושרו.</div>
    <button type="button" class="btn btn-dark" data-set="ask-notif">${icon("i-bell")} אישור התראות</button>`;
}

function pushHtml(p) {
  const P = window.__push;
  if (!P?.pushConfigured()) {
    return `<div class="set-note">כרגע התראות מגיעות כשהאפליקציה פתוחה (גם ממוזערת או בלשונית אחרת). התראות כשהיא סגורה לגמרי עוד לא הופעלו באתר הזה.</div>`;
  }
  if (!auth.currentUser) return `<div class="set-note">צריך להתחבר עם Google כדי לקבל התראות כשהאפליקציה סגורה.</div>`;
  return `<div class="set-group">${sw("pPush", "התראות גם כשהאפליקציה סגורה", p.push, "הודעות מהניהול, צ'אט, חדר לימוד, שיעורי בית למחר ותזכורות לאירועים")}</div>
    ${isIOS() && !isStandalone() ? '<div class="set-note warn">באייפון זה עובד רק אחרי "הוספה למסך הבית" ופתיחה משם.</div>' : ""}`;
}

const ACCENTS = [
  ["lavender", "לבנדר", "#c9b8f2"],
  ["mint", "מנטה", "#b5e6d0"],
  ["peach", "אפרסק", "#f8cdb8"],
  ["sky", "תכלת", "#b9d8f5"],
  ["blush", "ורוד", "#f4bfd2"],
  ["lemon", "לימון", "#f7e79a"],
  ["butter", "חמאה", "#fbe3b0"],
  ["coral", "אלמוג", "#ffb3a7"],
  ["bubblegum", "מסטיק", "#ffaedb"],
  ["orchid", "סחלב", "#e2b6f0"],
  ["periwinkle", "כחול סגלגל", "#bcc4fa"],
  ["aqua", "מים", "#a8e8ea"],
  ["pistachio", "פיסטוק", "#d3e8a8"],
  ["apricot", "משמש", "#ffc895"],
  ["sandpink", "ורוד עתיק", "#e8c3bd"],
  ["red", "אדום", "#b4232f"],
  ["raspberry", "פטל", "#b0185a"],
  ["fuchsia", "פוקסיה", "#a21caf"],
  ["purple", "סגול", "#6d28d9"],
  ["royal", "כחול מלכותי", "#2547c4"],
  ["ocean", "אוקיינוס", "#0369a1"],
  ["turquoise", "טורקיז", "#0f766e"],
  ["emerald", "אזמרגד", "#047857"],
  ["olive", "זית", "#5c6b1e"],
  ["mustard", "חרדל", "#8a6100"],
  ["orange", "כתום", "#b4490c"],
  ["chocolate", "שוקולד", "#6f4a32"],
  ["wine", "יין", "#7f1d3a"],
  ["black", "שחור", "#17181c"],
  ["navy", "כחול לילה", "#1f3a5f"],
  ["sage", "ירוק מרווה", "#3d6b56"],
  ["plum", "שזיף", "#6b3b6f"],
  ["clay", "חמרה", "#9c4f2e"],
  ["slate", "אפור-כחלחל", "#475569"],
];
function seg(pref, cur, opts) {
  return `<div class="seg seg-wrap" role="radiogroup">
    ${opts
      .map(
        ([v, l, style]) =>
          `<button type="button" role="radio" aria-checked="${cur === v}" class="seg-btn ${cur === v ? "active" : ""}" data-pref="${pref}" data-val="${v}"${style ? ` style="${style}"` : ""}>${l}</button>`,
      )
      .join("")}
  </div>`;
}

function sectionHtml(id) {
  const p = getPrefs();
  switch (id) {
    case "lang": {
      const cur = localStorage.getItem("sp_lang") || "he";
      return `<h3>שפה / Language / Idioma</h3>
        <div class="seg seg-wrap" id="langPicker" role="radiogroup">
          ${[["he", "עברית"], ["en", "English"], ["es", "Español"]]
            .map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === cur}" class="seg-btn ${v === cur ? "active" : ""}" data-lang="${v}">${l}</button>`)
            .join("")}
        </div>`;
    }
    case "look":
      // טוענים את כל הגופנים רק כשפותחים את המסך הזה, כדי שהתצוגה המקדימה תהיה אמיתית
      Object.keys(FONT_URLS).forEach(loadFont);
      return `<h3>ערכת צבעים</h3>
        <div class="seg" role="radiogroup" aria-label="ערכת צבעים">
          ${[
            ["light", "בהיר", "i-sun"],
            ["dark", "כהה", "i-moon"],
            ["auto", "לפי המכשיר", "i-sparkles"],
          ]
            .map(
              ([v, l, ic]) =>
                `<button type="button" role="radio" aria-checked="${p.theme === v}" class="seg-btn ${p.theme === v ? "active" : ""}" data-theme="${v}">${icon(ic)}${l}</button>`,
            )
            .join("")}
        </div>
        <p class="subtitle">"לפי המכשיר" מחליף אוטומטית לכהה בערב, אם המכשיר מוגדר כך.</p>
        <h3>צבע מוביל</h3>
        <div class="swatches" role="radiogroup" aria-label="צבע מוביל">
          ${ACCENTS.map(
            ([v, l, c]) =>
              `<button type="button" role="radio" aria-checked="${p.accent === v}" aria-label="${l}" title="${l}" class="swatch ${p.accent === v ? "active" : ""}" data-pref="accent" data-val="${v}" style="--sw:${c}"><span></span></button>`,
          ).join("")}
        </div>
        <h3>גופן</h3>
        ${seg("font", p.font, [
          ["heebo", "Heebo", "font-family:Heebo,sans-serif"],
          ["assistant", "Assistant", "font-family:Assistant,sans-serif"],
          ["rubik", "Rubik", "font-family:Rubik,sans-serif"],
          ["plex", "IBM Plex", "font-family:'IBM Plex Sans Hebrew',sans-serif"],
          ["system", "גופן המכשיר", "font-family:system-ui"],
        ])}
        <h3>גודל טקסט</h3>
        ${seg("textSize", p.textSize, [
          ["small", "קטן"],
          ["normal", "רגיל"],
          ["large", "גדול"],
          ["xlarge", "גדול מאוד"],
        ])}
        <h3>פינות</h3>
        ${seg("corners", p.corners, [
          ["sharp", "חדות"],
          ["soft", "עדינות"],
          ["round", "מעוגלות"],
        ])}
        <h3>צפיפות</h3>
        ${seg("density", p.density, [
          ["comfortable", "מרווח"],
          ["compact", "צפוף (יותר על המסך)"],
        ])}
        <h3>רקע</h3>
        ${seg("background", p.background, [
          ["subtle", "עם גוון עדין"],
          ["plain", "חלק"],
          ["peach", "אפרסק"],
          ["mint", "מנטה"],
          ["sky", "תכלת"],
          ["lilac", "לילך"],
          ["blush", "ורוד"],
          ["cream", "קרם"],
          ["sand", "חול"],
          ["custom", "צבע משלי"],
        ])}
        ${p.background === "custom" ? `<label class="bg-color-row">בחרי צבע רקע: <input type="color" id="pBgColor" value="${p.bgColor || "#f3eefb"}" aria-label="צבע רקע" /></label>` : ""}
        <div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-set="reset-look">חזרה לברירת המחדל</button></div>`;
    case "notif":
      return `<h3>התראות</h3>
        ${permissionHtml()}
        <div class="set-group">
          ${sw("pNotifTimer", "סיום טיימר והפסקות", p.notifTimer)}
          ${sw("pNotifEncourage", "מילות עידוד בזמן למידה", p.notifEncourage)}
          ${sw("pNotifEvents", "תזכורות לאירועים ומבחנים", p.notifEvents)}
          ${sw("pNotifInbox", "הודעות ובונוסים מהניהול", p.notifInbox)}
          ${sw("pNotifChat", "הודעות בצ'אט הקבוצה", p.notifChat, "רק כשאת לא בתוך הצ'אט")}
          ${sw("pNotifRoom", "חברה פתחה חדר לימוד משותף", p.notifRoom)}
          ${sw("pDnd", "לא להפריע בזמן למידה", p.dndTimer, "כשהטיימר רץ, הצ'אט שקט. בסוף מקבלים סיכום של מה שהגיע")}
          ${sw("pSound", "צליל עדין בסיום טיימר", p.sound)}
        </div>
        <div class="set-actions">
          <button type="button" class="btn btn-ghost" data-set="test-notif">${icon("i-bell")} שליחת התראת בדיקה</button>
        </div>
        <h3>גם כשהאפליקציה סגורה</h3>
        ${pushHtml(p)}`;
    case "timer":
      return `<h3>טיימר</h3>
        <div class="set-group">
          <label class="set-row"><span class="set-text"><b>תזכורת הפסקה אחרי</b><small>בספירה עולה (Flow)</small></span>
            <span class="set-num"><input type="number" id="pBreak" min="10" max="180" step="5" value="${p.breakMinutes}" /> דק׳</span></label>
          <label class="set-row"><span class="set-text"><b>מילת עידוד כל</b><small>0 = בלי</small></span>
            <span class="set-num"><input type="number" id="pEncourage" min="0" max="120" step="5" value="${p.encourageMinutes}" /> דק׳</span></label>
        </div>`;
    case "guard": {
      const g = readGuard() || { on: false, minutes: 30, sites: [] };
      const ext = extensionConnected();
      return `<h3>תזכורת לחזור ללמוד</h3>
        <p class="subtitle">כשגולשים יותר מדי זמן באתרים שאינם ללימודים, קופצת תזכורת עדינה. הרשימה והגלישה נשארות במחשב שלך ולא נשלחות לאף אחד.</p>
        <div class="set-note ${ext ? "ok" : "warn"}">${
          ext
            ? `${icon("i-check")} התוסף מחובר לדפדפן הזה.`
            : `התוסף לא מותקן בדפדפן הזה (עובד ב-Chrome / Edge במחשב).
               <ol class="set-steps">
                 <li><a href="./study-guard.zip" download>הורדת התוסף</a> וחילוץ הקובץ לתיקייה קבועה.</li>
                 <li>פתיחת <code dir="ltr">chrome://extensions</code> והפעלת "מצב מפתח".</li>
                 <li>"טעינת פריט שלא ארוז" ובחירת התיקייה study-guard.</li>
                 <li>רענון הדף הזה.</li>
               </ol>`
        }</div>
        <div class="set-group">
          ${sw("gOn", "להפעיל תזכורת גלישה", g.on)}
          <label class="set-row"><span class="set-text"><b>להזכיר אחרי</b></span>
            <span class="set-num"><input type="number" id="gMinutes" min="1" max="240" value="${g.minutes || 30}" /> דק׳</span></label>
          <label class="set-col"><b>אתרים לצרכי לימודים</b><small>אחד בכל שורה, למשל: wikipedia.org</small>
            <textarea id="gSites" rows="4" dir="ltr" class="set-textarea">${(g.sites || []).join("\n")}</textarea></label>
        </div>
        <div class="set-actions"><button type="button" class="btn btn-dark" data-set="save-guard">שמירה</button></div>`;
    }
    case "tasks":
      return `<h3>משימות</h3>
        <div class="set-group">
          ${sw("pCarryOver", "משימות שלא הושלמו עוברות אוטומטית ליום הבא", getPrefs().carryOver, "משימה שנשארה פתוחה מאתמול (או מימים קודמים) תופיע היום, עם הצעדים הקטנים שכבר סימנת")}
        </div>`;
    case "teams":
      return `<h3>קבוצות ופרטיות</h3>
        <div class="set-group">
          ${sw("pShareTasks", "להציג לחברות הקבוצה את שמות המשימות שהשלמתי", localStorage.getItem(SHARE_KEY) !== "0", "אם כבוי, החברות רואות רק מספרים")}
        </div>`;
    case "account": {
      const u = auth.currentUser;
      return `<h3>חשבון</h3>
        <div class="set-note">${u ? `מחוברת בתור <b>${(u.email || u.displayName || "").replace(/</g, "&lt;")}</b>. הנתונים מסונכרנים בין המכשירים.` : "לא מחוברת. הנתונים נשמרים רק במכשיר הזה."}</div>
        <div class="set-actions">
          ${u ? `<button type="button" class="btn btn-ghost" data-set="logout">${icon("i-user")} התנתקות</button>` : `<button type="button" class="btn btn-dark" data-set="login">${icon("i-user")} התחברות</button>`}
        </div>
        <h3>גיבוי</h3>
        <div class="set-actions">
          <button type="button" class="btn btn-ghost" data-set="export">הורדת גיבוי</button>
          <label class="btn btn-ghost">שחזור מגיבוי<input type="file" id="importFile" accept="application/json,.json" hidden /></label>
        </div>
        <p class="subtitle">שחזור רק מוסיף משימות ואירועים שחסרים, ולא מוחק כלום.</p>`;
    }
  }
  return "";
}

function render() {
  const nav = $("settingsNav");
  const body = $("settingsBody");
  if (!nav || !body) return;
  nav.innerHTML = SECTIONS.map(
    ([id, label, ic]) =>
      `<button type="button" role="tab" aria-selected="${id === current}" class="set-tab ${id === current ? "active" : ""}" data-sec="${id}">${icon(ic)}<span>${label}</span></button>`,
  ).join("");
  body.innerHTML = sectionHtml(current);
}

export function openSettings(section = current) {
  current = section;
  render();
  $("settingsModal").classList.remove("hidden");
  $("settingsModal").querySelector(".set-tab.active")?.focus();
}
function closeSettings() {
  $("settingsModal").classList.add("hidden");
}

/* ---------- אירועים ---------- */
$("btnOpenSettings")?.addEventListener("click", () => openSettings());
$("btnCloseSettings")?.addEventListener("click", closeSettings);
$("settingsModal")?.addEventListener("mousedown", (e) => {
  if (e.target === $("settingsModal")) closeSettings();
});

$("settingsModal")?.addEventListener("click", async (e) => {
  const tab = e.target.closest("[data-sec]");
  if (tab) {
    current = tab.dataset.sec;
    return render();
  }
  const pr = e.target.closest("[data-pref]");
  if (pr) {
    setPrefs({ [pr.dataset.pref]: pr.dataset.val });
    render();
    $("settingsModal").querySelector(`[data-pref="${pr.dataset.pref}"][data-val="${pr.dataset.val}"]`)?.focus();
    return;
  }
  const th = e.target.closest("[data-theme]");
  if (th) {
    setPrefs({ theme: th.dataset.theme });
    return render();
  }
  const act = e.target.closest("[data-set]")?.dataset.set;
  if (!act) return;
  if (act === "ask-notif") {
    const r = await requestNotifPermission();
    if (r === "granted") {
      await notify("test", "ההתראות אושרו", "מעולה. מעכשיו תקבלי תזכורות.");
      toast("ההתראות אושרו", "i-bell");
    }
    render();
  } else if (act === "test-notif") {
    if (notifPermission() === "default") await requestNotifPermission();
    chime();
    const ok = await notify(
      "test",
      "בדיקה: מתכנן לימודים",
      "אם ראית את ההודעה הזאת, ההתראות עובדות.",
    );
    toast(ok ? "נשלחה התראת בדיקה" : "ההתראה לא נשלחה. בדקי את ההרשאה למעלה", ok ? "i-bell" : "i-lock");
    render();
  } else if (act === "save-guard") {
    const sites = ($("gSites").value || "")
      .split(/\n|,/)
      .map((v) => v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0])
      .filter(Boolean);
    const minutes = Math.min(240, Math.max(1, Math.round(Number($("gMinutes").value)) || 30));
    saveGuard({ on: $("gOn").checked, minutes, sites });
    toast(extensionConnected() ? "נשמר והועבר לתוסף" : "נשמר. התוסף יקבל את ההגדרה כשיותקן", "i-check");
    render();
  } else if (act === "reset-look") {
    setPrefs({ accent: "blush", font: "rubik", textSize: "normal", corners: "soft", density: "comfortable", background: "subtle", bgColor: "#f3eefb" });
    render();
  } else if (act === "logout") {
    await signOut(auth);
    localStorage.removeItem("sp_guest");
    closeSettings();
    toast("התנתקת מהחשבון", "i-user");
  } else if (act === "login") {
    closeSettings();
    window.__authHelp?.openLoginGate();
  } else if (act === "export") {
    const blob = new Blob([sp().exportBackup()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `study-planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
});

$("settingsModal")?.addEventListener("input", (e) => {
  if (e.target?.id === "pBgColor") setPrefs({ bgColor: e.target.value });
});
$("settingsModal")?.addEventListener("change", async (e) => {
  const t = e.target;
  const map = {
    pNotifTimer: "notifTimer",
    pNotifEncourage: "notifEncourage",
    pNotifEvents: "notifEvents",
    pNotifInbox: "notifInbox",
    pNotifChat: "notifChat",
    pNotifRoom: "notifRoom",
    pDnd: "dndTimer",
    pSound: "sound",
    pCarryOver: "carryOver",
  };
  if (t.id === "pPush") {
    t.disabled = true;
    try {
      if (t.checked) {
        await window.__push.enablePush();
        toast("מעכשיו תקבלי התראות גם כשהאפליקציה סגורה", "i-bell");
      } else {
        await window.__push.disablePush();
        toast("התראות כשהאפליקציה סגורה כובו", "i-bell");
      }
    } catch (err) {
      console.warn("Push toggle failed:", err);
      t.checked = false;
      setPrefs({ push: false });
      toast(err?.message === "denied" ? "ההתראות חסומות בדפדפן. ראי הסבר למעלה" : "לא הצלחנו להפעיל. הדפדפן הזה אולי לא תומך", "i-lock");
    }
    render();
    return;
  }
  if (map[t.id]) setPrefs({ [map[t.id]]: t.checked });
  if (t.id === "pBreak") setPrefs({ breakMinutes: Math.min(180, Math.max(10, Number(t.value) || 50)) });
  if (t.id === "pEncourage") setPrefs({ encourageMinutes: Math.min(120, Math.max(0, Number(t.value) || 0)) });
  if (t.id === "pShareTasks") {
    localStorage.setItem(SHARE_KEY, t.checked ? "1" : "0");
    window.dispatchEvent(new Event("sp-share-changed"));
  }
  if (t.id === "importFile" && t.files?.[0]) {
    try {
      sp().importBackup(await t.files[0].text());
      toast("הגיבוי שוחזר", "i-check");
    } catch (_) {
      toast("הקובץ לא נראה כמו גיבוי של מתכנן הלימודים", "i-lock");
    }
    t.value = "";
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("settingsModal")?.classList.contains("hidden")) closeSettings();
});

// התוסף מסמן את עצמו אחרי טעינת הדף, לכן מרעננים את הסטטוס אם החלון פתוח
setTimeout(() => {
  if (!$("settingsModal")?.classList.contains("hidden") && current === "guard") render();
}, 1500);

/* פעם אחת: רמז עדין שיש תזכורת גלישה בהגדרות (בלי חלון קופץ) */
setTimeout(() => {
  if (readGuard() || localStorage.getItem("sp_guard_hint")) return;
  if (!auth.currentUser || /Mobi|Android|iPhone/i.test(navigator.userAgent)) return;
  localStorage.setItem("sp_guard_hint", "1");
  toast("חדש: תזכורת לחזור ללמוד כשגולשים. אפשר להפעיל בהגדרות", "i-bell");
}, 8000);

window.__settings = { open: openSettings };
