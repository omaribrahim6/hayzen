import type { MaterialSearchHit } from "@hayzen/contracts";

export const MAX_SECTION_LENGTH = 720;
export const SEMANTIC_PASSAGE_LIMIT = 48;
const MAX_PAGE_LENGTH = 12_000;
const TOKENS = /[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*/gu;
const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text: string) => (text.match(TOKENS) ?? []).map(normalize);
export const queryTerms = (query: string) =>
  [
    ...new Set(
      (query.slice(0, 300).normalize("NFC").toLowerCase().match(TOKENS) ?? []).filter(
        (x) => x.length >= 2,
      ),
    ),
  ].slice(0, 8);

export type SearchPage = Omit<MaterialSearchHit, "score" | "snippet"> & { text: string };
export type Passage = Omit<SearchPage, "text"> & { text: string; position: number };
const samePage = (x: Pick<MaterialSearchHit, "materialId" | "pageNumber">) =>
  `${x.materialId.length}:${x.materialId}${x.pageNumber}`;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byLocation = (a: Passage, b: Passage) =>
  compare(a.materialId, b.materialId) || a.pageNumber - b.pageNumber || a.position - b.position;

/** Use headings, then paragraph boundaries, then word breaks; never span a citation page. */
export function breakIntoPassages(page: SearchPage): Passage[] {
  let heading = page.heading;
  let paragraph: string[] = [];
  const out: Passage[] = [];
  const { text, ...meta } = page;
  function flush() {
    let rest = paragraph.join(" ").replace(/\s+/g, " ").trim();
    paragraph = [];
    while (rest) {
      const stop =
        rest.length <= MAX_SECTION_LENGTH ? rest.length : rest.lastIndexOf(" ", MAX_SECTION_LENGTH);
      // Never cut inside a surrogate pair if a page contains a long unbroken string.
      let end =
        stop > MAX_SECTION_LENGTH / 2 || rest.length <= MAX_SECTION_LENGTH
          ? stop
          : MAX_SECTION_LENGTH;
      if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
      out.push({
        ...meta,
        ...(heading ? { heading } : {}),
        text: rest.slice(0, end),
        position: out.length,
      });
      rest = rest.slice(end).trimStart();
    }
  }
  for (const line of text.slice(0, MAX_PAGE_LENGTH).split(/\r?\n/)) {
    const trimmed = line.trim();
    const section =
      /^#{1,6}\s+(.{1,100})$/.exec(trimmed)?.[1] ??
      (/^\p{Lu}[\p{Lu}\d /&-]{4,80}$/u.test(trimmed) ? trimmed : undefined);
    if (section) {
      flush();
      heading = section;
    } else if (!trimmed) flush();
    else paragraph.push(trimmed);
  }
  flush();
  return out;
}

/** Round-robin across pages so a single long page cannot exhaust the semantic budget. */
export function samplePassages(pages: readonly SearchPage[]): Passage[] {
  const byPage = pages.map(breakIntoPassages);
  const sample: Passage[] = [];
  for (let i = 0; sample.length < SEMANTIC_PASSAGE_LIMIT; i++) {
    let more = false;
    for (const passages of byPage) {
      const p = passages[i];
      if (!p) continue;
      more = true;
      sample.push(p);
      if (sample.length === SEMANTIC_PASSAGE_LIMIT) break;
    }
    if (!more) break;
  }
  return sample;
}

function snippet(text: string, terms: readonly string[]): string {
  const body = text.replace(/[\[\]]/g, "");
  const matches = (token: string) => terms.some((term) => normalize(token).startsWith(term));
  const index = Array.from(body.matchAll(TOKENS)).find((m) => matches(m[0]))?.index ?? 0;
  const left = Math.max(0, index - 55);
  const right = Math.min(body.length, index + 160);
  return (
    (left ? "…" : "") +
    body.slice(left, right).replace(TOKENS, (token) => (matches(token) ? `[${token}]` : token)) +
    (right < body.length ? "…" : "")
  );
}

export function passageHit(
  passage: Passage,
  score: number,
  terms: readonly string[] = [],
): MaterialSearchHit {
  const { text, position: _, ...source } = passage;
  return { ...source, score, snippet: snippet(text, terms) };
}

/** Candidate pages come from FTS5. Rank their sections by BM25, then keep one result per page. */
export function rankLexicalPassages(
  query: readonly string[],
  pages: readonly SearchPage[],
  fallback: readonly MaterialSearchHit[],
  limit: number,
): MaterialSearchHit[] {
  const terms = query.map(normalize);
  const passages = pages.flatMap(breakIntoPassages);
  const stats = passages.map((p) => {
    const tokens = words(p.text);
    const heading = words(p.heading ?? "");
    return {
      p,
      length: tokens.length,
      frequencies: terms.map(
        (term) =>
          tokens.filter((token) => token.startsWith(term)).length +
          heading.filter((token) => token.startsWith(term)).length * 2,
      ),
    };
  });
  const meanLength = Math.max(
    1,
    stats.reduce((n, s) => n + s.length, 0) / Math.max(1, stats.length),
  );
  const idfs = terms.map((_, i) => {
    const df = stats.filter((s) => s.frequencies[i]! > 0).length;
    return Math.log1p((stats.length - df + 0.5) / (df + 0.5));
  });
  const ranked = stats.map((s) => ({
    p: s.p,
    score: s.frequencies.reduce(
      (n, tf, i) =>
        n + (idfs[i]! * (tf * 2.2)) / (tf + 1.2 * (0.25 + (0.75 * s.length) / meanLength)),
      0,
    ),
  }));
  const typed = ranked
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || byLocation(a.p, b.p))
    .map(({ p, score }) => passageHit(p, score, terms));
  const hits = new Map<string, MaterialSearchHit>();
  for (const r of [...typed, ...fallback]) {
    const key = samePage(r);
    if (!hits.has(key)) hits.set(key, r);
    if (hits.size >= limit) break;
  }
  return [...hits.values()];
}

export function reciprocalRankFusion(
  lexical: readonly MaterialSearchHit[],
  semantic: readonly MaterialSearchHit[],
  limit: number,
): MaterialSearchHit[] {
  const entries = new Map<string, { hit: MaterialSearchHit; score: number }>();
  for (const ranking of [lexical, semantic]) {
    const seen = new Set<string>();
    for (const hit of ranking) {
      const key = samePage(hit);
      if (seen.has(key)) continue;
      seen.add(key);
      const score = 1 / (60 + seen.size);
      const existing = entries.get(key);
      if (existing) existing.score += score;
      else entries.set(key, { hit, score });
    }
  }
  return [...entries.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        compare(a.hit.materialId, b.hit.materialId) ||
        a.hit.pageNumber - b.hit.pageNumber,
    )
    .slice(0, limit)
    .map(({ hit, score }) => ({ ...hit, score }));
}

export function rankByMeaning(
  passages: readonly Passage[],
  vectors: readonly Float32Array[],
): MaterialSearchHit[] {
  const query = vectors[0];
  if (
    !query ||
    vectors.length !== passages.length + 1 ||
    vectors.some((v) => v.length !== query.length)
  )
    return [];
  return passages
    .map((p, i) => ({ p, score: vectors[i + 1]!.reduce((dot, x, d) => dot + x * query[d]!, 0) }))
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score || byLocation(a.p, b.p))
    .map(({ p, score }) => passageHit(p, score));
}
