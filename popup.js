const $ = (id) => document.getElementById(id);
const PLANNER_HOSTS = ["hhadar2008.github.io", "study-planner-56901.web.app", "study-planner-56901.firebaseapp.com"];
const DEFAULTS = { on: false, minutes: 30, sites: [], updatedAt: 0 };
const REASONS = {
  off: "התזכורת כבויה",
  locked: "המחשב נעול, לא נספר",
  idle: "לא זוהתה פעילות במחשב, לא נספר",
  snoozed: "בהשהיה (עוד 5 דקות)",
  unfocused: "הדפדפן לא היה בפוקוס, לא נספר",
  nonweb: "הלשונית הפעילה היא דף מערכת",
  listed: "האתר ברשימת הלימודים, הספירה מתאפסת",
  counting: "נספרת גלישה באתר שלא ברשימה",
  notified: "הוצגה תזכורת",
  "notify-failed": "הצגת התזכורת נכשלה",
};
const clean = (v) =>
  String(v || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
const isListed = (host, sites) =>
  [...PLANNER_HOSTS, ...sites.map(clean)].filter(Boolean).some((s) => host === s || host.endsWith("." + s));

let host = "";

async function save(patch) {
  const cur = await chrome.storage.local.get(DEFAULTS);
  await chrome.storage.local.set({ ...cur, ...patch, updatedAt: Date.now() });
  render();
}

async function render() {
  const s = await chrome.storage.local.get(DEFAULTS);
  const { offSec = 0, last } = await chrome.storage.session.get(["offSec", "last"]);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    host = /^https?:/.test(tab?.url || "") ? clean(new URL(tab.url).hostname) : "";
  } catch (_) {
    host = "";
  }
  $("on").checked = s.on;
  $("state").textContent = s.on ? "פעיל" : "כבוי";
  $("state").classList.toggle("on", s.on);
  if (document.activeElement !== $("minutes")) $("minutes").value = s.minutes;
  if (document.activeElement !== $("sites")) $("sites").value = s.sites.join("\n");

  const listed = host && isListed(host, s.sites);
  const planner = host && PLANNER_HOSTS.some((p) => host === p || host.endsWith("." + p));
  $("site").textContent = host || "אין (דף מערכת)";
  $("siteState").textContent = !host ? "" : listed ? "✓ ברשימת הלימודים" : "לא ברשימה";
  $("toggleSite").hidden = !host || planner;
  $("toggleSite").textContent = listed ? "הסרה מהרשימה" : "הוספה לרשימת הלימודים";

  const min = Math.floor(offSec / 60);
  $("count").textContent = s.on ? `${min} מתוך ${s.minutes} דקות גלישה` : "התזכורת כבויה";
  $("progress").style.width = s.on ? `${Math.min(100, (offSec / (s.minutes * 60)) * 100)}%` : "0";

  if (last) {
    const sec = Math.round((Date.now() - last.at) / 1000);
    $("why").textContent =
      `בדיקה אחרונה לפני ${sec < 90 ? sec + " שנ׳" : Math.round(sec / 60) + " דק׳"}: ` +
      (REASONS[last.reason] || last.reason) +
      (last.error ? ` (${last.error})` : "");
  } else {
    $("why").textContent = "הבדיקה הראשונה מתבצעת תוך חצי דקה.";
  }
}

$("on").addEventListener("change", (e) => save({ on: e.target.checked }));
$("minutes").addEventListener("change", (e) =>
  save({ minutes: Math.min(240, Math.max(1, Math.round(Number(e.target.value)) || 30)) }),
);
$("save").addEventListener("click", () => {
  const sites = $("sites").value.split(/\n|,/).map(clean).filter(Boolean);
  save({ sites: [...new Set(sites)] });
  $("result").textContent = "נשמר ✓";
});
$("toggleSite").addEventListener("click", async () => {
  const s = await chrome.storage.local.get(DEFAULTS);
  const sites = isListed(host, s.sites)
    ? s.sites.filter((x) => !(host === clean(x) || host.endsWith("." + clean(x))))
    : [...s.sites, host];
  await save({ sites });
});
$("reset").addEventListener("click", () => {
  chrome.runtime.sendMessage({ t: "reset" });
  setTimeout(render, 100);
});
$("open").addEventListener("click", () => {
  chrome.runtime.sendMessage({ t: "open" });
  window.close();
});
$("testPage").addEventListener("click", async () => {
  $("result").textContent = "מציגה…";
  const r = await chrome.runtime.sendMessage({ t: "test-page" });
  $("result").textContent = r?.shown
    ? "התזכורת הוצגה בדף הנוכחי."
    : r?.notified
      ? "בדף הזה אי אפשר להציג (דף מערכת), נשלחה התראת מערכת במקום."
      : "לא הצלחנו להציג. נסי בלשונית של אתר רגיל.";
  if (r?.shown) window.close();
});
$("test").addEventListener("click", async () => {
  $("result").textContent = "שולחת…";
  const res = await chrome.runtime.sendMessage({ t: "test" });
  $("result").textContent = res?.ok
    ? "נשלחה. אם לא הופיעה: ב-Windows, הגדרות ← מערכת ← התראות ← ודאי ש-Chrome מופעל ו'נא לא להפריע' כבוי."
    : `השליחה נכשלה: ${res?.error || "לא ידוע"}`;
});

render();
setInterval(render, 5000);
