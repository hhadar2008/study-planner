/* התראות Push למתכנן הלימודים (Cloud Functions, דור 2).
   שולח רק למי שהפעילה "התראות גם כשהאפליקציה סגורה" בהגדרות,
   ומכבד את ההעדפות שלה (users/{uid}.pushPrefs). */

const { onDocumentCreated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { setGlobalOptions, logger } = require("firebase-functions/v2");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();
setGlobalOptions({ region: "europe-west1", maxInstances: 5 });

const TZ = "Asia/Jerusalem";
const APP_URL = "./index.html";
// כשהמשתמשת סוגרת את האפליקציה בזמן שטיימר פעיל, ה-heartbeat נפסק.
// משאירים את מצב הלמידה בתוקף עד ארבע שעות לכל היותר, כדי להשתיק Push
// ולצבור הודעות גם כשהדפדפן סגור. פתיחה מחדש/עצירת הטיימר מאפסות את המצב.

/* ---------- עזרים ---------- */
async function tokensOf(uid) {
  const snap = await db.collection("users").doc(uid).collection("tokens").get();
  return snap.docs.map((d) => d.id);
}

async function prefsOf(uid) {
  const s = await db.collection("users").doc(uid).get();
  return (s.exists && s.data().pushPrefs) || {};
}

/** kind: inbox | chat | room | events */
async function sendToUser(uid, kind, { title, body, tag, url = APP_URL }) {
  const prefs = await prefsOf(uid);
  if (prefs.on === false || prefs[kind] === false) return 0;
  const tokens = await tokensOf(uid);
  if (!tokens.length) return 0;
  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    data: { title: String(title).slice(0, 80), body: String(body).slice(0, 240), tag: tag || kind, url },
    webpush: { headers: { Urgency: "high", TTL: "86400" } },
  });
  // ניקוי מכשירים שכבר לא רשומים
  const dead = [];
  res.responses.forEach((r, i) => {
    const code = r.error?.code || "";
    if (code.includes("registration-token-not-registered") || code.includes("invalid-argument")) dead.push(tokens[i]);
  });
  await Promise.all(dead.map((t) => db.collection("users").doc(uid).collection("tokens").doc(t).delete()));
  return res.successCount;
}

const isStudying = (m) =>
  Boolean(m && m.studyingSince)
  && Number(m.studyBeat) > 0
  && Date.now() - Number(m.studyBeat) < 4 * 60 * 60 * 1000;

function dateKeyIL(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function addDaysKey(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
// תאריך עברי של YYYY-MM-DD, דרך הלוח המובנה של Node
const hebFmt = new Intl.DateTimeFormat("en-u-ca-hebrew", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function hebParts(key) {
  const p = Object.fromEntries(hebFmt.formatToParts(new Date(`${key}T12:00:00Z`)).map((x) => [x.type, x.value]));
  return { d: Number(p.day), m: p.month, leap: (7 * Number(p.year) + 1) % 19 < 7 };
}
// אותם כללים כמו anniversary ב-hebdate.js
function occursHebrew(date, key) {
  const a = hebParts(date);
  const b = hebParts(key);
  let m = a.m;
  if (/^Adar/.test(m)) m = !b.leap ? "Adar" : !a.leap ? "Adar II" : m;
  if (a.d === b.d && m === b.m) return true;
  if (a.d !== 30 || b.d !== 1) return false; // ל׳ בחודש חסר: חל בא׳ בחודש הבא
  const y = hebParts(addDaysKey(key, -1));
  return y.d === 29 && y.m === m;
}
function occursOn(ev, key) {
  if (!ev || !ev.date) return false;
  if (ev.date === key) return true;
  if (ev.repeat === "hebrew") return key > ev.date && occursHebrew(ev.date, key);
  if (ev.repeat !== "yearly") return false;
  return ev.date.slice(5) === key.slice(5) && key > ev.date;
}

// Push notifications are plain text: remove Markdown markers before sending.
function plainTextForNotification(value) {
  return String(value ?? "")
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, "").replace(/```$/, ""))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^\s*\d+[.)]\s+/gm, "• ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- 1. הודעה אישית / בונוס מהניהול ---------- */
exports.onInboxItem = onDocumentCreated("users/{uid}/inbox/{itemId}", async (event) => {
  const { uid, itemId } = event.params;
  if (itemId.startsWith("ann_") || itemId.startsWith("wk_")) return; // נוצרו במכשיר עצמו
  const d = event.data?.data() || {};
  if (d.type === "bonus") {
    const amt = Number(d.amount) || 0;
    await sendToUser(uid, "inbox", {
      title: amt > 0 ? "קיבלת בונוס נקודות 🎁" : "עדכון נקודות",
      body: `${amt > 0 ? "+" : ""}${amt} נקודות${d.reason ? ` · ${d.reason}` : ""}`,
      tag: "inbox",
    });
  } else if (d.type === "badge") {
    await sendToUser(uid, "inbox", { title: "אייקון חדש לפרופיל", body: `${d.icon || "⭐"} ${d.text || ""}`.trim(), tag: "inbox" });
  } else if (d.type === "message") {
    await sendToUser(uid, "inbox", { title: "הודעה אישית מהניהול", body: plainTextForNotification(d.text || ""), tag: "inbox" });
  }
});

/* ---------- 2. הודעה גלובלית חדשה ---------- */
exports.onAnnouncement = onDocumentWritten("settings/announcement", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  const active = Boolean(after.active ?? after.enabled);
  if (!active || !after.id || after.id === before.id) return;
  const title = String(after.title || "הודעת מערכת").trim().slice(0, 80);
  const text = plainTextForNotification(after.text || after.message || "");
  const snap = await db.collectionGroup("tokens").get();
  const uids = [...new Set(snap.docs.map((d) => d.ref.parent.parent.id))];
  for (const uid of uids) {
    await sendToUser(uid, "inbox", { title, body: text, tag: "announcement" }).catch((e) =>
      logger.warn("announce failed", uid, e.message),
    );
  }
});

/* ---------- 3. צ'אט הקבוצה ---------- */
exports.onChatMessage = onDocumentCreated("teams/{teamId}/chat/{msgId}", async (event) => {
  const { teamId } = event.params;
  const m = event.data?.data() || {};
  const [team, members] = await Promise.all([
    db.collection("teams").doc(teamId).get(),
    db.collection("teams").doc(teamId).collection("members").get(),
  ]);
  const teamName = team.exists ? team.data().name : "הקבוצה";
  await Promise.all(
    members.docs
      .filter((d) => d.id !== m.uid)
      .map(async (d) => {
        // "לא להפריע": לא שולחים Push בזמן למידה. במקום זאת צוברים
        // מונה ב-users/{uid}, כך שהסיכום יוצג גם אם ההודעות הגיעו כשהאפליקציה סגורה.
        if (isStudying(d.data())) {
          const p = await prefsOf(d.id);
          if (p.dnd !== false) {
            await db.collection("users").doc(d.id).set({
              dndPendingChat: admin.firestore.FieldValue.increment(1),
              dndPendingChatUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
            return;
          }
        }
        await sendToUser(d.id, "chat", {
          title: `${m.name || "חברה"} · ${teamName}`,
          body: m.text || "",
          tag: "chat-" + teamId,
        });
      }),
  );
});

/* ---------- 4. נפתח חדר לימוד משותף ---------- */
exports.onStudyRoom = onDocumentWritten("teams/{teamId}/room/timer", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data();
  if (!after || after.startedAt === before.startedAt || after.endsAt <= Date.now()) return;
  const { teamId } = event.params;
  const [team, members] = await Promise.all([
    db.collection("teams").doc(teamId).get(),
    db.collection("teams").doc(teamId).collection("members").get(),
  ]);
  const teamName = team.exists ? team.data().name : "הקבוצה";
  await Promise.all(
    members.docs
      .filter((d) => d.id !== after.byUid && !isStudying(d.data()))
      .map((d) =>
        sendToUser(d.id, "room", {
          title: "חדר לימוד משותף 📚",
          body: `${after.byName || "חברה"} התחילה סשן של ${after.minutes} דקות ב${teamName}. הצטרפי!`,
          tag: "room-" + teamId,
        }),
      ),
  );
});

/* ---------- 5. תזכורות בוקר לאירועים ולמבחנים ---------- */
exports.morningReminders = onSchedule({ schedule: "every day 07:30", timeZone: TZ }, async () => {
  const today = dateKeyIL();
  const snap = await db.collectionGroup("tokens").get();
  const uids = [...new Set(snap.docs.map((d) => d.ref.parent.parent.id))];
  for (const uid of uids) {
    try {
      const u = await db.collection("users").doc(uid).get();
      const events = (u.exists && Array.isArray(u.data().events) && u.data().events) || [];
      const lines = [];
      events.forEach((ev) => {
        const remind = Number(ev.remind) || 0;
        if (occursOn(ev, today)) lines.push(`היום: ${ev.title}`);
        else if (remind > 0 && occursOn(ev, addDaysKey(today, remind))) {
          lines.push(remind === 1 ? `מחר: ${ev.title}` : `בעוד ${remind} ימים: ${ev.title}`);
        }
      });
      if (lines.length) {
        await sendToUser(uid, "events", { title: "תזכורת מהמתכנן", body: lines.slice(0, 4).join(" · "), tag: "events" });
      }
    } catch (e) {
      logger.warn("reminder failed", uid, e.message);
    }
  }
});

/* ---------- עוזר AI (ראו functions/ai.js) ---------- */
exports.aiAssist = require("./ai").aiAssist;
exports.aiKeysAdmin = require("./ai").aiKeysAdmin; // ניהול מפתחות Gemini (לוח הבקרה)


/* ---------- סנכרון משתמשות מ-Authentication למסד (למנהלת בלבד) ----------
   משתמשת שנרשמה באימייל ולא נוצר לה מסמך users (למשל כשהרשת נפלה באותו רגע)
   לא הופיעה בלוח הבקרה. הפונקציה עוברת על כל החשבונות ומשלימה את החסר. */
const SYNC_ADMIN_UIDS = ["Nki2VD3YWQROSr1RPFKLIWvgk7H3", "kAdIgbvdAQYXDERGaOagPOZTLTu1"]; // כמו isAdmin() ב-firestore.rules
exports.syncUsersFromAuth = onCall({ region: "europe-west1", timeoutSeconds: 180, memory: "256MiB" }, async (req) => {
  if (!req.auth || !SYNC_ADMIN_UIDS.includes(req.auth.uid)) {
    throw new HttpsError("permission-denied", "פעולה למנהלת בלבד");
  }
  const db = admin.firestore();
  let created = 0, filled = 0, total = 0, pageToken;
  do {
    const page = await admin.auth().listUsers(1000, pageToken);
    pageToken = page.pageToken;
    const refs = page.users.map((u) => db.collection("users").doc(u.uid));
    const snaps = refs.length ? await db.getAll(...refs) : [];
    let batch = db.batch(), n = 0;
    page.users.forEach((u, i) => {
      total++;
      const snap = snaps[i];
      const provider = u.providerData?.[0]?.providerId || "";
      const authProvider = provider === "password" ? "password" : provider;
      if (!snap.exists) {
        batch.set(refs[i], {
          name: u.displayName || "",
          email: u.email || "",
          photoURL: u.photoURL || "",
          authProvider,
          createdAt: u.metadata?.creationTime ? new Date(u.metadata.creationTime) : admin.firestore.FieldValue.serverTimestamp(),
          lastSeen: u.metadata?.lastSignInTime ? new Date(u.metadata.lastSignInTime) : admin.firestore.FieldValue.serverTimestamp(),
          source: "auth-sync",
        });
        created++; n++;
      } else {
        const d = snap.data() || {};
        const patch = {};
        if (!d.email && u.email) patch.email = u.email;
        if (!d.name && u.displayName) patch.name = u.displayName;
        if (!d.authProvider && authProvider) patch.authProvider = authProvider;
        if (!d.lastSeen && u.metadata?.lastSignInTime) patch.lastSeen = new Date(u.metadata.lastSignInTime);
        if (Object.keys(patch).length) { batch.set(refs[i], patch, { merge: true }); filled++; n++; }
      }
      if (n >= 400) { batch.commit(); batch = db.batch(); n = 0; }
    });
    if (n) await batch.commit();
  } while (pageToken);
  return { ok: true, total, created, filled };
});
