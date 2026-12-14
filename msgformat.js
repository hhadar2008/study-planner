/* ==================== עיצוב בטוח להודעות מערכת ====================
   תת-קבוצה קטנה של Markdown, בלי שום HTML חופשי:
     # כותרת   ## כותרת משנה   ### כותרת קטנה
     **מודגש**  __מודגש__  *נטוי*  _נטוי_  ~~מחוק~~  `קוד`
     - רשימה / * רשימה / • רשימה      1. רשימה ממוספרת
     > ציטוט      ---  קו מפריד
     [טקסט](https://...)  וקישורים רגילים שמתחילים ב-https://
   שורה ריקה = פסקה חדשה. ירידת שורה בודדת = מעבר שורה.

   אבטחה: כל הטקסט עובר escape לפני הכול. הפלט נבנה רק מתגיות קבועות
   (p, h3-h5, ul, ol, li, strong, em, del, code, blockquote, hr, br, a),
   וקישורים מתקבלים רק עם http/https. HTML שמגיע מבחוץ מוצג כטקסט ולא מורץ.

   הקובץ functions/msgtext.js מכיל עותק של plainText / splitTitle / truncate
   בשביל השרת. אם משנים כאן את הכללים, לעדכן גם שם. */

const MAX_LEN = 6000;

export function escapeHtml(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

const RE = {
  heading: /^\s{0,3}(#{1,6})\s*(.+?)\s*#*\s*$/,
  hr: /^\s{0,3}([-*_])(\s*\1){2,}\s*$/,
  ul: /^\s{0,3}[-*+•·]\s+(.*)$/,
  ol: /^\s{0,3}(\d{1,3})[.)]\s+(.*)$/,
  quote: /^\s{0,3}>\s?(.*)$/,
  cont: /^\s{2,}\S/,
};

/* ---------- עיצוב בתוך שורה ---------- */
function inline(raw) {
  // מפרקים קודם קטעי קוד, כדי שסימנים בתוכם לא יעוצבו
  return String(raw)
    .split(/(`[^`\n]+`)/)
    .map((part, i) => (i % 2 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : inlineText(part)))
    .join("");
}

function inlineText(raw) {
  const tokens = [];
  const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  let s = escapeHtml(raw.replace(/\u0000/g, ""));

  // [טקסט](https://...)
  s = s.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, (_, t, u) =>
    keep(`<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${t}</a>`),
  );
  // קישור רגיל
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]{2,500}?)(?=[.,!?:;)]*(\s|$))/g, (_, pre, u) =>
    pre + keep(`<a href="${u}" target="_blank" rel="noopener noreferrer nofollow" dir="ltr">${u}</a>`),
  );

  s = s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\p{L}\p{N}])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}])/gu, "$1<strong>$2</strong>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
    .replace(/(^|[^*\p{N}])\*(?=\S)([^*\n]*?\S)\*(?![*\p{N}])/gu, "$1<em>$2</em>")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>")
    // כוכבית ליד אות עברית (ב*מילה*) עובדת; בין מספרים (2*3) לא נוגעים
    // סימנים שנשארו בלי זוג: לא מציגים אותם
    .replace(/\*\*|~~|__/g, "");

  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => tokens[Number(n)] || "");
}

/* ---------- חלוקה לבלוקים ---------- */
function blocks(text) {
  let src = String(text ?? "");
  if (!/[\r\n]/.test(src) && /(##|•)/.test(src)) {
    src = src.replace(/\s+(?=#{1,3}\s)/g, "\n\n").replace(/\s+(?=[-•]\s)/g, "\n");
  }
  const lines = src
    .slice(0, MAX_LEN)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .split("\n");
  const out = [];
  let cur = null; // { type: p|quote|ul|ol, lines|items, start }
  const flush = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const line of lines) {
    if (!line.trim()) {
      flush();
      continue;
    }
    let m;
    if ((m = line.match(RE.hr))) {
      flush();
      out.push({ type: "hr" });
    } else if (line.trim().startsWith("#") && (m = line.match(RE.heading))) {
      flush();
      out.push({ type: "h", level: m[1].length, text: m[2] });
    } else if ((m = line.match(/^([^\p{L}\p{N}*]*)\*([^*]+)\*:?\s*$/u))) {
      flush();
      out.push({ type: "h", level: 2, text: m[1] + m[2] });
    } else if ((m = line.match(RE.ul))) {
      if (cur?.type !== "ul") flush(), (cur = { type: "ul", items: [] });
      cur.items.push(m[1]);
    } else if ((m = line.match(RE.ol))) {
      if (cur?.type !== "ol") flush(), (cur = { type: "ol", items: [], start: Number(m[1]) });
      cur.items.push(m[2]);
    } else if ((m = line.match(RE.quote))) {
      if (cur?.type !== "quote") flush(), (cur = { type: "quote", lines: [] });
      cur.lines.push(m[1]);
    } else if ((cur?.type === "ul" || cur?.type === "ol") && RE.cont.test(line)) {
      cur.items[cur.items.length - 1] += "\n" + line.trim();
    } else {
      if (cur?.type !== "p") flush(), (cur = { type: "p", lines: [] });
      cur.lines.push(line.trim());
    }
  }
  flush();
  return out;
}

const withBreaks = (s) => s.split("\n").map(inline).join("<br>");

/** Markdown → HTML בטוח (מחרוזת) */
const renderBlock = (b) => {
      switch (b.type) {
        case "hr":
          return "<hr>";
        case "h": {
          const tag = b.level <= 1 ? "h3" : b.level === 2 ? "h4" : "h5";
          return `<${tag} class="msg-h" dir="auto">${inline(b.text)}</${tag}>`;
        }
        case "ul":
          return `<ul>${b.items.map((i) => `<li dir="auto">${withBreaks(i)}</li>`).join("")}</ul>`;
        case "ol":
          return `<ol${b.start > 1 ? ` start="${b.start}"` : ""}>${b.items
            .map((i) => `<li dir="auto">${withBreaks(i)}</li>`)
            .join("")}</ol>`;
        case "quote":
          return `<blockquote dir="auto">${withBreaks(b.lines.join("\n"))}</blockquote>`;
        default:
          return `<p dir="auto">${withBreaks(b.lines.join("\n"))}</p>`;
      }
};

export const renderMessage = (text) => blocks(text).map(renderBlock).join("");

/** כמו renderMessage, אבל כל כותרת פותחת כרטיס. כותרת ראשית (#) בהתחלה מוצגת בנפרד ולכן מדולגת */
export function renderSections(text) {
  let list = blocks(text);
  if (list[0]?.type === "h" && list[0].level === 1) list = list.slice(1);
  let html = "";
  let open = false;
  for (const b of list) {
    if (open && (b.type === "h" || b.type === "hr")) {
      html += "</section>";
      open = false;
    }
    if (b.type === "hr") continue;
    if (b.type === "h") {
      html += '<section class="msg-sec">';
      open = true;
    }
    html += renderBlock(b);
  }
  return open ? `${html}</section>` : html;
}

/* ---------- טקסט נקי (התראות, תצוגות מקדימות, ייצוא) ---------- */
function stripInline(s) {
  return String(s)
    .split(/(`[^`\n]+`)/)
    .map((part, i) => (i % 2 ? part.slice(1, -1) : stripMarks(part)))
    .join("")
    .trim();
}
function stripMarks(s) {
  return String(s)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1")
    .replace(/\*\*|__|~~/g, "")
    .replace(/(^|[^*\p{N}])\*(?=\S)([^*\n]*?\S)\*(?![*\p{N}])/gu, "$1$2")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, "$1$2");
}

/** Markdown → טקסט נקי. oneLine: הכול בשורה אחת, מופרד ב-" · " */
export function plainText(text, { oneLine = false } = {}) {
  const parts = [];
  blocks(text).forEach((b) => {
    if (b.type === "hr") return;
    if (b.type === "h") parts.push(stripInline(b.text));
    else if (b.type === "ul") b.items.forEach((i) => parts.push((oneLine ? "" : "• ") + stripInline(i.replace(/\n/g, " "))));
    else if (b.type === "ol") b.items.forEach((i, n) => parts.push(`${b.start + n}. ${stripInline(i.replace(/\n/g, " "))}`));
    else parts.push(stripInline(b.lines.join(oneLine ? " " : "\n")));
  });
  const clean = parts.filter(Boolean);
  return oneLine ? clean.join(" · ").replace(/\s+/g, " ").trim() : clean.join("\n");
}

/** מפריד כותרת מהתוכן. אם יש כותרת מפורשת היא קודמת; אחרת כותרת Markdown בשורה הראשונה. */
export function splitTitle(text, explicitTitle = "") {
  const body = String(text ?? "");
  const given = stripInline(String(explicitTitle ?? "").replace(/^#+\s*/, ""));
  if (given) return { title: given, body };
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (first >= 0) {
    const m = lines[first].trim().startsWith("#") && lines[first].match(RE.heading);
    if (m) return { title: stripInline(m[2]), body: lines.slice(first + 1).join("\n").replace(/^\s*\n/, "") };
  }
  return { title: "", body };
}

/** קיצור לפי תווים אמיתיים (כולל אימוג'י), בגבול מילה, עם "…" */
export function truncate(text, max) {
  const chars = Array.from(String(text ?? "").trim());
  if (chars.length <= max) return chars.join("");
  let cut = chars.slice(0, max - 1).join("");
  const sp = cut.lastIndexOf(" ");
  if (sp > max * 0.6) cut = cut.slice(0, sp);
  return cut.replace(/[\s.,;:·\-–]+$/, "") + "…";
}

/** כותרת וגוף מוכנים להתראה */
export function notificationText(text, explicitTitle, fallbackTitle) {
  const { title, body } = splitTitle(text, explicitTitle);
  return {
    title: truncate(title || fallbackTitle, 60),
    body: truncate(plainText(body, { oneLine: true }) || plainText(text, { oneLine: true }), 180),
  };
}
