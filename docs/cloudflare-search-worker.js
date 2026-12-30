const DEFAULT_ALLOWED_ORIGINS = [
  "https://hhadar2008.github.io",
  "https://study-planner-56901.web.app",
  "https://study-planner-56901.firebaseapp.com",
  "http://localhost:5000",
  "http://127.0.0.1:5000",
];

const rateBuckets = new Map();

function getAllowedOrigins(env) {
  const configured = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return [...new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured])];
}

function json(data, status, origin) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Content-Type",
    "vary": "Origin",
  };

  if (origin) headers["access-control-allow-origin"] = origin;

  return new Response(JSON.stringify(data), { status, headers });
}

function limited(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);

  if (!bucket || now - bucket.started > 60_000) {
    rateBuckets.set(ip, { started: now, count: 1 });
    return false;
  }

  bucket.count += 1;
  return bucket.count > 12;
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : "";
  } catch (_) {
    return "";
  }
}

function searchOptions(query) {
  const scheduleIntent =
    /(מה.?ט|מועד.{0,20}(מבחן|בחינה)|לוח.{0,20}בחינות|תאריך.{0,20}(מבחן|בחינה)|exam date|test date)/i.test(query);

  const newsIntent =
    !scheduleIntent &&
    /(מה קורה|מה חדש|מה קרה|היום|עכשיו|כרגע|כעת|חדשות|מבזק|הפגנה|מחאה|אירועי|latest|breaking|today|right now|currently|news|what happened|what is happening)/i.test(query);

  const exactNow =
    /(היום|עכשיו|כרגע|כעת|today|right now|currently|now)/i.test(query);

  const options = {
    query,
    search_depth: "basic",
    topic: newsIntent ? "news" : "general",
    max_results: newsIntent ? 8 : 6,
    include_answer: false,
    include_raw_content: false,
    include_images: false,
    language: "he",
  };

  if (newsIntent) {
    options.time_range = exactNow ? "day" : "week";
    options.include_published_date = true;
    options.filter_by_published_date = true;
    options.exclude_domains = [
      "linkedin.com",
      "instagram.com",
      "facebook.com",
      "tiktok.com",
      "pinterest.com",
    ];
  }

  if (scheduleIntent) {
    // Prefer an official government source for examination dates,
    // without excluding other sources if the official page is not indexed.
    options.include_domains = ["gov.il"];
    options.include_domains_mode = "prefer";
  }

  return options;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = getAllowedOrigins(env);

    if (origin && !allowed.includes(origin)) {
      return json(
        { error: "הגישה לשירות החיפוש לא אושרה." },
        403,
        ""
      );
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "Content-Type",
          "access-control-max-age": "86400",
          "vary": "Origin",
        },
      });
    }

    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405, origin);
    }

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";

    if (limited(ip)) {
      return json(
        { error: "נשלחו יותר מדי בקשות חיפוש. נסי שוב בעוד דקה." },
        429,
        origin
      );
    }

    let body;
    try {
      body = await request.json();
    } catch (_) {
      return json({ error: "בקשת החיפוש אינה תקינה." }, 400, origin);
    }

    const query = String(body?.query || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);

    if (query.length < 2) {
      return json({ error: "כתבי מה לחפש." }, 400, origin);
    }

    try {
      const tavilyKey = String(env.TAVILY_API_KEY || "").trim();
      const searchHeaders = {
        "Content-Type": "application/json",
        "Accept": "application/json",
      };

      // Use the owner's free monthly allowance when a key is configured.
      // Otherwise use Tavily's shared, rate-limited keyless access.
      if (tavilyKey) {
        searchHeaders.Authorization = "Bearer " + tavilyKey;
      } else {
        searchHeaders["X-Tavily-Access-Mode"] = "keyless";
      }

      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: searchHeaders,
        body: JSON.stringify(searchOptions(query)),
      });

      if (!response.ok) {
        const reason = response.status === 429
          ? (tavilyKey
              ? "מכסת החיפוש של חשבון Tavily הסתיימה או שקצב הבקשות גבוה מדי. בדקי את המכסה ונסי שוב מאוחר יותר."
              : "החיפוש ללא מפתח הגיע למגבלת השימוש המשותפת. כדי להמשיך בחינם, הוסיפי מפתח Tavily אישי ב-Cloudflare."
            )
          : "שירות החיפוש החיצוני החזיר שגיאה (" + response.status + ").";

        return json(
          { error: reason },
          response.status === 429 ? 429 : 502,
          origin
        );
      }

      const payload = await response.json();
      const rows = Array.isArray(payload?.results) ? payload.results : [];

      const results = rows
        .slice(0, 8)
        .map((item) => ({
          title: String(item?.title || item?.url || "תוצאת חיפוש").slice(0, 160),
          url: safeUrl(item?.url),
          content: String(item?.content || "").slice(0, 1600),
          published_date: String(item?.published_date || "").slice(0, 40),
        }))
        .filter((item) => item.url);

      if (!results.length) {
        return json(
          {
            results: [],
            error: newsQueryMessage(query),
          },
          200,
          origin
        );
      }

      return json({ results }, 200, origin);
    } catch (_) {
      return json(
        { error: "לא הצלחתי להתחבר לשירות החיפוש. נסי שוב." },
        502,
        origin
      );
    }
  },
};

function newsQueryMessage(query) {
  if (/(מה קורה|מה חדש|מה קרה|היום|עכשיו|כרגע|חדשות|latest|breaking|today|news)/i.test(query)) {
    return "לא נמצאו דיווחים עדכניים שניתן לאמת עבור השאלה. אפשר לנסות מילות חיפוש מדויקות יותר.";
  }
  return "לא נמצאו תוצאות מתאימות.";
}
