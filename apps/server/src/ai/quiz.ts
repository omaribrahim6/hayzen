import type { MaterialId, QuizQuestion } from "@hayzen/contracts";
import { QuizQuestionSchema } from "@hayzen/contracts";
import { spreadAnswerPositions } from "@hayzen/core";
import type { SemesterStore } from "../interfaces.js";

const PAGE_CHARS = 1_000;
/** Small enough to fit a local CLI's prompt argument on Windows (agy caps near 24k chars). */
const TOTAL_CHARS = 20_000;

export interface QuizPage {
  readonly materialId: MaterialId;
  readonly title: string;
  readonly pageNumber: number;
  readonly text: string;
}

/** Evenly spaced picks so a long deck is covered end to end instead of only its first pages. */
function evenlySpaced<T>(items: ReadonlyArray<T>, max: number): T[] {
  if (items.length <= max) return [...items];
  return Array.from({ length: max }, (_, i) => items[Math.floor((i * items.length) / max)]!);
}

/** Pages with real text from the chosen files, trimmed to a budget shared fairly between files. */
export async function collectQuizPages(store: SemesterStore, materialIds: ReadonlyArray<MaterialId>): Promise<QuizPage[]> {
  const perFile = Math.max(1, Math.floor(TOTAL_CHARS / PAGE_CHARS / materialIds.length));
  const out: QuizPage[] = [];
  for (const id of materialIds) {
    const mat = await store.getMaterial(id);
    if (!mat) continue;
    const pages = (await store.readMaterialPages(id, 1, Math.max(1, mat.pageCount || 500))).filter(
      (p) => p.textContent.trim().length >= 40,
    );
    for (const p of evenlySpaced(pages, perFile)) {
      out.push({ materialId: id, title: mat.title, pageNumber: p.pageNumber, text: p.textContent.replace(/\s+/g, " ").trim().slice(0, PAGE_CHARS) });
    }
  }
  return out;
}

export const QUIZ_SYSTEM_PROMPT = [
  "You write multiple-choice practice questions for a university student studying for an exam.",
  "Use ONLY the course pages you are given. Every question tests one idea from one page and names that page.",
  "Each question has 4 choices (2 for true/false), exactly one correct. Wrong choices must be plausible mistakes a student would make.",
  "Never use 'all of the above', 'none of the above', or choices that refer to other choices by letter.",
  "The explanation says in one or two sentences why the right answer is right, in the page's own terms.",
  "Reply with JSON only, no prose and no code fences.",
].join("\n");

export function buildQuizPrompt(pages: ReadonlyArray<QuizPage>, count: number): { context: string; prompt: string } {
  const context = [
    "COURSE PAGES:",
    ...pages.map((p) => `--- materialId=${p.materialId} pageNumber=${p.pageNumber} (${p.title})\n${p.text}`),
  ].join("\n");
  const prompt = [
    `Write ${count} questions spread across the pages above. Reply with exactly this JSON shape:`,
    '{"questions":[{"prompt":"…","choices":["…","…","…","…"],"answerIndex":0,"explanation":"…","materialId":"<materialId of the page>","pageNumber":<pageNumber of the page>}]}',
  ].join("\n");
  return { context, prompt };
}

/** The outermost JSON object in a reply, tolerating code fences or a sentence around it. */
function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Keeps only questions with a sound answer key that cite a page the model was actually given.
 * Anything else is dropped and counted, never repaired by guessing.
 */
export function parseQuizReply(
  text: string,
  pages: ReadonlyArray<QuizPage>,
  count: number,
): { questions: QuizQuestion[]; dropped: number } {
  const raw = extractJson(text);
  const list = raw && typeof raw === "object" && Array.isArray((raw as { questions?: unknown }).questions)
    ? ((raw as { questions: unknown[] }).questions)
    : [];
  const given = new Set(pages.map((p) => `${p.materialId}#${p.pageNumber}`));
  const seenPrompts = new Set<string>();
  const kept: QuizQuestion[] = [];
  for (const [i, item] of list.entries()) {
    const parsed = QuizQuestionSchema.safeParse({ ...(item as object), id: `q${i + 1}` });
    if (!parsed.success) continue;
    const q = parsed.data;
    const choices = q.choices.map((c) => c.trim().toLowerCase());
    const key = q.prompt.trim().toLowerCase();
    if (
      q.answerIndex >= q.choices.length ||
      new Set(choices).size !== choices.length ||
      !given.has(`${q.materialId}#${q.pageNumber}`) ||
      seenPrompts.has(key)
    ) continue;
    seenPrompts.add(key);
    kept.push(q);
  }
  const questions = spreadAnswerPositions(kept.slice(0, count));
  return { questions, dropped: list.length - kept.length };
}
