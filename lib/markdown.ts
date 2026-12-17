// Markdown for letters written on the Mail page. The letter goes out as the text the person typed
// (the plain-text part) plus this HTML (the formatted part). Everything is escaped first; the only
// HTML that comes out is the handful of tags below, links only to http(s) and mailto, and images only
// from https or from a file attached to the same letter (by its name, sent inline by content id).

export type InlineImages = Map<string, string>;

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeHref(raw: string) {
  const url = raw.trim();
  return /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(url) ? url : null;
}

/** Bold, italics, code, links and images within one line of (already escaped) text. */
function inline(text: string, images: InlineImages) {
  // Finished pieces (code, images, links) are set aside as placeholders, so the bold and italic rules
  // never reach into them (an underscore in an address, say).
  const kept: string[] = [];
  const keep = (html: string) => {
    kept.push(html);
    return `\u0000${kept.length - 1}\u0000`;
  };
  let out = text.replace(/`([^`]+)`/g, (_, code: string) => keep(`<code style="font-family:monospace;background:#f2f2f2;padding:0 3px">${code}</code>`));
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt: string, target: string) => {
    const name = target.replace(/&amp;/g, "&");
    const cid = images.get(name);
    const src = cid ? `cid:${cid}` : /^https:\/\/[^\s"'<>]+$/i.test(name) ? name : null;
    return src ? keep(`<img src="${escapeHtml(src)}" alt="${alt}" style="max-width:100%;height:auto">`) : alt;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, target: string) => {
    const href = safeHref(target.replace(/&amp;/g, "&"));
    return href ? keep(`<a href="${escapeHtml(href)}" style="color:#0b5e74;text-decoration:underline">${label}</a>`) : whole;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>").replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, "$1<em>$2</em>");
  return out.replace(/\u0000(\d+)\u0000/g, (_, index: string) => kept[Number(index)] ?? "");
}

/** The letter's HTML part. `images` maps an attached file's name to its content id. */
export function renderMarkdown(source: string, images: InlineImages = new Map()) {
  const lines = escapeHtml(source.replace(/\r\n?/g, "\n")).split("\n");
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p style="margin:0 0 1em">${paragraph.map((line) => inline(line, images)).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<${list.tag} style="margin:0 0 1em;padding-left:1.5em;list-style:${list.tag === "ul" ? "disc" : "decimal"}">${list.items.map((item) => `<li>${inline(item, images)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) {
      blocks.push(`<blockquote style="margin:0 0 1em;padding-left:1em;border-left:3px solid #ccc;color:#555">${quote.map((line) => inline(line, images)).join("<br>")}</blockquote>`);
    }
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const quoted = /^&gt;\s?(.*)$/.exec(line);
    if (!line.trim()) {
      flushAll();
    } else if (heading) {
      flushAll();
      const level = heading[1].length;
      const size = level === 1 ? "1.4em" : level === 2 ? "1.2em" : "1.05em";
      blocks.push(`<h${level} style="margin:0 0 0.6em;font-size:${size}">${inline(heading[2], images)}</h${level}>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      blocks.push('<hr style="border:0;border-top:1px solid #ddd;margin:1em 0">');
    } else if (bullet || numbered) {
      flushParagraph();
      flushQuote();
      const tag = bullet ? "ul" : "ol";
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
    } else {
      flushList();
      flushQuote();
      paragraph.push(line);
    }
  }
  flushAll();
  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">${blocks.join("\n")}</div>`;
}

/** Image types a letter may carry, by their first bytes (the browser's type is not trusted). */
export function imageType(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_IMAGES_TOTAL = 5 * 1024 * 1024;

/** The name an attached image goes by: its file name, kept to safe characters. */
export function imageName(raw: string, index: number) {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^\w.\- ]+/g, "").trim().slice(0, 80);
  return clean || `image-${index + 1}`;
}
