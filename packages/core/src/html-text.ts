import type { IsoDate } from "@hayzen/contracts";

/** Internal, dependency-free HTML text helpers shared by the Banner and PeopleSoft parsers. Not re-exported from the package index. */

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

type BlockTag =
  | "style"
  | "script"
  | "head"
  | "noscript"
  | "template"
  | "form"
  | "caption"
  | "table"
  | "thead"
  | "tbody"
  | "tr"
  | "th"
  | "td"
  | "h1"
  | "title";

export function* elementBlocks(html: string, tag: BlockTag) {
  const opening = new RegExp("<" + tag + "\\b([^<>]*)>", "gi");
  const closing = new RegExp("</" + tag + "\\s*>", "gi");
  let match: RegExpExecArray | null;
  while ((match = opening.exec(html))) {
    closing.lastIndex = opening.lastIndex;
    const close = closing.exec(html);
    if (!close) return;
    yield {
      start: match.index,
      end: closing.lastIndex,
      attrs: match[1]!,
      body: html.slice(opening.lastIndex, close.index),
    };
    opening.lastIndex = closing.lastIndex;
  }
}

/**
 * Removes `<style>`/`<script>` elements in one pass. A lazy `<style>[\s\S]*?</style>` regex rescans to the end of the
 * input from every unclosed opening tag, which is quadratic on hostile portal HTML; this stops at the first opening
 * tag that has no closing tag after it.
 */
export function removeElementBlocks(html: string, tag: BlockTag): string {
  let out = "";
  let index = 0;
  for (const block of elementBlocks(html, tag)) {
    out += html.slice(index, block.start) + " ";
    index = block.end;
  }
  return out + html.slice(index);
}

/**
 * Removes closed `<!-- -->` comments, with any tags inside them. Stops at the first one left open.
 * Like browsers, it also ends one at `--!>`, and takes `<!-->` and `<!--->` as empty comments.
 */
function removeComments(html: string): string {
  const closing = /--!?>/g;
  let out = "";
  let index = 0;
  let open: number;
  while ((open = html.indexOf("<!--", index)) !== -1) {
    closing.lastIndex = open + 2;
    if (!closing.test(html)) break;
    out += html.slice(index, open) + " ";
    index = closing.lastIndex;
  }
  return out + html.slice(index);
}

export function stripHtml(html: string): string {
  const hasTag = html.includes("<");
  const hasEntity = html.includes("&");
  if (!hasTag && !hasEntity) return html.replace(/\s+/g, " ").trim();
  let s = hasTag
    ? removeComments(removeElementBlocks(removeElementBlocks(html, "style"), "script"))
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^<>]+>/g, " ")
    : html;
  if (hasEntity) {
    s = s
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
        const cp = parseInt(hex, 16);
        return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : "";
      })
      .replace(/&#(\d+);/g, (_, n: string) => {
        const cp = parseInt(n, 10);
        return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : "";
      })
      .replace(/&(?:lt|gt|quot|#39|apos|nbsp|amp);/gi, (m) => ENTITY_MAP[m.toLowerCase()] ?? " ");
  }
  return s.replace(/\s+/g, " ").trim();
}

export function validateIsoDate(year: string, month: string, day: string): IsoDate | undefined {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return undefined;
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d)
    return undefined;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
