/* שומר הלימוד – רקע
   סופר זמן גלישה (בשניות) באתרים שלא ברשימת הלימודים, רק כשהדפדפן בפוקוס
   והמשתמשת ליד המחשב. כשמגיעים לרף: תזכורת בתוך הדף עצמו + התראת מערכת. */

const PLANNER_HOSTS = [
  "hhadar2008.github.io",
  "study-planner-56901.web.app",
  "study-planner-56901.firebaseapp.com",
];
const DEFAULT_URL = "https://hhadar2008.github.io/study-planner/";
const DEFAULTS = { on: false, minutes: 30, sites: [], updatedAt: 0, plannerUrl: DEFAULT_URL };
const TICK_MIN = 0.5; // כל חצי דקה
const MAX_STEP = 90; // שניות; פער גדול יותר = המחשב ישן, לא נספר

const clean = (v) =>
  String(v || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];

function isListed(host, sites) {
  const h = clean(host);
  return [...PLANNER_HOSTS, ...sites.map(clean)]
    .filter(Boolean)
    .some((s) => h === s || h.endsWith("." + s));
}

async function ensureAlarm() {
  const a = await chrome.alarms.get("tick");
  if (!a || a.periodInMinutes !== TICK_MIN) {
    await chrome.alarms.clear("check");
    chrome.alarms.create("tick", { periodInMinutes: TICK_MIN });
  }
}
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();

async function setBadge(sec, on) {
  const min = Math.floor(sec / 60);
  chrome.action.setBadgeBackgroundColor({ color: "#e0457b" });
  chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
  chrome.action.setBadgeText({ text: on && min > 0 ? String(min) : "" });
}
const note = (reason, extra = {}) =>
  chrome.storage.session.set({ last: { at: Date.now(), reason, ...extra } });

function systemNotify(title, message) {
  return new Promise((resolve) => {
    chrome.notifications.create(
      "sg-" + Date.now(),
      { type: "basic", iconUrl: "icon.png", title, message, priority: 2, requireInteraction: false },
      (id) => {
        const err = chrome.runtime.lastError;
        resolve(err ? { ok: false, error: err.message } : { ok: true, id });
      },
    );
  });
}

/* התזכורת בתוך הדף. רצה בתוך הלשונית, ולכן חייבת להיות עצמאית לגמרי */
function pageReminder(minutes) {
  if (document.getElementById("__study_guard__")) return;
  const host = document.createElement("div");
  host.id = "__study_guard__";
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  root.innerHTML = `
    <style>
      .bg{position:fixed;inset:0;background:rgba(10,12,20,.45);backdrop-filter:blur(3px);display:grid;place-items:center;font-family:system-ui,"Segoe UI",Arial,sans-serif;animation:f .25s}
      .card{direction:rtl;width:min(380px,90vw);background:${dark ? "#151a23" : "#fff"};color:${dark ? "#e6eaf1" : "#15181d"};border-radius:22px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.35);text-align:center;animation:z .35s cubic-bezier(.22,1,.36,1)}
      .ic{width:56px;height:56px;margin:0 auto 10px;border-radius:18px;display:grid;place-items:center;font-size:28px;background:linear-gradient(135deg,#f5b041,#e0457b)}
      h2{margin:4px 0 6px;font-size:20px}
      p{margin:0 0 16px;color:${dark ? "#98a2b3" : "#5b6472"};font-size:14.5px;line-height:1.5}
      .row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
      button{font:inherit;font-size:14px;font-weight:600;border-radius:12px;padding:10px 16px;cursor:pointer;border:1px solid transparent}
      .go{background:${dark ? "#c7d0ff" : "#121417"};color:${dark ? "#12162a" : "#fff"}}
      .later{background:transparent;color:inherit;border-color:${dark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.14)"}}
      @keyframes f{from{opacity:0}} @keyframes z{from{opacity:0;transform:scale(.94)}}
    </style>
    <div class="bg" role="dialog" aria-modal="true" aria-label="תזכורת לחזור ללמוד">
      <div class="card">
        <div class="ic">📚</div>
        <h2>חוזרים ללמוד?</h2>
        <p>עברו ${minutes} דקות באתרים שלא ברשימת הלימודים. צעד קטן אחד ואת בחזרה.</p>
        <div class="row">
          <button class="go" data-a="back">חזרה למתכנן</button>
          <button class="later" data-a="snooze">עוד 5 דקות</button>
          <button class="later" data-a="close">סגירה</button>
        </div>
      </div>
    </div>`;
  const close = () => host.remove();
  root.addEventListener("click", (e) => {
    const a = e.target.closest?.("button")?.dataset.a;
    if (!a) return;
    if (a === "back") chrome.runtime.sendMessage({ t: "open" });
    if (a === "snooze") chrome.runtime.sendMessage({ t: "snooze", min: 5 });
    close();
  });
  document.documentElement.appendChild(host);
  root.querySelector(".go").focus();
}

async function remind(tab, minutes) {
  let shown = false;
  if (tab?.id != null && /^https?:/.test(tab.url || "")) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: pageReminder,
        args: [minutes],
      });
      shown = true;
    } catch (_) {
      /* דפים מוגנים (חנות התוספים וכו') */
    }
  }
  const res = await systemNotify(
    "חוזרים ללמוד? 📚",
    `עברו ${minutes} דקות באתרים שלא ברשימה שלך. צעד קטן אחד ואת בחזרה.`,
  );
  return { shown, notified: res.ok, error: res.error };
}

async function tick() {
  const s = await chrome.storage.local.get(DEFAULTS);
  const sess = await chrome.storage.session.get({ offSec: 0, lastTick: 0, snoozeUntil: 0 });
  const now = Date.now();
  const step = sess.lastTick ? Math.min(MAX_STEP, Math.max(0, (now - sess.lastTick) / 1000)) : 30;
  await chrome.storage.session.set({ lastTick: now });

  if (!s.on) {
    await chrome.storage.session.set({ offSec: 0 });
    await setBadge(0, false);
    return note("off");
  }
  const idle = await chrome.idle.queryState(120);
  if (idle !== "active") return note(idle === "locked" ? "locked" : "idle");
  if (now < sess.snoozeUntil) return note("snoozed");

  const win = await chrome.windows
    .getLastFocused({ populate: true, windowTypes: ["normal"] })
    .catch(() => null);
  if (!win?.focused) return note("unfocused");
  const tab = win.tabs?.find((t) => t.active);
  const url = tab?.url || "";
  if (!/^https?:/.test(url)) return note("nonweb");
  const host = new URL(url).hostname;

  if (isListed(host, s.sites)) {
    await chrome.storage.session.set({ offSec: 0 });
    await setBadge(0, true);
    return note("listed", { host });
  }

  const offSec = sess.offSec + step;
  if (offSec < s.minutes * 60) {
    await chrome.storage.session.set({ offSec });
    await setBadge(offSec, true);
    return note("counting", { host });
  }

  await chrome.storage.session.set({ offSec: 0 });
  await setBadge(0, true);
  const r = await remind(tab, s.minutes);
  await note(r.shown || r.notified ? "notified" : "notify-failed", { host, error: r.error });
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "tick" || a.name === "check") tick();
});

async function openPlanner() {
  const { plannerUrl } = await chrome.storage.local.get(DEFAULTS);
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => {
    try {
      return PLANNER_HOSTS.includes(new URL(t.url).hostname);
    } catch (_) {
      return false;
    }
  });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: plannerUrl || DEFAULT_URL });
  }
}

chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id);
  openPlanner();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.t === "test") {
    systemNotify("בדיקה: שומר הלימוד", "אם ראית את ההודעה הזאת, ההתראות עובדות.").then(sendResponse);
    return true;
  }
  if (msg?.t === "test-page") {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      const { minutes } = await chrome.storage.local.get(DEFAULTS);
      sendResponse(await remind(tab, minutes));
    });
    return true;
  }
  if (msg?.t === "open") {
    openPlanner();
  }
  if (msg?.t === "snooze") {
    const min = Math.min(60, Math.max(1, Number(msg.min) || 5));
    chrome.storage.session.set({ snoozeUntil: Date.now() + min * 60000, offSec: 0 });
    setBadge(0, true);
  }
  if (msg?.t === "reset") {
    chrome.storage.session.set({ offSec: 0, snoozeUntil: 0 });
    setBadge(0, true);
  }
});
