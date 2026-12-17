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

/**
 * Removes `<style>`/`<script>` elements in one pass. A lazy `<style>[\s\S]*?</style>` regex rescans to the end of the
 * input from every unclosed opening tag, which is quadratic on hostile portal HTML; this stops at the first opening
 * tag that has no closing tag after it.
 */
export function removeElementBlocks(html: string, tag: "style" | "script"): string {
  const openRe = new RegExp(`<${tag}\\b[^<>]*>`, "gi");
  const closeRe = new RegExp(`<\\/${tag}[^<>]*>`, "gi");
  let out = "";
  let index = 0;
  for (;;) {
    openRe.lastIndex = index;
    const open = openRe.exec(html);
    if (!open) break;
    closeRe.lastIndex = open.index + open[0].length;
    const close = closeRe.exec(html);
    if (!close) break;
    out += html.slice(index, open.index) + " ";
    index = close.index + close[0].length;
  }
  return out + html.slice(index);
}

export function stripHtml(html: string): string {
  return removeElementBlocks(removeElementBlocks(html, "style"), "script")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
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
    .replace(/&(?:lt|gt|quot|#39|apos|nbsp|amp);/gi, (m) => ENTITY_MAP[m.toLowerCase()] ?? " ")
    .replace(/\s+/g, " ")
    .trim();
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
