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

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = getAllowedOrigins(env);

    // Allow direct browser/address-bar checks without an Origin header.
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
      .replace(/\\s+/g, " ")
      .trim()
      .slice(0, 500);

    if (query.length < 2) {
      return json({ error: "כתבי מה לחפש." }, 400, origin);
    }

    try {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "X-Tavily-Access-Mode": "keyless",
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify({
          query,
          search_depth: "basic",
          topic: "general",
          max_results: 5,
          include_answer: false,
          include_raw_content: false,
          include_images: false,
        }),
      });

      if (!response.ok) {
        const reason = response.status === 429
          ? "שירות החיפוש החינמי מוגבל כרגע. נסי שוב בעוד מעט."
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
        .slice(0, 5)
        .map((item) => ({
          title: String(item?.title || item?.url || "תוצאת חיפוש").slice(0, 160),
          url: safeUrl(item?.url),
          content: String(item?.content || "").slice(0, 1200),
        }))
        .filter((item) => item.url);

      if (!results.length) {
        return json({ results: [], error: "לא נמצאו תוצאות." }, 200, origin);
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
