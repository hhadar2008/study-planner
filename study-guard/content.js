// רץ רק באתר מתכנן הלימודים: מסנכרן את ההגדרה בין האתר לתוסף (הכי חדשה מנצחת)
const KEY = "sp_guard";
const clean = (v) =>
  String(v || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

function readSite() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch (_) {
    return null;
  }
}

async function sync() {
  try {
    const site = readSite();
    const ext = await chrome.storage.local.get({ on: false, minutes: 30, sites: [], updatedAt: 0 });
    const plannerUrl = location.origin + location.pathname.replace(/[^/]*$/, "");
    if (site && (site.updatedAt || 1) >= (ext.updatedAt || 0)) {
      await chrome.storage.local.set({
        on: site.on === true,
        minutes: Math.min(240, Math.max(1, Number(site.minutes) || 30)),
        sites: (site.sites || []).map(clean).filter(Boolean),
        updatedAt: site.updatedAt || Date.now(),
        plannerUrl,
      });
    } else {
      await chrome.storage.local.set({ plannerUrl });
      if (ext.updatedAt) {
        // ההגדרה שונתה בחלונית התוסף: מעדכנים גם את האתר
        localStorage.setItem(
          KEY,
          JSON.stringify({ on: ext.on, minutes: ext.minutes, sites: ext.sites, updatedAt: ext.updatedAt }),
        );
      }
    }
  } catch (_) {}
}

document.documentElement.dataset.studyGuard = "1";
window.addEventListener("sp-guard-change", sync);
window.addEventListener("focus", sync);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && sync());
sync();
