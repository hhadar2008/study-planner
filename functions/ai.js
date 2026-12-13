/* ==================== עוזר AI למתכנן הלימודים ====================
   פונקציה אחת מסוג Callable: aiAssist.
   - רק למשתמשות מחוברות, ורק כשהמנהלת הפעילה את העוזר (settings/ai.enabled).
   - מכסה יומית לכל משתמשת (settings/ai.dailyLimit, ברירת מחדל 30), נספרת ב-aiUsage/{uid}.
   - מפתח ה-API נשמר כסוד בשרת ולא מגיע לדפדפן אף פעם.

   הגדרה חד-פעמית (מתוך תיקיית הפרויקט):
     firebase functions:secrets:set AI_API_KEY
   ספק ומודל (לא חובה), בקובץ functions/.env:
     AI_PROVIDER=gemini            (או anthropic)
     AI_MODEL=gemini-3.5-flash-lite (ריק = ברירת המחדל של הספק)
*/

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const { logger } = require("firebase-functions/v2");
const admin = require("firebase-admin");

const AI_API_KEY = defineSecret("AI_API_KEY");
const AI_PROVIDER = defineString("AI_PROVIDER", { default: "gemini" });
const AI_MODEL = defineString("AI_MODEL", { default: "" });

const DEFAULT_MODELS = { gemini: "gemini-3.5-flash-lite", anthropic: "claude-haiku-5-5" };
const TZ = "Asia/Jerusalem";
const db = () => admin.firestore();

/* ---------- הנחיות קבועות לעוזר ---------- */
const SYSTEM = `את "עוזרת הלמידה" של אתר מתכנן הלימודים, אתר לתלמידות.
כללים:
- כותבת בעברית, בפנייה בלשון נקבה, בשפה נקייה, מכבדת וחמה, בלי סלנג גס.
- התוכן מתאים לציבור שומר תורה ומצוות: צנוע, ללא תכנים לא ראויים, ללא התייחסות לתרבות חילונית לא רלוונטית.
- עוזרת רק בנושאי לימוד, ארגון זמן, משימות והתמדה. אם שואלים על משהו אחר, מחזירה בעדינות לנושא הלימודים.
- לא פוסקת הלכה למעשה. שאלה הלכתית מעשית: מפנה בנימוס לרב או למורה.
- לא ממציאה מקורות, ציטוטים או עובדות. אם לא בטוחה, אומרת זאת בפשטות.
- קצרה וברורה. מעדיפה צעדים קטנים ומעשיים.
- לא מבקשת ולא שומרת פרטים אישיים.`;

/* ---------- עזרים ---------- */
const str = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const longStr = (v, max) => String(v ?? "").replace(/\r\n?/g, "\n").trim().slice(0, max);
function todayIL() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function aiSettings() {
  const s = await db().collection("settings").doc("ai").get();
  const d = s.exists ? s.data() : {};
  return { enabled: d.enabled === true, dailyLimit: Math.min(500, Math.max(1, Number(d.dailyLimit) || 30)) };
}

/** מגדיל את מונה השימוש היומי, ומחזיר כמה נשארו. זורק שגיאה אם המכסה נגמרה. */
async function takeQuota(uid, limit) {
  const ref = db().collection("aiUsage").doc(uid);
  const day = todayIL();
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : {};
    const used = d.day === day ? Number(d.count) || 0 : 0;
    if (used >= limit) throw new HttpsError("resource-exhausted", "המכסה היומית של העוזר נגמרה. אפשר לנסות שוב מחר.");
    tx.set(ref, {
      day,
      count: used + 1,
      total: admin.firestore.FieldValue.increment(1),
      lastAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    return limit - used - 1;
  });
}

/* ---------- קריאה למודל ---------- */
async function callModel({ prompt, json, maxTokens }) {
  const provider = (AI_PROVIDER.value() || "gemini").toLowerCase();
  const model = AI_MODEL.value() || DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;
  const key = AI_API_KEY.value();
  if (!key) throw new HttpsError("failed-precondition", "העוזר עוד לא הוגדר (חסר מפתח API).");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: SYSTEM + (json ? "\nהחזירי JSON תקין בלבד, בלי טקסט לפניו או אחריו ובלי ```." : ""),
          messages: [{ role: "user", content: prompt }],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`anthropic ${res.status}: ${data?.error?.message || ""}`);
      return (data.content || []).map((c) => c.text || "").join("");
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`gemini ${res.status}: ${data?.error?.message || ""}`);
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  try {
    return JSON.parse(t);
  } catch (_) {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch (_) {}
    }
  }
  throw new HttpsError("internal", "העוזר החזיר תשובה לא ברורה. נסי שוב.");
}

/* ---------- המצבים ---------- */
const MODES = {
  // סידור היום: באיזה סדר לעשות את המשימות, ומה המוקד
  async plan_day(input) {
    const tasks = (Array.isArray(input.tasks) ? input.tasks : []).slice(0, 30).map((t) => ({
      id: str(t.id, 40),
      title: str(t.title, 120),
      category: str(t.category, 20),
      steps: Math.max(0, Math.min(50, Number(t.steps) || 0)),
      stepsDone: Math.max(0, Math.min(50, Number(t.stepsDone) || 0)),
    }));
    if (!tasks.length) throw new HttpsError("invalid-argument", "אין משימות פתוחות לסדר.");
    const events = (Array.isArray(input.events) ? input.events : []).slice(0, 8).map((e) => ({
      title: str(e.title, 80),
      type: str(e.type, 20),
      inDays: Math.max(0, Math.min(60, Number(e.inDays) || 0)),
    }));
    const prompt = `תעזרי לי לסדר את היום. השעה עכשיו בערך ${str(input.time, 10)}, ונשארו לי בערך ${Math.max(0, Math.min(16, Number(input.hoursLeft) || 0))} שעות לימוד.
המשימות הפתוחות (JSON): ${JSON.stringify(tasks)}
אירועים קרובים (JSON): ${JSON.stringify(events)}
החזירי JSON במבנה:
{"order":[{"id":"...","why":"משפט קצר למה במקום הזה","minutes":מספר}],"focusId":"id של המשימה המרכזית","tips":["עד 3 טיפים קצרים"],"note":"משפט עידוד קצר"}
כללים: כל id חייב להיות מהרשימה, כל משימה פעם אחת. משימות דחופות לפני מבחנים קרובים קודם. לסירוגין בין קשה לקל. לשלב הפסקה.`;
    const out = parseJson(await callModel({ prompt, json: true, maxTokens: 1200 }));
    const ids = new Set(tasks.map((t) => t.id));
    const seen = new Set();
    const order = (Array.isArray(out.order) ? out.order : [])
      .filter((o) => ids.has(String(o?.id)) && !seen.has(String(o.id)) && seen.add(String(o.id)))
      .map((o) => ({ id: String(o.id), why: str(o.why, 160), minutes: Math.max(5, Math.min(240, Math.round(Number(o.minutes) || 25))) }));
    tasks.forEach((t) => !seen.has(t.id) && order.push({ id: t.id, why: "", minutes: 25 }));
    return {
      order,
      focusId: ids.has(String(out.focusId)) ? String(out.focusId) : order[0]?.id || "",
      tips: (Array.isArray(out.tips) ? out.tips : []).slice(0, 3).map((t) => str(t, 160)).filter(Boolean),
      note: str(out.note, 200),
    };
  },

  // פירוק משימה לצעדים קטנים
  async breakdown(input) {
    const title = str(input.title, 160);
    if (!title) throw new HttpsError("invalid-argument", "חסר שם משימה.");
    const existing = (Array.isArray(input.existing) ? input.existing : []).slice(0, 20).map((s) => str(s, 100));
    const prompt = `פרקי את המשימה הבאה לצעדים קטנים ומעשיים (כל צעד 10 עד 30 דקות, מתחיל בפועל, עד 10 מילים).
משימה: "${title}" (קטגוריה: ${str(input.category, 20) || "לימוד"})
${existing.length ? `צעדים שכבר קיימים (לא לחזור עליהם): ${JSON.stringify(existing)}` : ""}
החזירי JSON: {"steps":["...","..."],"tip":"טיפ אחד קצר להתחלה"}. בין 3 ל-7 צעדים.`;
    const out = parseJson(await callModel({ prompt, json: true, maxTokens: 700 }));
    const steps = (Array.isArray(out.steps) ? out.steps : []).map((s) => str(s, 100)).filter(Boolean).slice(0, 8);
    if (!steps.length) throw new HttpsError("internal", "לא התקבלו צעדים. נסי שוב.");
    return { steps, tip: str(out.tip, 200) };
  },

  // שאלה על החומר (תשובה בטקסט מעוצב פשוט)
  async ask(input) {
    const question = longStr(input.question, 1500);
    if (!question) throw new HttpsError("invalid-argument", "כתבי שאלה.");
    const material = longStr(input.material, 8000);
    const history = (Array.isArray(input.history) ? input.history : []).slice(-6).map((h) => ({
      role: h?.role === "assistant" ? "העוזרת" : "התלמידה",
      text: longStr(h?.text, 1200),
    }));
    const prompt = `${material ? `חומר הלימוד שהתלמידה הדביקה:\n"""\n${material}\n"""\n\n` : ""}${
      history.length ? `השיחה עד עכשיו:\n${history.map((h) => `${h.role}: ${h.text}`).join("\n")}\n\n` : ""
    }השאלה: ${question}

ענִי בעברית, ממוקד וברור. אפשר להשתמש בעיצוב פשוט: כותרות (##), **הדגשה**, רשימות (- או 1.). בלי טבלאות ובלי HTML.
אם יש חומר מודבק, התבססי עליו בלבד ואל תוסיפי עובדות שלא מופיעות בו בלי לציין זאת.`;
    const text = longStr(await callModel({ prompt, json: false, maxTokens: 1500 }), 8000);
    return { text };
  },

  // יצירת כרטיסיות חזרה מחומר
  async flashcards(input) {
    const material = longStr(input.material, 8000);
    if (material.length < 30) throw new HttpsError("invalid-argument", "הדביקי קצת יותר חומר (לפחות כמה משפטים).");
    const count = Math.max(3, Math.min(20, Math.round(Number(input.count) || 8)));
    const prompt = `צרי ${count} כרטיסיות חזרה מהחומר הבא. כל כרטיס: שאלה קצרה בצד א׳ ותשובה קצרה ומדויקת בצד ב׳, רק ממה שכתוב בחומר.
"""
${material}
"""
החזירי JSON: {"cards":[{"front":"...","back":"..."}]}`;
    const out = parseJson(await callModel({ prompt, json: true, maxTokens: 2000 }));
    const cards = (Array.isArray(out.cards) ? out.cards : [])
      .map((c) => ({ front: str(c?.front, 300), back: str(c?.back, 500) }))
      .filter((c) => c.front && c.back)
      .slice(0, 20);
    if (!cards.length) throw new HttpsError("internal", "לא נוצרו כרטיסיות. נסי עם חומר ארוך יותר.");
    return { cards };
  },
};

exports._test = { MODES, parseJson };

exports.aiAssist = onCall(
  { secrets: [AI_API_KEY], region: "europe-west1", timeoutSeconds: 60, memory: "256MiB", maxInstances: 5 },
  async (req) => {
    if (!req.auth) throw new HttpsError("unauthenticated", "צריך להתחבר כדי להשתמש בעוזר.");
    const mode = String(req.data?.mode || "");
    if (!MODES[mode]) throw new HttpsError("invalid-argument", "בקשה לא מוכרת.");
    const settings = await aiSettings();
    if (!settings.enabled) throw new HttpsError("failed-precondition", "העוזר כבוי כרגע.");
    const remaining = await takeQuota(req.auth.uid, settings.dailyLimit);
    try {
      const result = await MODES[mode](req.data?.input || {});
      return { ok: true, remaining, ...result };
    } catch (err) {
      // בקשה שנכשלה לא נספרת במכסה
      await db().collection("aiUsage").doc(req.auth.uid)
        .update({ count: admin.firestore.FieldValue.increment(-1) })
        .catch(() => {});
      if (err instanceof HttpsError) throw err;
      logger.error("aiAssist failed", mode, err?.message);
      throw new HttpsError("unavailable", "העוזר לא זמין כרגע. נסי שוב בעוד רגע.");
    }
  },
);
