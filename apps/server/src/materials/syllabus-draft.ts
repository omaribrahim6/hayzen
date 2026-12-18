import type { Assessment, CourseMaterial, CourseSyllabus, GradePlan } from "@hayzen/contracts";
import { GradePlanSchema } from "@hayzen/contracts/domain";
import { PDF_TEXT_VERSION, isPdfDocument } from "./pdf-index-identity.js";

export const SYLLABUS_PAGE_LIMIT = 30;
const MAX_LINE = 1_000;
const OUTLINE_PATTERN =
  /\b(syllabus|syllabi|course[ _-]+outline|course[ _-]+information(?:[ _-]+sheet)?)\b/i;
const PREVIEW_PATTERN = /\b(quiz|template|example|sample|assignment|worksheet)\b/i;
const GRADE_HEADING =
  /^(?:(?:course\s+)?(?:grading|grade|evaluation|assessment)(?:\s+(?:scheme|breakdown|weights|distribution|components|criteria|summary))?|grade\s+calculation)$/i;
const GRADE_TABLE_HEADER =
  /^(?:assessment|component|evaluation(?: item)?|activity|deliverable)\s*(?:[|:\t]\s*|\s+)(?:weight(?:ing)?\s*(?:\(%\)|%)?|percent(?:age)?(?:\s+of\s+(?:final\s+)?grade)?)$/i;
const UNSUPPORTED_GRADE_TEXT =
  /\b(keep\s+best|best\s+\d+\s+of|drop(?:ped|ping)?\s+(?:the\s+)?(?:lowest|\d+)|bonus|extra credit|must (?:pass|obtain|earn|achieve|score)|hurdle|reweight(?:ed|ing)?|alternative grading|whichever (?:is )?(?:higher|greater)|if .{0,60}(?:final|midterm).{0,60}(?:higher|greater)|(?:grading )?(?:scheme|option) [ab12]|lowest .{0,40} dropped|optional\s+(?:exam|assignment|quiz))\b/i;

export interface SyllabusPage {
  pageNumber: number;
  heading?: string | undefined;
  textContent: string;
}
type Fact = CourseSyllabus["facts"][number];
type GradedRow = { title: string; weight: number };

const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const sameAssessmentTitle = (a: string, b: string) => normalize(a) === normalize(b);

export function isNamedSyllabus(material: Pick<CourseMaterial, "fileName" | "title">): boolean {
  const name = `${material.title} ${material.fileName}`.replace(/[_-]/g, " ");
  return OUTLINE_PATTERN.test(name) && !PREVIEW_PATTERN.test(name);
}

export function canScanSyllabus(material: CourseMaterial): boolean {
  return Boolean(
    material.courseId &&
    material.sha256 &&
    material.downloadState === "indexed" &&
    material.pageCount > 0 &&
    (!isPdfDocument(material.mimeType, material.fileName) ||
      (material.pdfTextVersion ?? 0) >= PDF_TEXT_VERSION),
  );
}

function headingText(text: string): string {
  return text
    .replace(/^#{1,6}\s*/, "")
    .replace(/^\|\s*|\s*\|$/g, "")
    .replace(/[:\s]+$/, "")
    .trim();
}

export function isOutlineCandidate(
  material: Pick<CourseMaterial, "fileName" | "title">,
  pages: readonly SyllabusPage[],
): boolean {
  if (PREVIEW_PATTERN.test(`${material.title} ${material.fileName}`.replace(/[_-]/g, " ")))
    return false;
  if (isNamedSyllabus(material)) return true;
  const first = pages[0];
  // Header recognition rather than a mention in a paragraph or a module name.
  return Boolean(
    first &&
    [first.heading ?? "", ...first.textContent.slice(0, 900).split(/\r?\n/).slice(0, 8)]
      .map(headingText)
      .some((s) => /^(?:syllabus|course outline|course information sheet)$/i.test(s)),
  );
}

function category(line: string): string | undefined {
  if (
    /^(?:instructor|lecturer|course coordinator|teaching assistants?|office hours|contact|email|e-mail)\s*[:—-]\s*\S/i.test(
      line,
    )
  )
    return "Contact";
  if (/^(?:required textbook|textbook|course materials|readings?)\s*[:—-]\s*\S/i.test(line))
    return "Reading";
  if (
    /^(?:class|lecture|lab|tutorial|schedule|exam (?:time|date)|due date)(?:\s+(?:schedule|time|dates?))?\s*[:—-]\s*\S/i.test(
      line,
    )
  )
    return "Schedule";
  if (
    /^(?:(?:late|extension|attendance|participation|academic integrity|missed assessment|exam|deferred exam)(?:\s+\w+){0,3}\s*[:—-]\s*\S)/i.test(
      line,
    )
  )
    return "Policy";
  if (UNSUPPORTED_GRADE_TEXT.test(line)) return "Grading rule (review manually)";
  return undefined;
}

function gradingRow(line: string): { title: string; weight: number } | undefined {
  const m = /^(.{1,110}?)(?:\s*[|:\t–—]\s*|\s+)(\d{1,3}(?:\.\d{1,2})?)\s*%$/.exec(line);
  if (!m) return;
  const title = m[1]!.trim();
  const weight = Number(m[2]);
  if (
    !/[\p{L}]/u.test(title) ||
    weight <= 0 ||
    weight > 100 ||
    /\b(total|subtotal|or|either|if|optional|bonus|each|of\s+\d+)\b/i.test(title)
  )
    return;
  return { title, weight };
}

function assemblePlan(
  rows: readonly GradedRow[],
  assessments: readonly Assessment[],
  ambiguous: boolean,
): GradePlan | undefined {
  if (
    ambiguous ||
    rows.length < 2 ||
    rows.length > 50 ||
    rows.reduce((sum, r) => sum + Math.round(r.weight * 100), 0) !== 10_000
  )
    return;
  const components: GradePlan["components"] = [];
  const used = new Set<Assessment["id"]>();
  for (const row of rows) {
    const matches = assessments.filter((a) => sameAssessmentTitle(a.title, row.title));
    const match = matches[0];
    // Never guess which row a grouped category, absent assessment or duplicate name refers to.
    if (!match || matches.length !== 1 || used.has(match.id)) return;
    used.add(match.id);
    components.push({
      name: row.title,
      weight: row.weight,
      items: [{ title: match.title, assessmentId: match.id }],
    });
  }
  const parsed = GradePlanSchema.safeParse({ components, minimums: [] });
  return parsed.success ? parsed.data : undefined;
}

/** Exact quotes and page numbers are retained; section detection never changes the quoted text. */
export function extractSyllabusDraft(
  pages: readonly SyllabusPage[],
  assessments: readonly Assessment[],
) {
  let inGrades = false;
  let ambiguous = false;
  let remaining = 120_000;
  const gradeRows: GradedRow[] = [];
  const facts: Fact[] = [];
  const seen = new Set<string>();
  const record = (fact: Fact) => {
    const key = `${fact.page}:${fact.detail}`;
    if (seen.has(key) || facts.length >= 60) return false;
    seen.add(key);
    facts.push(fact);
    return true;
  };
  for (const page of pages.slice(0, SYLLABUS_PAGE_LIMIT)) {
    if (page.heading) inGrades = GRADE_HEADING.test(headingText(page.heading));
    // A partial scan can still quote facts but cannot assert this is the complete grade scheme.
    if (page.textContent.length > remaining) ambiguous = true;
    const text = page.textContent.slice(0, remaining);
    remaining -= text.length;
    for (const raw of text.split(/\r?\n/)) {
      const detail = raw.trim();
      if (!detail || detail.length > MAX_LINE) {
        if (detail.length > MAX_LINE) ambiguous = true;
        continue;
      }
      const line = headingText(detail);
      if (GRADE_HEADING.test(line) || GRADE_TABLE_HEADER.test(line)) {
        inGrades = true;
        continue;
      }
      if (/^[-|:\s]+$/.test(line)) continue;
      if (UNSUPPORTED_GRADE_TEXT.test(line)) ambiguous = true;
      if (inGrades) {
        const grade = gradingRow(line);
        if (grade) {
          const fact = { topic: "Grade weight", detail, page: page.pageNumber };
          if (record(fact)) gradeRows.push(grade);
          else ambiguous = true;
          continue;
        }
        if (/\b(?:total|subtotal)\b/i.test(line) && /\d\s*%/.test(line)) continue;
        if (/\d\s*%/.test(line)) ambiguous = true;
        inGrades = false;
      }
      // A percentage outside explicit grading rows might be a hurdle or a second scheme.
      if (/\d\s*%/.test(line)) ambiguous = true;
      const topic = category(line);
      if (topic) record({ topic, detail, page: page.pageNumber });
    }
    if (!remaining) break;
  }
  if (pages.length > SYLLABUS_PAGE_LIMIT) ambiguous = true;
  const plan = assemblePlan(gradeRows, assessments, ambiguous);
  return {
    facts,
    ...(plan ? { plan } : {}),
    gradeWeightsNeedReview: gradeRows.length > 0 && !plan,
  };
}
