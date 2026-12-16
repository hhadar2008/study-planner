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


/* ---------- 6. תזכורת בערב לשיעורי בית של מחר ---------- */
exports.homeworkTomorrowReminders = onSchedule({ schedule: "every day 19:00", timeZone: TZ }, async () => {
  const tomorrow = addDaysKey(dateKeyIL(), 1);
  const daysSnap = await db.collectionGroup("days").get();
  const byUser = new Map();

  daysSnap.forEach((dayDoc) => {
    const userDoc = dayDoc.ref.parent.parent;
    if (!userDoc) return;
    const uid = userDoc.id;
    (dayDoc.data().tasks || []).forEach((task) => {
      const hw = task?.hw;
      if (!hw?.id || !hw?.team || hw.date !== tomorrow) return;
      const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
      const progress = subtasks.length
        ? Math.round((subtasks.filter((s) => s.done).length / subtasks.length) * 100)
        : task.done ? 100 : 0;
      if (progress >= 100) return;

      if (!byUser.has(uid)) byUser.set(uid, new Map());
      const key = `${hw.team}/${hw.id}`;
      if (!byUser.get(uid).has(key)) {
        byUser.get(uid).set(key, {
          team: hw.team,
          id: hw.id,
          title: String(task.title || "שיעורי בית").slice(0, 100),
        });
      }
    });
  });

  for (const [uid, homework] of byUser) {
    try {
      // מאמתים מול הפורום עצמו כדי לא להזכיר משימה שכבר הושלמה/נמחקה במכשיר אחר.
      const liveItems = await Promise.all([...homework.values()].map(async (item) => {
        const ref = db.collection("teams").doc(item.team).collection("homework").doc(item.id);
        const snap = await ref.get();
        if (!snap.exists) return null;
        if ((snap.data().doneBy || []).includes(uid)) return null;
        return item.title;
      }));
      const titles = [...new Set(liveItems.filter(Boolean))];
      if (!titles.length) continue;

      const shown = titles.slice(0, 3);
      const more = titles.length > shown.length ? ` ועוד ${titles.length - shown.length}` : "";
      await sendToUser(uid, "events", {
        title: "תזכורת לשיעורי הבית למחר 📚",
        body: `מחר צריך להכין את שיעורי הבית: ${shown.join(" · ")}${more}`,
        tag: `homework-${tomorrow}`,
      });
    } catch (e) {
      logger.warn("homework reminder failed", uid, e.message);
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

  let created = 0;
  let filled = 0;
  let total = 0;
  let pageToken;

  do {
    const page = await admin.auth().listUsers(1000, pageToken);
    pageToken = page.pageToken;

    // כל batch נשאר מתחת למגבלת Firestore, וכל commit ממתין לסיום לפני המעבר לבא.
    for (let start = 0; start < page.users.length; start += 400) {
      const group = page.users.slice(start, start + 400);
      const refs = group.map((u) => db.collection("users").doc(u.uid));
      const snaps = refs.length ? await db.getAll(...refs) : [];
      const batch = db.batch();
      let writes = 0;

      for (let i = 0; i < group.length; i++) {
        const authUser = group[i];
        const ref = refs[i];
        const snap = snaps[i];
        total++;

        const providerIds = (authUser.providerData || []).map((p) => p.providerId);
        const authProvider = providerIds.includes("password")
          ? "password"
          : providerIds[0] || "";

        if (!snap.exists) {
          batch.set(ref, {
            name: authUser.displayName || "",
            email: authUser.email || "",
            photoURL: authUser.photoURL || "",
            authProvider,
            createdAt: authUser.metadata?.creationTime
              ? new Date(authUser.metadata.creationTime)
              : admin.firestore.FieldValue.serverTimestamp(),
            lastSeen: authUser.metadata?.lastSignInTime
              ? new Date(authUser.metadata.lastSignInTime)
              : admin.firestore.FieldValue.serverTimestamp(),
            source: "auth-sync",
          });
          created++;
          writes++;
          continue;
        }

        const old = snap.data() || {};
        const patch = {};
        if (authUser.email && old.email !== authUser.email) patch.email = authUser.email;
        if (!old.name && authUser.displayName) patch.name = authUser.displayName;
        if (!old.photoURL && authUser.photoURL) patch.photoURL = authUser.photoURL;
        if (authProvider && old.authProvider !== authProvider) patch.authProvider = authProvider;
        if (authUser.metadata?.lastSignInTime) {
          patch.lastSeen = new Date(authUser.metadata.lastSignInTime);
        }

        if (Object.keys(patch).length) {
          batch.set(ref, patch, { merge: true });
          filled++;
          writes++;
        }
      }

      if (writes) await batch.commit();
    }
  } while (pageToken);

  return { ok: true, total, created, filled };
});
