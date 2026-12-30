/* ==================== קבצים מצורפים לעוזרת ====================
   PDF, תמונות, שמע ווידאו נשלחים ל-Gemini כמו שהם.
   Word, PowerPoint, Excel, OpenDocument וקובצי טקסט/קוד מומרים לטקסט בדפדפן. */

export const MAX_TOTAL = 14 * 1024 * 1024; // Gemini מקבל עד 20MB לבקשה, כולל קידוד
const MAX_TEXT = 60000;

const NATIVE = {
  pdf: "application/pdf",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic", heif: "image/heif",
  mp3: "audio/mp3", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mpeg: "video/mpeg",
};
// אילו קבצים בתוך ה-zip מכילים טקסט
const ZIPPED = {
  docx: /^word\/(document|footnotes)\.xml$/,
  pptx: /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/,
  xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
  odt: /^content\.xml$/, odp: /^content\.xml$/, ods: /^content\.xml$/,
};

async function unzip(buffer, wanted) {
  const v = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("bad zip");
  let p = v.getUint32(e + 16, true);
  const out = [];
  let total = 0;
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const at = v.getUint32(p + 42, true);
    if (wanted.test(name)) {
      total += v.getUint32(p + 24, true);
      if (total > 40 * 1024 * 1024) throw new Error("too big");
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([bytes.subarray(start, start + size)]);
      const xml = method === 0 ? await raw.text() : await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      out.push({ name, xml });
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

const entities = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
export const xmlText = (xml) =>
  xml
    .replace(/<\/(w:p|a:p|text:p|text:h|si|row|table:table-row)>/g, "\n")
    .replace(/<\/(c|table:table-cell)>/g, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&(lt|gt|quot|apos|amp);/g, (m) => entities[m])
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// ב-Excel הטקסטים שמורים ברשימה נפרדת, והתאים מפנים אליה במספר
function sheetsText(files) {
  const shared = files.find((f) => f.name.endsWith("sharedStrings.xml"));
  const strings = shared ? (shared.xml.match(/<si>[\s\S]*?<\/si>/g) || []).map(xmlText) : [];
  return files
    .filter((f) => f !== shared)
    .map((f) =>
      (f.xml.match(/<row[\s>][\s\S]*?<\/row>/g) || [])
        .map((row) =>
          [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
            .map(([, attrs, inner = ""]) => {
              const value = xmlText(inner.match(/<(?:v|t)\b[^>]*>[\s\S]*?<\/(?:v|t)>/)?.[0] || "");
              return /t="s"/.test(attrs) ? strings[Number(value)] || "" : value;
            })
            .join("\t"),
        )
        .join("\n"),
    )
    .join("\n\n");
}

const base64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** מחזיר {name, size, part} או זורק שגיאה עם הסבר בעברית */
export async function readAttachment(file) {
  const name = file.name.slice(0, 120);
  const ext = name.split(".").pop().toLowerCase();
  const fail = (why) => new Error(`${name}: ${why}`);
  if (file.size > MAX_TOTAL) throw fail("הקובץ גדול מדי (עד 14MB).");
  if (NATIVE[ext]) return { name, size: file.size, part: { inline_data: { mime_type: NATIVE[ext], data: await base64(file) } } };

  let text;
  if (ZIPPED[ext]) {
    try {
      const files = await unzip(await file.arrayBuffer(), ZIPPED[ext]);
      text = ext === "xlsx" ? sheetsText(files) : files.map((f) => xmlText(f.xml)).join("\n\n");
    } catch (_) {
      throw fail("לא הצלחתי לקרוא את הקובץ.");
    }
  } else {
    // כל קובץ אחר: נקרא כטקסט, ואם הוא בינארי הוא לא נתמך
    const bytes = new Uint8Array(await file.arrayBuffer());
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    if (!utf16 && bytes.subarray(0, 8000).includes(0)) {
      throw fail("סוג הקובץ לא נתמך. קבצי Office ישנים (doc, ppt, xls) אפשר לשמור מחדש בפורמט חדש או כ-PDF.");
    }
    const encoding = utf16 ? (bytes[0] === 0xff ? "utf-16le" : "utf-16be") : "utf-8";
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch (_) {
      text = new TextDecoder("windows-1255").decode(bytes); // קבצים ישנים בעברית
    }
  }
  if (!text.trim()) throw fail("לא נמצא טקסט בקובץ. אפשר לשמור אותו כ-PDF ולצרף.");
  const cut = text.length > MAX_TEXT ? "\n[הקובץ ארוך, ורק תחילתו צורפה]" : "";
  return { name, size: file.size, part: { text: `תוכן הקובץ "${name}":\n${text.slice(0, MAX_TEXT)}${cut}\n` } };
}
