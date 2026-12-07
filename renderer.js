const STORAGE_KEY = "study_planner_pwa_v1";

const DEFAULT_SETTINGS = { awayEnabled: true, awayMinutes: 30, breakMinutes: 50 };

let appData = {
  days: {},
  parkingLot: [],
  darkMode: false,
  settings: { ...DEFAULT_SETTINGS },
};

let selectedDate = new Date();
let selectedYear = selectedDate.getFullYear();
let tunnelTaskId = null;

// מצב טיימר לימודים
let timerMode = "flow";
let timerRunning = false;
let timerInterval = null;
let elapsedSeconds = 0;
let flowBreakLimit = 50 * 60;
let countdownMinutes = 50;
let remainingSeconds = 50 * 60;

const HEBREW_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const HEBREW_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      appData = {
        days: parsed.days || {},
        parkingLot: parsed.parkingLot || [],
        darkMode: Boolean(parsed.darkMode),
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      };
    }
  } catch (err) {
    console.error("Failed to load from localStorage:", err);
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
  } catch (err) {
    console.error("Failed to save to localStorage:", err);
  }
}

async function sendBrowserNotification(title, body, sticky = false) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body, icon: "icon.png", badge: "icon.png", tag: "study-planner", renotify: true, requireInteraction: sticky, dir: "rtl", lang: "he" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return reg.showNotification(title, opts);
  } catch (err) {}
  const n = new Notification(title, opts);
  n.onclick = () => window.focus();
}

function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatClock(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getDayRecord(dateKey) {
  if (!appData.days[dateKey]) {
    appData.days[dateKey] = { tasks: [] };
  }
  return appData.days[dateKey];
}

function calculateTaskProgress(task) {
  if (task.subtasks && task.subtasks.length > 0) {
    const done = task.subtasks.filter((s) => s.done).length;
    return Math.round((done / task.subtasks.length) * 100);
  }
  return task.done ? 100 : 0;
}

// לוגיקת טיימר לימודים
function updateTimerUI() {
  const secondsToShow =
    timerMode === "flow" ? elapsedSeconds : remainingSeconds;
  const formatted = formatClock(secondsToShow);

  document.getElementById("timerDisplay").textContent = formatted;
  const studied = getDayRecord(formatDateKey(new Date())).studied || 0;
  const sm = Math.floor(studied / 60);
  document.getElementById("studyToday").textContent =
    sm >= 60 ? `${Math.floor(sm / 60)} שע׳ ${sm % 60} דק׳` : `${sm} דק׳`;
  document.getElementById("tunnelTimerDisplay").textContent = formatted;

  const mainBtn = document.getElementById("btnTimerToggle");
  const tunnelBtn = document.getElementById("btnTunnelTimerToggle");

  if (timerRunning) {
    mainBtn.textContent = "השהיה";
    tunnelBtn.textContent = "השהיה";
  } else {
    mainBtn.textContent =
      secondsToShow > 0 && timerMode === "flow" ? "המשיכי" : "התחילי ללמוד";
    tunnelBtn.textContent = "התחילי";
  }
}

let lastTick = 0;

function addStudySeconds(delta) {
  getDayRecord(formatDateKey(new Date())).studied =
    (getDayRecord(formatDateKey(new Date())).studied || 0) + delta;
  persist();
}

function setTimerRunning(running) {
  timerRunning = running;
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  if (timerRunning) {
    awaySince = null;
    lastTick = Date.now();
    timerInterval = setInterval(() => {
      const delta = Math.floor((Date.now() - lastTick) / 1000);
      if (delta < 1) return;
      lastTick += delta * 1000;
      addStudySeconds(delta);
      if (timerMode === "flow") {
        const before = elapsedSeconds;
        elapsedSeconds += delta;
        if (before < flowBreakLimit && elapsedSeconds >= flowBreakLimit) {
          triggerBreakReminder(`עבדת ברצף ${Math.round(elapsedSeconds / 60)} דקות — זמן טוב להפסקה קצרה של 5–10 דקות.`);
        }
      } else {
        remainingSeconds = Math.max(0, remainingSeconds - delta);
        if (remainingSeconds === 0) {
          setTimerRunning(false);
          triggerBreakReminder(`סיימת סשן של ${countdownMinutes} דקות! קחי הפסקה קצרה להתרעננות.`);
        }
      }
      updateTimerUI();
    }, 1000);
  }
  updateTimerUI();
}

function triggerBreakReminder(message) {
  document.getElementById("breakBannerText").textContent = message;
  document.getElementById("breakBanner").classList.remove("hidden");
  sendBrowserNotification("זמן להפסקה קצרה", message, true);
}

function resetTimer() {
  setTimerRunning(false);
  elapsedSeconds = 0;
  flowBreakLimit = appData.settings.breakMinutes * 60;
  remainingSeconds = countdownMinutes * 60;
  document.getElementById("breakBanner").classList.add("hidden");
  updateTimerUI();
}

document.getElementById("btnTimerToggle").addEventListener("click", () => {
  setTimerRunning(!timerRunning);
});

document
  .getElementById("btnTunnelTimerToggle")
  .addEventListener("click", () => {
    setTimerRunning(!timerRunning);
  });

document.getElementById("btnTimerReset").addEventListener("click", () => {
  resetTimer();
});

document.getElementById("timerModeSelect").addEventListener("change", (e) => {
  timerMode = e.target.value;
  document
    .getElementById("countdownPresets")
    .classList.toggle("hidden", timerMode !== "countdown");
  resetTimer();
});

document.getElementById("countdownPresets").addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-btn");
  if (!btn) return;
  document
    .querySelectorAll(".preset-btn")
    .forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  countdownMinutes = Number(btn.dataset.mins);
  resetTimer();
});

document.getElementById("btnTakeBreak").addEventListener("click", () => {
  resetTimer();
});

document.getElementById("btnSnoozeBreak").addEventListener("click", () => {
  document.getElementById("breakBanner").classList.add("hidden");
  if (timerMode === "flow") {
    flowBreakLimit = elapsedSeconds + 15 * 60;
  } else {
    remainingSeconds = 15 * 60;
    setTimerRunning(true);
  }
  updateTimerUI();
});

// רינדור הממשקים
function renderAll() {
  document.body.classList.toggle("dark", Boolean(appData.darkMode));
  document.getElementById("btnToggleTheme").textContent = appData.darkMode
    ? "☀ בהיר"
    : "🌙 כהה";
  document.getElementById("parkingBadge").textContent =
    appData.parkingLot.length;

  renderDailyView();
  renderYearlyView();
  renderParkingLot();
  renderTunnelView();
  updateTimerUI();
}

function renderDailyView() {
  const dateKey = formatDateKey(selectedDate);
  const todayKey = formatDateKey(new Date());
  const dayName = HEBREW_DAYS[selectedDate.getDay()];
  const fullDate = `${selectedDate.getDate()} ב${HEBREW_MONTHS[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`;

  document.getElementById("currentDateTitle").textContent =
    dateKey === todayKey ? `היום — יום ${dayName}` : `יום ${dayName}`;
  document.getElementById("currentDateSub").textContent = fullDate;
  const hr = new Date().getHours();
  document.getElementById("greeting").textContent =
    dateKey === todayKey
      ? `${hr < 12 ? "בוקר טוב" : hr < 18 ? "צהריים טובים" : "ערב טוב"} — צעד קטן אחד מספיק כדי להתחיל`
      : "";

  const dayRecord = getDayRecord(dateKey);
  const tasks = dayRecord.tasks;

  let dailyPct = 0;
  if (tasks.length > 0) {
    const sum = tasks.reduce((acc, t) => acc + calculateTaskProgress(t), 0);
    dailyPct = Math.round(sum / tasks.length);
  }
  document.getElementById("dailyProgressText").textContent = `${dailyPct}%`;
  document.getElementById("dailyProgressFill").style.width = `${dailyPct}%`;

  const spotlightEl = document.getElementById("spotlightContent");
  const topTask = tasks.find((t) => t.isTopPriority);
  if (topTask) {
    spotlightEl.className = "spotlight-task-title";
    spotlightEl.innerHTML = `
      <span class="${topTask.done ? "completed-text" : ""}">${escapeHtml(topTask.title)}</span>
      <button class="btn btn-sm btn-ghost" data-action="tunnel" data-id="${topTask.id}">התמקדי עכשיו</button>
    `;
  } else {
    spotlightEl.className = "spotlight-empty";
    spotlightEl.textContent =
      "לחצי על הכוכב (☆) ליד משימה כדי להצמיד אותה לכאן כמוקד המרכזי להיום.";
  }

  const listEl = document.getElementById("tasksList");
  if (tasks.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        אין עדיין משימות ליום הזה. הוסיפי משימה אחת למעלה ופרקי אותה לצעדים קטנים.
      </div>
    `;
    return;
  }

  const ordered = [...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)];
  listEl.innerHTML = ordered
    .map((task, idx) => {
      const pct = calculateTaskProgress(task);
      const subtasksHtml = (task.subtasks || [])
        .map(
          (sub) => `
          <li class="subtask-item">
            <label class="subtask-left">
              <input type="checkbox" data-action="toggle-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" ${sub.done ? "checked" : ""} />
              <span class="${sub.done ? "completed-text" : ""}">${escapeHtml(sub.title)}</span>
            </label>
            <button class="delete-btn" data-action="delete-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" title="מחק תת-משימה">✕</button>
          </li>
        `,
        )
        .join("");

      return `
        ${idx > 0 && task.done && !ordered[idx - 1].done ? '<div class="section-label">הושלמו ✓</div>' : ""}
        <article class="task-card ${task.done ? "is-done" : ""}">
          <div class="task-top">
            <div class="task-main-left">
              <input type="checkbox" data-action="toggle-task" data-id="${task.id}" ${task.done ? "checked" : ""} />
              <span class="task-title ${task.done ? "completed-text" : ""}">${escapeHtml(task.title)}</span>${(task.subtasks || []).length ? `<span class="chip">${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length}</span>` : ""}
            </div>
            <div class="task-actions">
              <button class="star-btn ${task.isTopPriority ? "active" : ""}" data-action="star" data-id="${task.id}" title="סמן כמשימה המרכזית להיום">
                ${task.isTopPriority ? "★" : "☆"}
              </button>
              <button class="btn btn-sm btn-ghost" data-action="tunnel" data-id="${task.id}">מיקוד</button>
              <button class="delete-btn" data-action="delete-task" data-id="${task.id}" title="מחק משימה">✕</button>
            </div>
          </div>

          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>

          <ul class="subtasks-list">${subtasksHtml}</ul>

          <form class="add-subtask-form" data-task-id="${task.id}">
            <input type="text" placeholder="+ הוסיפי צעד קטן (תת-משימה) ולחצי Enter..." autocomplete="off" />
          </form>
        </article>
      `;
    })
    .join("");
}

function renderYearlyView() {
  document.getElementById("yearTitle").textContent = selectedYear;
  const grid = document.getElementById("monthsGrid");
  const todayKey = formatDateKey(new Date());

  grid.innerHTML = HEBREW_MONTHS.map((monthName, monthIdx) => {
    const firstDay = new Date(selectedYear, monthIdx, 1).getDay();
    const daysInMonth = new Date(selectedYear, monthIdx + 1, 0).getDate();

    let cells = ["א", "ב", "ג", "ד", "ה", "ו", "ש"]
      .map((w) => `<div class="weekday-label">${w}</div>`)
      .join("");

    for (let i = 0; i < firstDay; i++) {
      cells += `<div></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(selectedYear, monthIdx, day);
      const key = formatDateKey(d);
      const tasks = appData.days[key]?.tasks || [];
      let dotHtml = '<span class="day-dot"></span>';

      if (tasks.length > 0) {
        const allDone = tasks.every((t) => calculateTaskProgress(t) === 100);
        dotHtml = `<span class="day-dot ${allDone ? "dot-done" : "dot-active"}"></span>`;
      }

      cells += `
        <button class="day-cell ${key === todayKey ? "today" : ""}" data-date="${key}">
          <span>${day}</span>
          ${dotHtml}
        </button>
      `;
    }

    return `
      <div class="month-card">
        <div class="month-name">${monthName}</div>
        <div class="days-grid">${cells}</div>
      </div>
    `;
  }).join("");
}

function renderTunnelView() {
  const overlay = document.getElementById("tunnelView");
  if (!tunnelTaskId) {
    overlay.classList.add("hidden");
    return;
  }

  const dateKey = formatDateKey(selectedDate);
  const task = getDayRecord(dateKey).tasks.find((t) => t.id === tunnelTaskId);
  if (!task) {
    tunnelTaskId = null;
    overlay.classList.add("hidden");
    return;
  }

  overlay.classList.remove("hidden");
  const pct = calculateTaskProgress(task);
  const subtasksHtml = (task.subtasks || [])
    .map(
      (sub) => `
      <li class="subtask-item" style="font-size: 18px; padding: 6px 0;">
        <label class="subtask-left">
          <input type="checkbox" data-action="toggle-sub" data-task-id="${task.id}" data-sub-id="${sub.id}" ${sub.done ? "checked" : ""} />
          <span class="${sub.done ? "completed-text" : ""}">${escapeHtml(sub.title)}</span>
        </label>
      </li>
    `,
    )
    .join("");

  document.getElementById("tunnelContent").innerHTML = `
    <h2 style="font-size: 26px; margin-bottom: 14px;" class="${task.done ? "completed-text" : ""}">
      ${escapeHtml(task.title)}
    </h2>
    <div class="progress-track" style="height: 10px; margin-bottom: 18px;">
      <div class="progress-fill" style="width: ${pct}%"></div>
    </div>
    <ul class="subtasks-list" style="padding-right: 4px;">${subtasksHtml}</ul>
    <form class="add-subtask-form" style="padding-right: 0; margin-top: 16px;" data-task-id="${task.id}">
      <input type="text" placeholder="+ הוסיפי צעד קטן למשימה זו..." autocomplete="off" />
    </form>
  `;
}

function renderParkingLot() {
  const list = document.getElementById("parkingList");
  if (appData.parkingLot.length === 0) {
    list.innerHTML = `<li class="subtitle">אין מחשבות ממתינות כרגע.</li>`;
    return;
  }

  list.innerHTML = appData.parkingLot
    .map(
      (item) => `
      <li class="parking-item">
        <span>${escapeHtml(item.text)}</span>
        <div class="parking-item-actions">
          <button class="btn btn-sm btn-ghost" data-action="promote-parking" data-id="${item.id}" title="העבר למשימות היום">+ להיום</button>
          <button class="delete-btn" data-action="delete-parking" data-id="${item.id}">✕</button>
        </div>
      </li>
    `,
    )
    .join("");
}

// אירועי ניווט
document.getElementById("btnViewDaily").addEventListener("click", () => {
  document.getElementById("dailyView").classList.remove("hidden");
  document.getElementById("yearlyView").classList.add("hidden");
  document.getElementById("btnViewDaily").className = "btn btn-primary";
  document.getElementById("btnViewYearly").className = "btn btn-ghost";
});

document.getElementById("btnViewYearly").addEventListener("click", () => {
  selectedYear = selectedDate.getFullYear();
  document.getElementById("yearlyView").classList.remove("hidden");
  document.getElementById("dailyView").classList.add("hidden");
  document.getElementById("btnViewYearly").className = "btn btn-primary";
  document.getElementById("btnViewDaily").className = "btn btn-ghost";
  renderYearlyView();
});

document.getElementById("btnPrevDay").addEventListener("click", () => {
  selectedDate.setDate(selectedDate.getDate() - 1);
  renderDailyView();
});

document.getElementById("btnNextDay").addEventListener("click", () => {
  selectedDate.setDate(selectedDate.getDate() + 1);
  renderDailyView();
});

document.getElementById("btnGoToday").addEventListener("click", () => {
  selectedDate = new Date();
  renderDailyView();
});

document.getElementById("btnPrevYear").addEventListener("click", () => {
  selectedYear -= 1;
  renderYearlyView();
});

document.getElementById("btnNextYear").addEventListener("click", () => {
  selectedYear += 1;
  renderYearlyView();
});

document.getElementById("monthsGrid").addEventListener("click", (e) => {
  const cell = e.target.closest(".day-cell");
  if (!cell) return;
  const [y, m, d] = cell.dataset.date.split("-").map(Number);
  selectedDate = new Date(y, m - 1, d);
  document.getElementById("btnViewDaily").click();
  renderDailyView();
});

document.getElementById("btnToggleTheme").addEventListener("click", () => {
  appData.darkMode = !appData.darkMode;
  persist();
  renderAll();
});

document.getElementById("btnToggleParking").addEventListener("click", () => {
  document.getElementById("parkingDrawer").classList.toggle("hidden");
});

document.getElementById("btnCloseParking").addEventListener("click", () => {
  document.getElementById("parkingDrawer").classList.add("hidden");
});

document.getElementById("btnExitTunnel").addEventListener("click", () => {
  tunnelTaskId = null;
  renderTunnelView();
});

// התראות דפדפן
document.getElementById("btnOpenSettings").addEventListener("click", () => {
  document.getElementById("settingsModal").classList.remove("hidden");
});

document.getElementById("btnCloseSettings").addEventListener("click", () => {
  document.getElementById("settingsModal").classList.add("hidden");
});

document
  .getElementById("btnEnableBrowserNotifs")
  .addEventListener("click", async () => {
    if (!("Notification" in window)) return;
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      sendBrowserNotification(
        "התראות אושרו!",
        "מעולה — תקבלי התראה בסיום טיימר הלימודים.",
      );
    }
  });

document
  .getElementById("btnSendTestToast")
  .addEventListener("click", async () => {
    if ("Notification" in window && Notification.permission !== "granted") {
      await Notification.requestPermission();
    }
    sendBrowserNotification(
      "בדיקת התראה — מתכנן לימודים",
      "ההתראות פעילות ועובדות תקין!",
    );
  });

// משימות ותת-משימות
document.getElementById("addTaskForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("newTaskInput");
  const title = input.value.trim();
  if (!title) return;

  const dayRecord = getDayRecord(formatDateKey(selectedDate));
  dayRecord.tasks.push({
    id: String(Date.now()),
    title,
    done: false,
    isTopPriority: dayRecord.tasks.length === 0,
    subtasks: [],
  });

  input.value = "";
  persist();
  renderAll();
});

document.addEventListener("submit", (e) => {
  if (!e.target.classList.contains("add-subtask-form")) return;
  e.preventDefault();
  const taskId = e.target.dataset.taskId;
  const input = e.target.querySelector("input");
  const title = input.value.trim();
  if (!title) return;

  const task = getDayRecord(formatDateKey(selectedDate)).tasks.find(
    (t) => t.id === taskId,
  );
  if (task) {
    task.subtasks.push({
      id: String(Date.now()),
      title,
      done: false,
    });
    task.done = false;
    persist();
    renderAll();
  }
});

document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;

  const action = target.dataset.action;
  const dateKey = formatDateKey(selectedDate);
  const dayRecord = getDayRecord(dateKey);

  if (action === "star") {
    const id = target.dataset.id;
    dayRecord.tasks.forEach((t) => {
      t.isTopPriority = t.id === id ? !t.isTopPriority : false;
    });
    persist();
    renderAll();
  } else if (action === "tunnel") {
    tunnelTaskId = target.dataset.id;
    renderTunnelView();
  } else if (action === "delete-task") {
    const id = target.dataset.id;
    dayRecord.tasks = dayRecord.tasks.filter((t) => t.id !== id);
    persist();
    renderAll();
  } else if (action === "delete-sub") {
    const task = dayRecord.tasks.find((t) => t.id === target.dataset.taskId);
    if (task) {
      task.subtasks = task.subtasks.filter(
        (s) => s.id !== target.dataset.subId,
      );
      persist();
      renderAll();
    }
  } else if (action === "delete-parking") {
    appData.parkingLot = appData.parkingLot.filter(
      (p) => p.id !== target.dataset.id,
    );
    persist();
    renderAll();
  } else if (action === "promote-parking") {
    const item = appData.parkingLot.find((p) => p.id === target.dataset.id);
    if (item) {
      dayRecord.tasks.push({
        id: String(Date.now()),
        title: item.text,
        done: false,
        isTopPriority: false,
        subtasks: [],
      });
      appData.parkingLot = appData.parkingLot.filter(
        (p) => p.id !== target.dataset.id,
      );
      persist();
      renderAll();
    }
  }
});

document.addEventListener("change", (e) => {
  const action = e.target.dataset.action;
  if (!action) return;

  const dayRecord = getDayRecord(formatDateKey(selectedDate));

  if (action === "toggle-task") {
    const task = dayRecord.tasks.find((t) => t.id === e.target.dataset.id);
    if (task) {
      task.done = e.target.checked;
      if (task.subtasks) {
        task.subtasks.forEach((s) => (s.done = task.done));
      }
      persist();
      renderAll();
    }
  } else if (action === "toggle-sub") {
    const task = dayRecord.tasks.find((t) => t.id === e.target.dataset.taskId);
    if (task) {
      const sub = task.subtasks.find((s) => s.id === e.target.dataset.subId);
      if (sub) {
        sub.done = e.target.checked;
        task.done =
          task.subtasks.length > 0 && task.subtasks.every((s) => s.done);
        persist();
        renderAll();
      }
    }
  }
});

document.getElementById("parkingForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("parkingInput");
  const text = input.value.trim();
  if (!text) return;

  appData.parkingLot.unshift({ id: String(Date.now()), text });
  input.value = "";
  persist();
  renderAll();
});

// אתחול ורישום Service Worker לעדכונים אוטומטיים
loadData();
flowBreakLimit = appData.settings.breakMinutes * 60;
renderAll();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.error("SW registration failed:", err);
    });
  });
}

// תזכורת "חזרי ללמוד": האפליקציה לא בפוקוס/ממוזערת וטיימר הלימודים לא רץ
let awaySince = null;
let lastAwayNotif = 0;

function checkAway() {
  const s = appData.settings;
  const away = document.hidden || !document.hasFocus();
  if (!s.awayEnabled || timerRunning || !away) {
    awaySince = null;
    return;
  }
  const now = Date.now();
  if (awaySince === null) awaySince = now;
  const limit = s.awayMinutes * 60000;
  if (now - awaySince >= limit && now - lastAwayNotif >= limit) {
    lastAwayNotif = now;
    sendBrowserNotification("הגיע הזמן לחזור ללמוד", `עברו ${s.awayMinutes} דקות בלי טיימר לימודים פעיל. בואי נחזור — צעד קטן אחד מספיק.`, true);
  }
}
setInterval(checkAway, 15000);

// הגדרות
const elAway = document.getElementById("setAwayEnabled");
const elAwayMin = document.getElementById("setAwayMinutes");
const elBreakMin = document.getElementById("setBreakMinutes");

document.getElementById("btnOpenSettings").addEventListener("click", () => {
  const s = appData.settings;
  elAway.checked = s.awayEnabled;
  elAwayMin.value = s.awayMinutes;
  elBreakMin.value = s.breakMinutes;
});

function clampMin(v, fallback) {
  const n = Math.round(Number(v));
  return n >= 1 && n <= 240 ? n : fallback;
}

function saveSettings() {
  const s = appData.settings;
  s.awayEnabled = elAway.checked;
  s.awayMinutes = clampMin(elAwayMin.value, s.awayMinutes);
  s.breakMinutes = clampMin(elBreakMin.value, s.breakMinutes);
  if (!timerRunning && elapsedSeconds === 0) flowBreakLimit = s.breakMinutes * 60;
  persist();
}
[elAway, elAwayMin, elBreakMin].forEach((el) => el.addEventListener("change", saveSettings));

// Esc סוגר חלוניות
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.getElementById("settingsModal").classList.add("hidden");
  document.getElementById("parkingDrawer").classList.add("hidden");
  if (tunnelTaskId) { tunnelTaskId = null; renderTunnelView(); }
});
