import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  arrayUnion,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* ==================== שיתוף מסך בקבוצה + שליטה במשימות ====================
   וידאו: WebRTC ישיר בין המשדרת לצופות (Firestore משמש רק להתחברות הראשונית).
   שליטה: ערוץ נתונים באותו חיבור. המשדרת מאשרת צופה אחת בכל פעם, ורק לפעולות
   מוגבלות: הוספה, שינוי שם ומחיקה של משימות שלא הושלמו. אי אפשר להשלים משימות
   או לגעת בנקודות, בהגדרות או בחשבון. השליטה נגמרת כשהשיתוף נעצר או בביטול.

   Firestore:
   teams/{t}/sessions/{hostUid}                 - שידור פעיל לקבוצה (+ מי שולט כרגע)
   teams/{t}/sessions/{hostUid}/peers/{viewer}  - offer/answer ו-ICE של כל צופה
   shareRooms/{CODE}                            - שידור עם קוד, לכל משתמשת מחוברת שיודעת את הקוד
   shareRooms/{CODE}/peers/{viewer}             - כנ"ל */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const sp = () => window.__sp;
const toast = (t, ic = "i-users") => sp()?.showToast?.(t, ic);

const RTC_CONFIG = {
  iceServers: [
    {
      urls: [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
      ],
    },
  ],
};
const MAX_VIEWERS = 4;
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const WATCH_KEY = "sp_pending_watch";

// "יעד" של שידור: לקבוצה או לחדר עם קוד
const hostDocRef = (target, uid) =>
  target.kind === "code"
    ? doc(db, "shareRooms", target.code)
    : doc(db, "teams", target.teamId, "sessions", uid);
const peerDocRef = (target, hostUid, viewerUid) =>
  doc(hostDocRef(target, hostUid), "peers", viewerUid);
function genCode() {
  const arr = new Uint32Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
}
const cleanCode = (c) =>
  String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
const BEAT_MS = 20000;
const STALE_MS = 75000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let sessions = {}; // teamId -> { hostUid: data }
let sessionUnsubs = {};
let hosting = null;
let watching = null;
let beatTimer = null;
let lastLiveSig = "";

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const send = (p, obj) => {
  try {
    if (p?.dc?.readyState === "open") p.dc.send(JSON.stringify(obj));
  } catch (_) {}
};

/* ==================== מי משדרת עכשיו ==================== */
function isLive(teamId, uid) {
  const s = sessions[teamId]?.[uid];
  return Boolean(s) && Date.now() - (s.beat || 0) < STALE_MS;
}
function liveList() {
  const out = [];
  Object.entries(sessions).forEach(([t, m]) =>
    Object.keys(m).forEach((u) => isLive(t, u) && out.push(`${t}:${u}`)),
  );
  return out.sort().join(",") + (hosting ? "|host" : "");
}
function emitLive(force = false) {
  const sig = liveList();
  if (!force && sig === lastLiveSig) return;
  lastLiveSig = sig;
  window.dispatchEvent(new Event("sp-live-changed"));
}

function syncSessionListeners() {
  const ids = window.__teams?.ids?.() || [];
  Object.keys(sessionUnsubs).forEach((id) => {
    if (ids.includes(id)) return;
    sessionUnsubs[id]();
    delete sessionUnsubs[id];
    delete sessions[id];
  });
  ids.forEach((id) => {
    if (sessionUnsubs[id]) return;
    sessionUnsubs[id] = onSnapshot(
      collection(db, "teams", id, "sessions"),
      (snap) => {
        sessions[id] = {};
        snap.forEach((d) => (sessions[id][d.id] = d.data()));
        if (watching && watching.teamId === id && !isLive(id, watching.hostUid)) {
          leaveWatch("השידור הסתיים");
        }
        emitLive();
      },
      (err) => console.warn("Sessions listener failed:", err),
    );
  });
}
window.addEventListener("sp-teams-changed", syncSessionListeners);
setInterval(() => emitLive(), 30000);

/* ==================== צד המשדרת ==================== */
const start = (teamId) => startShare({ kind: "team", teamId });
const startByCode = () => startShare({ kind: "code" });

async function startShare(target) {
  const me = auth.currentUser;
  if (!me) return toast("כדי לשתף מסך צריך להתחבר עם Google", "i-lock");
  if (hosting) return toast("את כבר משדרת", "i-users");
  if (watching) leaveWatch();
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return toast(
      "שיתוף מסך עובד במחשב בלבד (Chrome / Edge / Firefox), לא בטלפון",
      "i-lock",
    );
  }
  const who =
    target.kind === "code" ? "מי שתמסרי לה את הקוד" : "חברות הקבוצה";
  const ok = confirm(
    `שיתוף מסך\n\n${who} יראו את מה שתבחרי לשתף. מומלץ לבחור רק את לשונית מתכנן הלימודים ולא את כל המסך.\n\nאפשר לעצור בכל רגע. שליטה במשימות שלך תתאפשר רק אחרי שתאשרי אותה בנפרד.`,
  );
  if (!ok) return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 15 },
      audio: false,
      preferCurrentTab: true,
    });
  } catch (_) {
    return; // ביטלה את הבחירה
  }
  const name = (me.displayName || "חברה").trim().split(/\s/)[0].slice(0, 20);
  let ref = null;
  hosting = {
    target,
    teamId: target.teamId || null,
    uid: me.uid,
    name,
    stream,
    ref,
    peers: new Map(),
    pending: new Set(),
    controlUid: null,
    unsub: null,
  };
  stream.getVideoTracks()[0].addEventListener("ended", () => stopHosting());
  try {
    const base = {
      uid: me.uid,
      name,
      startedAt: Date.now(),
      beat: Date.now(),
      controlUid: null,
      controlName: "",
    };
    if (target.kind === "code") {
      // קוד אקראי; אם במקרה הוא תפוס, הכללים דוחים את הכתיבה ומנסים קוד אחר
      let lastErr = null;
      for (let i = 0; i < 4 && !ref; i++) {
        const code = genCode();
        const r = doc(db, "shareRooms", code);
        try {
          await setDoc(r, { ...base, hostUid: me.uid });
          target.code = code;
          ref = r;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!ref) throw lastErr || new Error("no code");
    } else {
      ref = hostDocRef(target, me.uid);
      await setDoc(ref, base);
    }
    hosting.ref = ref;
  } catch (err) {
    console.warn("Start share failed:", err);
    stream.getTracks().forEach((t) => t.stop());
    hosting = null;
    return toast("לא הצלחנו להתחיל שידור, בדקי שהכללים עודכנו", "i-lock");
  }
  hosting.unsub = onSnapshot(collection(ref, "peers"), (snap) =>
    snap.docChanges().forEach(onPeerChange),
  );
  beatTimer = setInterval(
    () => updateDoc(ref, { beat: Date.now() }).catch(() => {}),
    BEAT_MS,
  );
  renderBar();
  emitLive(true);
  toast(
    target.kind === "code"
      ? `השידור התחיל. הקוד לצפייה: ${target.code}`
      : "השידור התחיל. החברות יכולות להצטרף לצפייה",
    "i-check",
  );
}

function onPeerChange(ch) {
  if (!hosting) return;
  const vUid = ch.doc.id;
  const d = ch.doc.data();
  if (ch.type === "removed") return dropPeer(vUid, false);
  let p = hosting.peers.get(vUid);
  if (!p && d.offer) {
    if (hosting.peers.size >= MAX_VIEWERS) {
      deleteDoc(ch.doc.ref).catch(() => {});
      return;
    }
    p = createHostPeer(vUid, d, ch.doc.ref);
  }
  if (p) applyIce(p, d.viewerIce);
}

function createHostPeer(vUid, data, ref) {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const p = {
    pc,
    ref,
    name: String(data.viewerName || "חברה").slice(0, 20),
    dc: null,
    ice: 0,
    queue: [],
    remoteSet: false,
  };
  hosting.peers.set(vUid, p);
  hosting.stream.getTracks().forEach((t) => pc.addTrack(t, hosting.stream));
  pc.onicecandidate = (e) => {
    if (e.candidate) {
      updateDoc(ref, { hostIce: arrayUnion(JSON.stringify(e.candidate)) }).catch(
        () => {},
      );
    }
  };
  pc.ondatachannel = (e) => {
    p.dc = e.channel;
    p.dc.onmessage = (m) => onHostMessage(vUid, p, m.data);
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed"].includes(pc.connectionState)) dropPeer(vUid);
    else renderBar();
  };
  (async () => {
    await pc.setRemoteDescription(JSON.parse(data.offer));
    p.remoteSet = true;
    p.queue.splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {}));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await updateDoc(ref, { answer: JSON.stringify(pc.localDescription) });
  })().catch((err) => {
    console.warn("Host peer failed:", err);
    dropPeer(vUid);
  });
  renderBar();
  return p;
}

function applyIce(p, list) {
  const arr = Array.isArray(list) ? list : [];
  while (p.ice < arr.length) {
    let c;
    try {
      c = JSON.parse(arr[p.ice]);
    } catch (_) {
      c = null;
    }
    p.ice++;
    if (!c) continue;
    if (p.remoteSet) p.pc.addIceCandidate(c).catch(() => {});
    else p.queue.push(c);
  }
}

function dropPeer(vUid, deleteDocToo = true) {
  if (!hosting) return;
  const p = hosting.peers.get(vUid);
  if (!p) return;
  hosting.peers.delete(vUid);
  hosting.pending.delete(vUid);
  if (hosting.controlUid === vUid) revoke(false);
  try {
    p.pc.close();
  } catch (_) {}
  if (deleteDocToo) deleteDoc(p.ref).catch(() => {});
  renderBar();
}

function onHostMessage(vUid, p, raw) {
  if (!hosting) return;
  let m;
  try {
    m = JSON.parse(raw);
  } catch (_) {
    return;
  }
  if (m.t === "ctl-req") {
    hosting.pending.add(vUid);
    renderBar();
    toast(`${p.name} מבקשת לערוך את המשימות שלך`, "i-bell");
    return;
  }
  // כל פקודה אחרת דורשת שהשליטה אושרה במפורש לצופה הזו
  if (hosting.controlUid !== vUid) return;
  runCommand(p, m);
}

function runCommand(p, m) {
  const r = sp()?.remote;
  if (!r || typeof m.date !== "string" || !DATE_RE.test(m.date)) return;
  const title = typeof m.title === "string" ? m.title.trim().slice(0, 80) : "";
  const id = typeof m.id === "string" ? m.id.slice(0, 60) : "";
  switch (m.t) {
    case "list":
      break;
    case "add":
      if (!title) return;
      r.add(m.date, title, p.name);
      toast(`${p.name} הוסיפה משימה: ${title}`, "i-users");
      break;
    case "rename":
      if (!title || !id || !r.rename(m.date, id, title)) return;
      toast(`${p.name} שינתה שם של משימה: ${title}`, "i-users");
      break;
    case "remove":
      if (!id) return;
      if (!r.remove(m.date, id)) {
        send(p, { t: "error", msg: "אי אפשר למחוק משימה שהושלמה" });
        return;
      }
      toast(`${p.name} מחקה משימה`, "i-users");
      break;
    default:
      return;
  }
  send(p, { t: "tasks", date: m.date, tasks: r.list(m.date) });
}

async function grant(vUid) {
  if (!hosting) return;
  const p = hosting.peers.get(vUid);
  if (!p) return;
  if (hosting.controlUid && hosting.controlUid !== vUid) await revoke();
  hosting.controlUid = vUid;
  hosting.pending.delete(vUid);
  updateDoc(hosting.ref, { controlUid: vUid, controlName: p.name }).catch(
    () => {},
  );
  send(p, { t: "ctl-grant" });
  renderBar();
}
async function revoke(notify = true) {
  if (!hosting || !hosting.controlUid) return;
  const p = hosting.peers.get(hosting.controlUid);
  hosting.controlUid = null;
  if (notify && p) send(p, { t: "ctl-revoke" });
  updateDoc(hosting.ref, { controlUid: null, controlName: "" }).catch(() => {});
  renderBar();
}
function deny(vUid) {
  if (!hosting) return;
  hosting.pending.delete(vUid);
  send(hosting.peers.get(vUid), { t: "ctl-deny" });
  renderBar();
}

async function stopHosting() {
  if (!hosting) return;
  const h = hosting;
  hosting = null;
  clearInterval(beatTimer);
  h.unsub?.();
  const dels = [];
  h.peers.forEach((p) => {
    send(p, { t: "bye" });
    try {
      p.pc.close();
    } catch (_) {}
    dels.push(deleteDoc(p.ref).catch(() => {}));
  });
  h.stream.getTracks().forEach((t) => t.stop());
  // מוחקים גם בקשות צפייה שלא התחברו, לפני שמוחקים את החדר עצמו
  try {
    if (!h.ref) throw 0;
    const rest = await getDocs(collection(h.ref, "peers"));
    rest.forEach((d) => dels.push(deleteDoc(d.ref).catch(() => {})));
  } catch (_) {}
  await Promise.all(dels);
  if (h.ref) await deleteDoc(h.ref).catch(() => {});
  renderBar();
  emitLive(true);
}

/* ---- סרגל סטטוס למשדרת: תמיד גלוי כל עוד משדרים ---- */
function ensureBar() {
  let bar = $("liveBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "liveBar";
    bar.className = "live-bar hidden";
    document.body.appendChild(bar);
    bar.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.act === "stop") stopHosting();
      if (b.dataset.act === "grant") grant(b.dataset.uid);
      if (b.dataset.act === "deny") deny(b.dataset.uid);
      if (b.dataset.act === "revoke") revoke();
      if (b.dataset.act === "copy" && hosting?.target.code) {
        const link = `${location.origin}${location.pathname}?watch=${hosting.target.code}`;
        navigator.clipboard?.writeText(link).then(
          () => toast("הקישור הועתק", "i-check"),
          () => window.prompt("העתיקי את הקישור:", link),
        );
      }
    });
  }
  return bar;
}
function renderBar() {
  const bar = ensureBar();
  if (!hosting) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  const viewers = [...hosting.peers.values()].map((p) => esc(p.name));
  const controller = hosting.controlUid
    ? hosting.peers.get(hosting.controlUid)
    : null;
  bar.classList.remove("hidden");
  const code = hosting.target.kind === "code" ? hosting.target.code : "";
  bar.innerHTML = `
    <div class="live-bar-row">
      <span class="live-dot"></span>
      <b>${code ? "את משדרת את המסך" : "את משדרת את המסך לקבוצה"}</b>
      ${code ? `<span class="live-code" dir="ltr">${esc(code)}</span><button class="btn btn-ghost btn-sm" data-act="copy">העתקת קישור</button>` : ""}
      <span class="subtitle">${viewers.length ? `צופות: ${viewers.join(", ")}` : "אין צופות כרגע"}</span>
      <button class="btn btn-ghost btn-sm" data-act="stop">עצירת שיתוף</button>
    </div>
    ${[...hosting.pending]
      .map((u) => {
        const p = hosting.peers.get(u);
        return p
          ? `<div class="live-bar-row live-req"><span>${esc(p.name)} מבקשת לערוך את המשימות שלך (הוספה, שינוי שם ומחיקה בלבד)</span>
          <button class="btn btn-dark btn-sm" data-act="grant" data-uid="${esc(u)}">אישור</button>
          <button class="btn btn-ghost btn-sm" data-act="deny" data-uid="${esc(u)}">דחייה</button></div>`
          : "";
      })
      .join("")}
    ${
      controller
        ? `<div class="live-bar-row live-control-on"><span><b>${esc(controller.name)}</b> שולטת כעת במשימות שלך</span>
      <button class="btn btn-ghost btn-sm" data-act="revoke">ביטול שליטה</button></div>`
        : ""
    }`;
}

/* ==================== צד הצופה ==================== */
function ensurePanel() {
  let panel = $("livePanel");
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "livePanel";
  panel.className = "live-panel hidden";
  panel.innerHTML = `
    <div class="live-head">
      <b id="liveTitle"></b>
      <span class="live-actions">
        <button class="btn btn-ghost btn-sm" id="liveCtlBtn">בקשת שליטה</button>
        <button class="btn btn-ghost btn-sm" id="liveFull">מסך מלא</button>
        <button class="btn btn-dark btn-sm" id="liveClose">יציאה</button>
      </span>
    </div>
    <div class="live-stage"><video id="liveVideo" autoplay playsinline muted></video>
      <p class="subtitle" id="liveWait">מתחברת לשידור…</p></div>
    <div class="live-ctl hidden" id="liveCtl">
      <div class="live-ctl-top">
        <input type="date" id="liveDate" class="event-field" />
        <span class="subtitle">אפשר להוסיף, לשנות שם ולמחוק משימות שלא הושלמו</span>
      </div>
      <ul id="liveTasks"></ul>
      <form id="liveAddForm" class="team-form">
        <input class="team-input" id="liveAddInput" maxlength="80" placeholder="משימה חדשה" autocomplete="off" />
        <button class="btn btn-dark btn-sm">הוספה</button>
      </form>
    </div>`;
  document.body.appendChild(panel);

  $("liveClose").addEventListener("click", () => leaveWatch());
  $("liveFull").addEventListener("click", () =>
    $("liveVideo").requestFullscreen?.(),
  );
  $("liveCtlBtn").addEventListener("click", () => {
    if (!watching || watching.control || watching.requested) return;
    watching.requested = true;
    send(watching, { t: "ctl-req" });
    updateWatchUI();
  });
  $("liveDate").addEventListener("change", () => {
    if (!watching || !DATE_RE.test($("liveDate").value)) return;
    watching.date = $("liveDate").value;
    watching.tasks = [];
    renderTasks();
    send(watching, { t: "list", date: watching.date });
  });
  $("liveAddForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("liveAddInput").value.trim();
    if (!v || !watching?.control) return;
    send(watching, { t: "add", date: watching.date, title: v });
    $("liveAddInput").value = "";
  });
  $("liveTasks").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    const li = e.target.closest("li");
    if (!b || !li || !watching?.control) return;
    const id = li.dataset.id;
    if (b.dataset.act === "ren") {
      const t = watching.tasks.find((x) => x.id === id);
      const v = window.prompt("שם חדש למשימה", t?.title || "");
      if (v && v.trim()) {
        send(watching, { t: "rename", date: watching.date, id, title: v.trim() });
      }
    }
    if (b.dataset.act === "del") {
      send(watching, { t: "remove", date: watching.date, id });
    }
  });
  return panel;
}

const watch = (teamId, hostUid, hostName) => {
  if (!isLive(teamId, hostUid)) return toast("השידור כבר לא פעיל", "i-lock");
  return watchTarget({ kind: "team", teamId }, hostUid, hostName);
};

async function watchByCode(raw) {
  const me = auth.currentUser;
  if (!me) {
    localStorage.setItem(WATCH_KEY, cleanCode(raw));
    return toast("כדי לצפות צריך להתחבר עם Google", "i-lock");
  }
  const code = cleanCode(raw);
  if (code.length < 6) return toast("הקוד צריך להיות 6 תווים", "i-lock");
  try {
    const snap = await getDoc(doc(db, "shareRooms", code));
    const d = snap.data();
    if (!snap.exists() || Date.now() - (d.beat || 0) > STALE_MS) {
      return toast("לא נמצא שידור פעיל עם הקוד הזה", "i-lock");
    }
    if (d.hostUid === me.uid) return toast("זה השידור שלך", "i-lock");
    return watchTarget({ kind: "code", code }, d.hostUid, d.name);
  } catch (err) {
    console.warn("Watch by code failed:", err);
    toast("לא הצלחנו לבדוק את הקוד. ודאי שכללי Firestore עודכנו", "i-lock");
  }
}

async function watchTarget(target, hostUid, hostName) {
  const me = auth.currentUser;
  if (!me) return;
  if (hosting) return toast("עצרי קודם את השיתוף שלך", "i-lock");
  if (watching) leaveWatch();
  const teamId = target.teamId || null;
  const panel = ensurePanel();
  const ref = peerDocRef(target, hostUid, me.uid);
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const w = {
    target,
    teamId,
    hostUid,
    roomUnsub: null,
    hostName: hostName || "חברה",
    pc,
    ref,
    dc: pc.createDataChannel("ctl"),
    ice: 0,
    queue: [],
    remoteSet: false,
    docReady: false,
    iceBuf: [],
    control: false,
    requested: false,
    date: todayKey(),
    tasks: [],
    unsub: null,
    timer: null,
  };
  watching = w;
  w.dc.onmessage = (m) => onViewerMessage(m.data);
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.ontrack = (e) => {
    $("liveVideo").srcObject = e.streams[0];
    $("liveWait").classList.add("hidden");
    clearTimeout(w.timer);
  };
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const s = JSON.stringify(e.candidate);
    if (w.docReady) updateDoc(ref, { viewerIce: arrayUnion(s) }).catch(() => {});
    else w.iceBuf.push(s);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") {
      leaveWatch("החיבור נכשל (ייתכן שהרשת חוסמת חיבור ישיר)");
    }
  };
  $("liveTitle").textContent = `משדרת: ${w.hostName}`;
  $("liveDate").value = w.date;
  $("liveVideo").srcObject = null;
  $("liveWait").classList.remove("hidden");
  panel.classList.remove("hidden");
  updateWatchUI();
  w.timer = setTimeout(() => {
    if (watching === w) leaveWatch("לא הצלחנו להתחבר לשידור");
  }, 25000);
  if (target.kind === "code") {
    // בשידור עם קוד אין רשימת קבוצה, אז עוקבות ישירות אחרי החדר
    w.roomUnsub = onSnapshot(
      hostDocRef(target),
      (s) => {
        if (watching === w && !s.exists()) leaveWatch("השידור הסתיים");
      },
      () => {},
    );
  }
  try {
    await deleteDoc(ref).catch(() => {});
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await setDoc(ref, {
      viewerName: (me.displayName || "חברה").trim().split(/\s/)[0].slice(0, 20),
      offer: JSON.stringify(pc.localDescription),
      viewerIce: [],
      hostIce: [],
      createdAt: Date.now(),
    });
    w.docReady = true;
    if (w.iceBuf.length) {
      updateDoc(ref, { viewerIce: arrayUnion(...w.iceBuf) }).catch(() => {});
      w.iceBuf = [];
    }
    w.unsub = onSnapshot(ref, (snap) => {
      if (watching !== w) return;
      const d = snap.data();
      if (!d) return leaveWatch("השידור הסתיים");
      if (d.answer && !w.remoteSet) {
        w.remoteSet = true;
        pc.setRemoteDescription(JSON.parse(d.answer))
          .then(() =>
            w.queue.splice(0).forEach((c) => pc.addIceCandidate(c).catch(() => {})),
          )
          .catch((err) => console.warn("setRemote failed:", err));
      }
      const arr = Array.isArray(d.hostIce) ? d.hostIce : [];
      while (w.ice < arr.length) {
        let c;
        try {
          c = JSON.parse(arr[w.ice]);
        } catch (_) {
          c = null;
        }
        w.ice++;
        if (!c) continue;
        if (w.remoteSet && pc.remoteDescription) {
          pc.addIceCandidate(c).catch(() => {});
        } else w.queue.push(c);
      }
    });
  } catch (err) {
    console.warn("Watch failed:", err);
    leaveWatch("לא הצלחנו להתחבר לשידור, בדקי שהכללים עודכנו");
  }
}

function onViewerMessage(raw) {
  if (!watching) return;
  let m;
  try {
    m = JSON.parse(raw);
  } catch (_) {
    return;
  }
  switch (m.t) {
    case "ctl-grant":
      watching.control = true;
      watching.requested = false;
      toast("קיבלת אישור לערוך את המשימות", "i-check");
      send(watching, { t: "list", date: watching.date });
      break;
    case "ctl-revoke":
      watching.control = false;
      watching.requested = false;
      toast("השליטה בוטלה", "i-lock");
      break;
    case "ctl-deny":
      watching.requested = false;
      toast("הבקשה לשליטה נדחתה", "i-lock");
      break;
    case "tasks":
      if (m.date === watching.date && Array.isArray(m.tasks)) {
        watching.tasks = m.tasks;
        renderTasks();
      }
      break;
    case "error":
      toast(String(m.msg || "הפעולה נכשלה"), "i-lock");
      break;
    case "bye":
      leaveWatch("השידור הסתיים");
      return;
  }
  updateWatchUI();
}

function updateWatchUI() {
  const w = watching;
  if (!w) return;
  const btn = $("liveCtlBtn");
  btn.disabled = w.control || w.requested;
  btn.textContent = w.control
    ? "שליטה פעילה"
    : w.requested
      ? "ממתינה לאישור…"
      : "בקשת שליטה";
  $("liveCtl").classList.toggle("hidden", !w.control);
  if (w.control) renderTasks();
}

function renderTasks() {
  const ul = $("liveTasks");
  if (!ul || !watching) return;
  ul.innerHTML = watching.tasks.length
    ? watching.tasks
        .map(
          (t) => `<li data-id="${esc(t.id)}"><span class="${t.done ? "live-done" : ""}">${esc(t.title)}</span>
        <button class="btn btn-ghost btn-sm" data-act="ren">שינוי שם</button>
        ${t.done ? "" : '<button class="btn btn-ghost btn-sm btn-danger-text" data-act="del">מחיקה</button>'}</li>`,
        )
        .join("")
    : '<li class="subtitle">אין משימות ביום הזה.</li>';
}

function leaveWatch(message) {
  const w = watching;
  if (!w) return;
  watching = null;
  clearTimeout(w.timer);
  w.unsub?.();
  w.roomUnsub?.();
  try {
    w.pc.close();
  } catch (_) {}
  deleteDoc(w.ref).catch(() => {});
  $("livePanel")?.classList.add("hidden");
  if ($("liveVideo")) $("liveVideo").srcObject = null;
  if (message) toast(message, "i-lock");
}

/* ==================== חיבור לשאר האפליקציה ==================== */
/* ==================== שיתוף מסך בקוד (בלי קבוצה) ==================== */
function renderCodeShare() {
  const root = $("codeShareRoot");
  if (!root) return;
  const me = auth.currentUser;
  const code = hosting?.target.kind === "code" ? hosting.target.code : "";
  root.innerHTML = `<section class="panel team-box code-share" aria-labelledby="codeShareTitle">
    <h3 id="codeShareTitle"><svg class="ic"><use href="#i-screen"/></svg> שיתוף מסך בקוד</h3>
    <p class="subtitle">ללמוד יחד גם עם מי שלא בקבוצה: משתפות מסך ומקבלות קוד בן 6 תווים, והשנייה מקלידה אותו כדי לצפות.</p>
    ${
      !me
        ? '<p class="subtitle">צריך להתחבר עם Google כדי לשתף או לצפות.</p>'
        : `<div class="code-share-grid">
      <div class="code-share-box">
        <b>לשתף את המסך שלי</b>
        ${
          code
            ? `<div class="code-big" dir="ltr" aria-label="קוד השידור">${esc(code)}</div>
               <div class="team-form"><button class="btn btn-ghost btn-sm" id="btnCodeCopy">העתקת קוד</button>
               <button class="btn btn-ghost btn-sm" id="btnCodeStop">עצירת שיתוף</button></div>`
            : hosting
              ? '<p class="subtitle">את כבר משדרת לקבוצה. עצרי את השידור כדי לשתף בקוד.</p>'
              : '<div class="team-form"><button class="btn btn-dark" id="btnCodeStart"><svg class="ic"><use href="#i-screen"/></svg> התחלת שיתוף וקבלת קוד</button></div>'
        }
      </div>
      <div class="code-share-box">
        <b>לצפות עם קוד</b>
        <form class="team-form" id="codeWatchForm">
          <input class="team-input team-code-input" id="codeWatchInput" maxlength="8" placeholder="קוד" dir="ltr" autocomplete="off" aria-label="קוד שידור" />
          <button class="btn btn-dark" type="submit">צפייה</button>
        </form>
      </div>
    </div>`
    }
  </section>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("#btnCodeStart, #btnCodeStop, #btnCodeCopy");
  if (!b) return;
  if (b.id === "btnCodeStart") startByCode();
  if (b.id === "btnCodeStop") stopHosting();
  if (b.id === "btnCodeCopy" && hosting?.target.code) {
    navigator.clipboard?.writeText(hosting.target.code).then(
      () => toast("הקוד הועתק", "i-check"),
      () => window.prompt("הקוד:", hosting.target.code),
    );
  }
});
document.addEventListener("submit", (e) => {
  if (e.target?.id !== "codeWatchForm") return;
  e.preventDefault();
  watchByCode($("codeWatchInput").value);
});
window.addEventListener("sp-live-changed", renderCodeShare);
window.addEventListener("sp-view-teams", renderCodeShare);

// קישור ?watch=CODE
(() => {
  const c = new URLSearchParams(location.search).get("watch");
  if (!c) return;
  localStorage.setItem(WATCH_KEY, cleanCode(c));
  const url = new URL(location.href);
  url.searchParams.delete("watch");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
})();

window.__live = {
  start,
  startByCode,
  watchByCode,
  watch,
  isLive,
  liveList,
  isHosting: () => Boolean(hosting),
};

onAuthStateChanged(auth, (u) => {
  renderCodeShare();
  if (!u) {
    stopHosting();
    leaveWatch();
    return;
  }
  const pending = localStorage.getItem(WATCH_KEY);
  if (pending) {
    localStorage.removeItem(WATCH_KEY);
    setTimeout(() => {
      $("btnViewTeams")?.click();
      watchByCode(pending);
    }, 1200);
  }
});
window.addEventListener("pagehide", () => {
  stopHosting();
  leaveWatch();
});
