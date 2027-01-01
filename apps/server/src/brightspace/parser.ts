import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  Announcement,
  Assessment,
  AssessmentId,
  CategoryId,
  Course,
  CourseColor,
  CourseGradingRules,
  CourseId,
  DueAt,
  GradeCategory,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import {
  applyDropRulesToCourse,
  brightspaceDropboxUrl,
  brightspaceQuizUrl,
  cleanAssessmentTitle,
  cleanCourseTitle,
  createQuoteAnchor,
  detectCourseCode,
  extractCompanionShellInfo,
  extractMcMasterCourseCode,
  extractWaterlooCourseCode,
  extractWesternCourseCode,
  getUniversity,
  htmlToPlainText,
  inferAssessmentKind,
  mcmasterTermFromAccess,
  mcmasterTermFromText,
  isAssessmentMissed,
  isDueAtInPast,
  isLeftoverDate,
  categoryNamesItem,
  mergeActivityDuplicates,
  normalizeActivityName,
  parseAcademicTerm,
  parseBrightspaceAnnouncements,
  parseDueAt,
  parseSyllabusDropRules,
  selectCurrentTermCourses,
  type CompletionLookup,
  type CurrentTermSelectionOptions,
  type LmsCompletion,
  type EnrollmentCandidate,
  type SemesterOrgUnit,
  type SyncedActivity,
} from "@hayzen/core";
import type { RetiredAssessment } from "../interfaces.js";

const COURSE_COLORS: readonly CourseColor[] = ["denim", "moss", "ochre", "plum", "rose"];

const D2lIdSchema = z
  .union([z.string().regex(/^\d+$/), z.number().int().positive()])
  .transform(String);

function extractRichText(val: unknown): string {
  if (typeof val === "string") return htmlToPlainText(val).slice(0, 20_000);
  const obj = val as { Text?: unknown; Html?: unknown } | null;
  if (typeof obj?.Text === "string" && obj.Text.trim()) return obj.Text.trim().slice(0, 20_000);
  if (typeof obj?.Html === "string") return htmlToPlainText(obj.Html).slice(0, 20_000);
  return "";
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export interface ParsedEnrollment extends EnrollmentCandidate {
  readonly orgId: string;
  readonly code: string;
  readonly name: string;
  readonly term: string;
  readonly canAccess: boolean;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly rawName?: string;
  readonly rawCode?: string;
  readonly orgUnitTypeId?: number;
  readonly isActive?: boolean;
  readonly pinDate?: string;
  readonly semesterId?: string;
  readonly hasGradebook?: boolean;
}

const MyEnrollmentsPageSchema = z.object({
  Items: z
    .array(
      z.object({
        OrgUnit: z.object({
          Id: D2lIdSchema,
          Name: z.string(),
          Code: z.string().nullable().optional(),
          Type: z
            .object({
              Id: z.number().int().optional(),
              Code: z.string().nullable().optional(),
              Name: z.string().nullable().optional(),
            })
            .nullable()
            .optional(),
        }),
        Access: z.object({
          CanAccess: z.boolean(),
          IsActive: z.boolean().optional(),
          StartDate: z.string().nullable().optional(),
          EndDate: z.string().nullable().optional(),
        }),
        PinDate: z.string().nullable().optional(),
      }),
    )
    .max(1000),
  PagingInfo: z.object({
    Bookmark: z.string().nullable().optional(),
    HasMoreItems: z.boolean(),
  }),
});

export function parseBrightspaceEnrollments(
  raw: unknown,
  universityId?: UniversityId,
): {
  readonly enrollments: ParsedEnrollment[];
  /** Every org unit on the page, including closed courses the student is still enrolled in. */
  readonly orgIds: string[];
  readonly bookmark: string;
  readonly hasMore: boolean;
} {
  const page = MyEnrollmentsPageSchema.parse(raw);
  const lms = universityId ? getUniversity(universityId).lms : undefined;
  const fiveDigitCourseCodes =
    lms?.driver === "brightspace_d2l" && (lms.fiveDigitCourseCodes ?? false);

  const enrollments: ParsedEnrollment[] = page.Items.filter((item) => item.Access.CanAccess).map(
    ({ OrgUnit: o, Access: a, PinDate }) => {
      const catalogCode =
        universityId === "western"
          ? (extractWesternCourseCode(o.Name) ?? extractWesternCourseCode(o.Code ?? ""))
          : universityId === "mcmaster"
            ? (extractMcMasterCourseCode(o.Name) ?? extractMcMasterCourseCode(o.Code ?? ""))
            : universityId === "waterloo"
              ? extractWaterlooCourseCode(o.Code ?? "")
              : null;
      const detectedCode =
        catalogCode ?? detectCourseCode([o.Name, o.Code ?? undefined], fiveDigitCourseCodes);
      const code = (detectedCode || o.Code || `COURSE ${o.Id}`).slice(0, 40);
      const parsedTerm =
        universityId === "mcmaster"
          ? (mcmasterTermFromText(o.Name) ?? mcmasterTermFromText(o.Code ?? undefined))
          : (parseAcademicTerm(o.Name) ?? (o.Code ? parseAcademicTerm(o.Code) : null));
      const inferredTerm =
        universityId === "mcmaster" && catalogCode && !parsedTerm
          ? mcmasterTermFromAccess(a.StartDate ?? undefined, a.EndDate ?? undefined)
          : null;
      return {
        orgId: o.Id,
        code,
        ...(catalogCode ? { catalogCode } : {}),
        name: cleanCourseTitle(o.Name, code).slice(0, 180),
        ...(universityId === "mcmaster" && parsedTerm ? { academicTerm: parsedTerm } : {}),
        term: parsedTerm?.label ?? inferredTerm ?? "Current Semester",
        canAccess: true,
        rawName: o.Name,
        ...(o.Code ? { rawCode: o.Code } : {}),
        ...(o.Type?.Id !== undefined ? { orgUnitTypeId: o.Type.Id } : {}),
        ...(a.IsActive !== undefined ? { isActive: a.IsActive } : {}),
        ...(a.StartDate ? { startDate: a.StartDate } : {}),
        ...(a.EndDate ? { endDate: a.EndDate } : {}),
        ...(PinDate ? { pinDate: PinDate } : {}),
      };
    },
  );

  return {
    enrollments,
    orgIds: page.Items.map((item) => item.OrgUnit.Id),
    bookmark: page.PagingInfo.Bookmark || "",
    hasMore: page.PagingInfo.HasMoreItems,
  };
}

/** Parse D2L parent Semester org units (`/d2l/api/lp/{ver}/enrollments/myenrollments/?orgUnitTypeId=5`). */
export function parseBrightspaceSemesters(raw: unknown): SemesterOrgUnit[] {
  const parsed = MyEnrollmentsPageSchema.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data.Items.map(({ OrgUnit: o, Access: a }) => ({
    orgId: o.Id,
    name: o.Name,
    ...(o.Code ? { code: o.Code } : {}),
    ...(a.StartDate ? { startDate: a.StartDate } : {}),
    ...(a.EndDate ? { endDate: a.EndDate } : {}),
    ...(a.IsActive !== undefined ? { isActive: a.IsActive } : {}),
  }));
}

/** Select only the current-term academic courses from Brightspace enrollments. */
export function selectCurrentTermEnrollments(
  enrollments: ReadonlyArray<ParsedEnrollment>,
  options?: CurrentTermSelectionOptions,
): ParsedEnrollment[] {
  return selectCurrentTermCourses(enrollments, options);
}

export function enrollmentToCourse(
  e: ParsedEnrollment,
  index: number,
  universityId: UniversityId,
): Course {
  // If a standalone Lab/Tutorial shell has no parent lecture course, label it clearly so it never looks like a duplicate lecture.
  const compInfo =
    extractCompanionShellInfo(e.rawName ?? e.name) ??
    extractCompanionShellInfo(e.rawCode ?? e.code);
  const labelAlreadyPresent =
    compInfo != null &&
    new RegExp(`\\b(?:${compInfo.kind}|${compInfo.section})\\b`, "i").test(e.name);
  const name =
    compInfo && !labelAlreadyPresent ? `${e.name} (${compInfo.kind} ${compInfo.section})` : e.name;

  return {
    id: `course_bs_${e.orgId}` as CourseId,
    code: e.code,
    name,
    color: COURSE_COLORS[index % COURSE_COLORS.length] ?? "denim",
    term: e.term,
    universityId,
    brightspaceOrgId: e.orgId,
  };
}

export interface GradebookCategoryMeta {
  readonly id?: string;
  readonly name?: string;
  readonly weight: number | null;
  readonly excluded: boolean;
  readonly drops: number;
  readonly dropLowest: number;
  readonly dropHighest: number;
  readonly weightDistributionType?: number | null;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly weight: number | null;
    readonly counts: boolean;
  }>;
}

export interface GradebookMeta {
  readonly system: "weighted" | "points" | "formula" | "unknown";
  readonly categories: ReadonlyArray<GradebookCategoryMeta> | null;
}

const finiteNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const nonNegInt = (v: unknown): number => {
  const n = finiteNum(v);
  return n !== null && n > 0 ? Math.floor(n) : 0;
};

export function parseBrightspaceGradebook(setup: unknown, categories: unknown): GradebookMeta {
  const rawSystem = (setup as { GradingSystem?: unknown } | null)?.GradingSystem;
  const system =
    rawSystem === "Weighted"
      ? "weighted"
      : rawSystem === "Points"
        ? "points"
        : rawSystem === "Formula"
          ? "formula"
          : "unknown";
  const parsedCats = z.array(z.record(z.string(), z.unknown())).max(500).safeParse(categories);
  return {
    system,
    categories: parsedCats.success
      ? parsedCats.data.map((c, idx) => {
          const dropLowest = nonNegInt(
            c.NumberOfLowestToDrop ?? c.NumberOfLowestNonBonusItemsToDrop ?? c.DropLowest,
          );
          const dropHighest = nonNegInt(
            c.NumberOfHighestToDrop ?? c.NumberOfHighestNonBonusItemsToDrop ?? c.DropHighest,
          );
          const rawName =
            typeof c.Name === "string" && c.Name.trim()
              ? c.Name.trim()
              : typeof c.ShortName === "string" && c.ShortName.trim()
                ? c.ShortName.trim()
                : undefined;
          return {
            id: c.Id != null ? String(c.Id) : String(idx + 1),
            ...(rawName ? { name: rawName } : {}),
            weight: finiteNum(c.Weight),
            excluded: c.ExcludeFromFinalGrade === true,
            dropLowest,
            dropHighest,
            drops: dropLowest + dropHighest,
            weightDistributionType: finiteNum(c.WeightDistributionType),
            items: (Array.isArray(c.Grades) ? (c.Grades as Record<string, unknown>[]) : [])
              .filter((g) => g && g.Id != null)
              .map((g) => ({
                id: String(g.Id),
                ...(typeof g.Name === "string" && g.Name.trim() ? { name: g.Name.trim() } : {}),
                weight: finiteNum(g.Weight),
                counts: g.IsBonus !== true && g.ExcludeFromFinalGradeCalculation !== true,
              })),
          };
        })
      : null,
  };
}

export interface BrightspaceGradingBuild {
  readonly grading?: CourseGradingRules;
  readonly categoryByGradeId: ReadonlyMap<
    string,
    {
      readonly categoryId: CategoryId;
      readonly categoryWeight?: number;
      readonly perItemWeight?: number;
    }
  >;
  readonly categoryByTitle: ReadonlyMap<
    string,
    {
      readonly categoryId: CategoryId;
      readonly categoryWeight?: number;
      readonly perItemWeight?: number;
    }
  >;
}

/**
 * Derive structured `CourseGradingRules` (categories + `dropLowest`) and per-item category links
 * from a confirmed Brightspace Weighted gradebook setup. Never guesses weights in Points/Formula mode.
 */
export function buildBrightspaceGradingRules(
  book: GradebookMeta,
  orgId: string,
): BrightspaceGradingBuild {
  const categoryByGradeId = new Map<
    string,
    {
      readonly categoryId: CategoryId;
      readonly categoryWeight?: number;
      readonly perItemWeight?: number;
    }
  >();
  const categoryByTitle = new Map<
    string,
    {
      readonly categoryId: CategoryId;
      readonly categoryWeight?: number;
      readonly perItemWeight?: number;
    }
  >();

  if (book.system !== "weighted" || !book.categories || book.categories.length === 0) {
    return { categoryByGradeId, categoryByTitle };
  }

  const categories: GradeCategory[] = [];
  let totalCategoryWeight = 0;

  for (let idx = 0; idx < book.categories.length; idx++) {
    const c = book.categories[idx]!;
    if (c.excluded || c.weight === null || c.weight <= 0 || c.weight > 100) continue;
    // Skip categories with drop-highest (unsupported by drop-lowest model)
    if (c.dropHighest > 0) continue;

    const countedItems = c.items.filter((i) => i.counts);
    if (countedItems.length === 0) continue;

    totalCategoryWeight += c.weight;
    if (totalCategoryWeight > 100.5) {
      return { categoryByGradeId: new Map(), categoryByTitle: new Map() };
    }

    const catId = `cat_bs_${orgId}_${c.id ?? idx + 1}` as CategoryId;
    const weightedItems = countedItems.filter((i) => i.weight !== null && i.weight > 0);
    const weightSum = weightedItems.reduce((s, i) => s + (i.weight ?? 0), 0);
    const allEqual =
      c.weightDistributionType === 2 ||
      weightedItems.every(
        (i) => Math.abs((i.weight ?? 0) - (weightedItems[0]!.weight ?? 0)) < 0.05,
      );

    const useWeighted =
      c.dropLowest === 0 &&
      !allEqual &&
      weightedItems.length === countedItems.length &&
      (Math.abs(weightSum - 100) < 0.5 || Math.abs(weightSum - c.weight) < 0.5);

    const cat: GradeCategory = {
      id: catId,
      name: (c.name || `Category ${idx + 1}`).slice(0, 120),
      weight: Math.round(c.weight * 100) / 100,
      dropLowest: c.dropLowest,
      itemWeighting: useWeighted ? "weighted" : "equal",
    };
    categories.push(cat);

    const countedSlots = Math.max(1, countedItems.length - c.dropLowest);
    const equalPerItem = Math.round((c.weight / countedSlots) * 100) / 100;

    for (const item of countedItems) {
      const sharePct =
        useWeighted && item.weight !== null
          ? Math.abs(weightSum - 100) < 0.5
            ? Math.round(item.weight * 100) / 100
            : Math.round((item.weight / c.weight) * 100 * 100) / 100
          : undefined;
      const perItemWeight =
        useWeighted && sharePct !== undefined
          ? Math.round(((c.weight * sharePct) / 100) * 100) / 100
          : equalPerItem;
      const link = {
        categoryId: catId,
        ...(sharePct !== undefined ? { categoryWeight: sharePct } : {}),
        perItemWeight,
      };
      categoryByGradeId.set(item.id, link);
      if (item.name) {
        categoryByTitle.set(cleanAssessmentTitle(item.name).toLowerCase(), link);
      }
    }
  }

  // Only emit structured grading rules when at least one category has a drop rule or explicit category structure
  const hasDropRules = categories.some((c) => c.dropLowest > 0);
  if (categories.length === 0 || (!hasDropRules && categories.length === 0)) {
    return { categoryByGradeId, categoryByTitle };
  }

  return {
    grading: { categories },
    categoryByGradeId,
    categoryByTitle,
  };
}

/**
 * Only trust weights when Brightspace confirms a Weighted gradebook with fixed item shares <= 100%
 * (DESIGN.md rule 7: never guess weights from Points or Formula gradebooks).
 */
export function computeTrustedWeights(
  rows: ReadonlyArray<Record<string, unknown>>,
  book: GradebookMeta,
): Map<string, number> {
  const shares = new Map<string, number>();
  if (book.system !== "weighted") return shares;
  if (book.categories === null && rows.some((r) => r.GradeObjectType === 9)) {
    // Without the categories, an item's weight could be a share of its category. It is a share of the course only
    // if the items add up to what their category rows are worth: 23 / 23 + 0 / 0 in a category of 46.
    const sum = (type: number) =>
      rows
        .filter((r) => r.GradeObjectType === type)
        .reduce((n, r) => n + (finiteNum(r.WeightedDenominator) ?? 0), 0);
    if (sum(9) <= 0 || Math.abs(sum(1) - sum(9)) > 0.5) return shares;
  }

  const inCategory = new Map<string, number | null>();
  for (const c of book.categories ?? []) {
    const counted = c.items.filter((i) => i.counts && i.weight !== null);
    const sum = counted.reduce((n, i) => n + (i.weight ?? 0), 0);
    const scale =
      c.excluded || c.drops > 0 || c.weight === null || counted.length === 0
        ? null
        : Math.abs(sum - 100) < 0.5
          ? c.weight / 100
          : Math.abs(sum - c.weight) < 0.5
            ? 1
            : null;
    for (const i of c.items) {
      inCategory.set(
        i.id,
        scale !== null && i.counts && i.weight !== null ? i.weight * scale : null,
      );
    }
  }

  let total = (book.categories ?? []).reduce((n, c) => n + (c.excluded ? 0 : (c.weight ?? 0)), 0);
  for (const r of rows) {
    if (r.GradeObjectType !== 1 || r.GradeObjectIdentifier == null) continue;
    const key = String(r.GradeObjectIdentifier);
    if (inCategory.has(key)) {
      const w = inCategory.get(key);
      if (w) shares.set(key, Math.round(w * 100) / 100);
      continue;
    }
    const w = finiteNum(r.WeightedDenominator);
    if (w !== null && w > 0 && w <= 100) {
      shares.set(key, Math.round(w * 100) / 100);
      total += w;
    }
  }
  return total > 100.5 ? new Map() : shares;
}

/** "Test 4" → "test": the series a numbered item belongs to. Practice and bonus work is in none. */
function gradeSeries(name: string): string | null {
  if (/\b(?:practice|bonus|optional|ungraded|sample|extra)\b/i.test(name)) return null;
  const base = /^(\D*?)[\s#:._-]*\d+\b/.exec(name)?.[1]?.trim().toLowerCase();
  return base ? base : null;
}

const pointsPercent = (r: Record<string, unknown>): number | null => {
  const n = finiteNum(r.PointsNumerator);
  const d = finiteNum(r.PointsDenominator);
  return n !== null && d !== null && d > 0 && n >= 0 && n <= d * 1.5
    ? Math.round((n / d) * 10_000) / 100
    : null;
};

/**
 * Grade ids Brightspace dropped. It sends no "dropped" flag: the grade keeps its points and gets 0 / 0 weight, which
 * is also what an item outside the final grade looks like. So a drop also needs a sibling that does count: one in
 * the same category when that category drops grades, or, for students who can't read the categories, one in the same
 * numbered series ("Test 1" beside "Test 4") with none of them scoring lower.
 */
export function findDroppedGradeIds(
  rows: ReadonlyArray<Record<string, unknown>>,
  book: GradebookMeta,
  modeledDropLowestIds?: ReadonlySet<string>,
): ReadonlySet<string> {
  const dropped = new Set<string>();
  if (book.system !== "weighted") return dropped;
  const categoryOf = new Map((book.categories ?? []).flatMap((c) => c.items.map((i) => [i.id, c])));
  const graded = rows.flatMap((r) => {
    const score = r.GradeObjectType === 1 ? pointsPercent(r) : null;
    if (score === null || r.GradeObjectIdentifier == null || typeof r.GradeObjectName !== "string")
      return [];
    const weightless =
      (finiteNum(r.WeightedDenominator) ?? 0) === 0 && (finiteNum(r.WeightedNumerator) ?? 0) === 0;
    const id = String(r.GradeObjectIdentifier);
    return [{ id, score, weightless, series: gradeSeries(r.GradeObjectName) }];
  });
  for (const g of graded) {
    if (!g.weightless) continue;
    const category = categoryOf.get(g.id);
    if (category) {
      if (modeledDropLowestIds?.has(g.id)) continue;
      const counts = category.items.find((i) => i.id === g.id)?.counts && !category.excluded;
      const sibling = graded.some((o) => !o.weightless && categoryOf.get(o.id) === category);
      if (counts && category.drops > 0 && sibling) dropped.add(g.id);
      continue;
    }
    const counting = graded.filter((o) => !o.weightless && o.series === g.series);
    if (g.series && counting.length > 0 && counting.every((o) => o.score >= g.score))
      dropped.add(g.id);
  }
  return dropped;
}

function unwrapList(raw: unknown): Record<string, unknown>[] {
  const list =
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    Array.isArray((raw as { Objects?: unknown }).Objects)
      ? (raw as { Objects: unknown[] }).Objects
      : raw;
  const parsed = z.array(z.record(z.string(), z.unknown())).max(2000).safeParse(list);
  return parsed.success ? parsed.data : [];
}

/** Final calculated, final adjusted and category rows (D2L `GRADEOBJ_T`) total other grades; they are not work. */
const GRADEBOOK_TOTAL_TYPES: ReadonlySet<unknown> = new Set([7, 8, 9]);

export function parseCourseBrightspacePayload(input: {
  readonly course: Course;
  readonly universityId: UniversityId;
  readonly timezone: string;
  readonly observedAt: string;
  readonly announcementsRaw?: unknown;
  readonly assignmentsRaw?: unknown;
  readonly quizzesRaw?: unknown;
  readonly gradesRaw?: unknown;
  readonly gradebook?: GradebookMeta;
  readonly syllabusText?: string;
  /** Per-student completion from Brightspace "Work To Do"; items it covers become tracked. */
  readonly completions?: CompletionLookup;
}): {
  readonly assessments: Assessment[];
  readonly announcements: Announcement[];
  readonly sources: Source[];
  readonly grading?: CourseGradingRules;
  /** Dropbox, quiz or grade entries that are not separate work: folded items, hidden quizzes and gradebook totals. */
  readonly absorbed: ReadonlyArray<RetiredAssessment>;
} {
  const origin = getUniversity(input.universityId).brightspaceOrigin ?? "";
  const orgId = input.course.brightspaceOrgId ?? input.course.id;
  const courseHome = `${origin}/d2l/home/${orgId}`;
  const observedMs = Date.parse(input.observedAt);
  const observedNow = Number.isFinite(observedMs) ? new Date(observedMs) : new Date();
  const assessments: Assessment[] = [];
  const sources: Source[] = [];
  const byGradeItemId = new Map<string, Assessment>();
  const activityOf = new Map<Assessment, SyncedActivity>();
  const gradeItemsOf = new Map<Assessment, Set<string>>();
  const dueFromEndDateOf = new Set<Assessment>();
  const linkGradeItem = (a: Assessment, gid: string) => {
    const set = gradeItemsOf.get(a) ?? new Set<string>();
    set.add(gid);
    gradeItemsOf.set(a, set);
  };
  const gradeItemIdOf = (v: unknown): string | null =>
    (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && /^\d+$/.test(v))
      ? String(v)
      : null;
  /** No dates at all when the work ended in an earlier offering of the course. */
  const currentDates = (
    dates: Partial<Record<"due" | "availableFrom" | "closesAt", DueAt | undefined>>,
  ) => {
    const ends = [dates.due, dates.closesAt].filter((d) => d !== undefined);
    const leftover =
      ends.length > 0 && ends.every((d) => isLeftoverDate(d, input.course.term, observedNow));
    return leftover ? {} : dates;
  };
  const startsLater = (v: unknown): boolean => {
    const ms = typeof v === "string" ? Date.parse(v) : NaN;
    return Number.isFinite(ms) && ms > observedNow.getTime();
  };
  /** LMS-tracked status: excused when exempt, submitted once completed, otherwise the date-based guess. */
  const trackedFields = (completion: LmsCompletion | undefined) =>
    completion
      ? {
          submissionTracked: true as const,
          ...(completion.completedAt ? { submittedAt: completion.completedAt } : {}),
        }
      : {};
  const resolveState = (
    draft: Assessment,
    completion: LmsCompletion | undefined,
  ): Assessment["state"] => {
    if (completion?.exempt) return "excused";
    if (completion?.completedAt) return "submitted";
    return isAssessmentMissed(draft, observedNow, input.timezone) ? "missed" : "upcoming";
  };

  // Announcements -> structured course announcements + official sources (HTML stripped, bounded, zero classmate data)
  const parsedAnnouncements = parseBrightspaceAnnouncements(input.announcementsRaw, {
    courseId: input.course.id,
    orgId,
    origin,
    observedAt: input.observedAt,
  });
  const announcements: Announcement[] = [];
  for (const { announcement, fullBody } of parsedAnnouncements) {
    announcements.push(announcement);
    const quote = announcement.body.slice(0, 420) || announcement.title;
    const srcId = announcement.sourceId ?? (`src_bs_${orgId}_ann_${announcement.id}` as SourceId);
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_announcement",
      title: announcement.title.slice(0, 300),
      quote,
      fullText: fullBody,
      anchor: createQuoteAnchor(fullBody, quote),
      location: `Brightspace · ${input.course.code} · Announcements`,
      url: announcement.url ?? courseHome,
      observedAt: announcement.postedAt,
      authority: "official",
      contentHash: sha256(
        JSON.stringify({ title: announcement.title, fullBody, postedAt: announcement.postedAt }),
      ),
    });
  }

  // Several folders (or quizzes) can share one name; Work To Do then needs a due-date match.
  const namesSeenTwice = (rows: ReadonlyArray<Record<string, unknown>>) => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (typeof r.Name !== "string") continue;
      const key = normalizeActivityName(r.Name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return (name: string) => (counts.get(normalizeActivityName(name)) ?? 0) > 1;
  };

  // Assignments (Dropboxes)
  const assignmentRows = unwrapList(input.assignmentsRaw);
  const folderNameShared = namesSeenTwice(assignmentRows);
  for (const r of assignmentRows) {
    if (r.Id == null || typeof r.Name !== "string" || !r.Name.trim()) continue;
    const idStr = String(r.Id);
    const title = cleanAssessmentTitle(r.Name);
    const availability =
      r.Availability && typeof r.Availability === "object"
        ? (r.Availability as { EndDate?: unknown; StartDate?: unknown })
        : null;
    const { due, availableFrom, closesAt } = currentDates({
      due: parseDueAt(r.DueDate, input.timezone),
      availableFrom: parseDueAt(availability?.StartDate ?? r.StartDate, input.timezone),
      closesAt: parseDueAt(availability?.EndDate ?? r.EndDate, input.timezone),
    });
    const isClosed =
      r.IsHidden === true ||
      (closesAt !== undefined && isDueAtInPast(closesAt, observedNow, input.timezone));
    const submittable =
      r.IsHidden === true ? false : closesAt !== undefined ? !isClosed : undefined;
    const body = extractRichText(r.CustomInstructions);
    const srcId = `src_bs_${orgId}_asmt_${idStr}` as SourceId;
    const folderOpen =
      r.IsHidden !== true && !isClosed && !startsLater(availability?.StartDate ?? r.StartDate);
    const itemUrl = brightspaceDropboxUrl(origin, orgId, idStr, folderOpen);
    const completion = input.completions?.find(
      orgId,
      "dropbox",
      r.Name,
      typeof r.DueDate === "string" ? r.DueDate : undefined,
      folderNameShared(r.Name),
    );
    const fullText = `${r.Name}\n${due?.date ? `Due: ${due.date}\n` : ""}${body}`.trim();
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_assignment",
      title: r.Name.slice(0, 300),
      quote: fullText.slice(0, 400),
      fullText,
      location: `Brightspace · ${input.course.code} · Assignments`,
      url: itemUrl,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });
    const draft: Assessment = {
      id: `asmt_bs_${orgId}_drop_${idStr}` as AssessmentId,
      courseId: input.course.id,
      title,
      rawTitle: r.Name.slice(0, 300),
      kind: inferAssessmentKind(title),
      ...(due ? { due } : {}),
      ...(availableFrom ? { availableFrom } : {}),
      ...(closesAt ? { closesAt } : {}),
      ...(submittable !== undefined ? { submittable } : {}),
      ...trackedFields(completion),
      url: itemUrl,
      weight: null,
      score: null,
      state: "upcoming",
      sourceIds: [srcId],
      brightspaceKey: `${orgId}:assignment:${idStr}`,
    };
    const state = resolveState(draft, completion);
    const asmt: Assessment = {
      ...draft,
      state,
      ...(state === "missed" && draft.submittable === undefined ? { submittable: false } : {}),
    };
    assessments.push(asmt);
    activityOf.set(asmt, "dropbox");
    const gid = gradeItemIdOf(r.GradeItemId);
    if (gid) {
      byGradeItemId.set(gid, asmt);
      linkGradeItem(asmt, gid);
    }
  }

  // Quizzes
  const allQuizRows = unwrapList(input.quizzesRaw);
  const quizRows = allQuizRows.filter((r) => r.IsActive !== false);
  const quizNameShared = namesSeenTwice(quizRows);
  for (const r of quizRows) {
    if (r.QuizId == null || typeof r.Name !== "string" || !r.Name.trim()) continue;
    const idStr = String(r.QuizId);
    const title = cleanAssessmentTitle(r.Name);
    const availability =
      r.Availability && typeof r.Availability === "object"
        ? (r.Availability as { EndDate?: unknown; StartDate?: unknown })
        : null;
    const {
      due: explicitDue,
      availableFrom,
      closesAt,
    } = currentDates({
      due: parseDueAt(r.DueDate, input.timezone),
      availableFrom: parseDueAt(r.StartDate ?? availability?.StartDate, input.timezone),
      closesAt: parseDueAt(r.EndDate ?? availability?.EndDate, input.timezone),
    });
    const due = explicitDue ?? closesAt;
    const submittable =
      closesAt !== undefined ? !isDueAtInPast(closesAt, observedNow, input.timezone) : undefined;
    const body = extractRichText(r.Description);
    const srcId = `src_bs_${orgId}_quiz_${idStr}` as SourceId;
    const itemUrl = brightspaceQuizUrl(origin, orgId, idStr);
    const completion = input.completions?.find(
      orgId,
      "quiz",
      r.Name,
      typeof r.DueDate === "string" ? r.DueDate : undefined,
      quizNameShared(r.Name),
    );
    const fullText = `${r.Name}\n${due?.date ? `Due: ${due.date}\n` : ""}${body}`.trim();
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_quiz",
      title: r.Name.slice(0, 300),
      quote: fullText.slice(0, 400),
      fullText,
      location: `Brightspace · ${input.course.code} · Quizzes`,
      url: itemUrl,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });
    const draft: Assessment = {
      id: `asmt_bs_${orgId}_quiz_${idStr}` as AssessmentId,
      courseId: input.course.id,
      title,
      rawTitle: r.Name.slice(0, 300),
      kind: inferAssessmentKind(title),
      ...(due ? { due } : {}),
      ...(availableFrom ? { availableFrom } : {}),
      ...(closesAt ? { closesAt } : {}),
      ...(submittable !== undefined ? { submittable } : {}),
      ...trackedFields(completion),
      url: itemUrl,
      weight: null,
      score: null,
      state: "upcoming",
      sourceIds: [srcId],
      brightspaceKey: `${orgId}:quiz:${idStr}`,
    };
    const state = resolveState(draft, completion);
    const asmt: Assessment = {
      ...draft,
      state,
      ...(state === "missed" && draft.submittable === undefined ? { submittable: false } : {}),
    };
    assessments.push(asmt);
    activityOf.set(asmt, "quiz");
    if (!explicitDue && closesAt) dueFromEndDateOf.add(asmt);
    const gid = gradeItemIdOf(r.GradeItemId);
    if (gid) {
      byGradeItemId.set(gid, asmt);
      linkGradeItem(asmt, gid);
    }
  }

  // Grades -> merge into matching assessments by normalized title or add as graded assessment
  const gradeRows = unwrapList(input.gradesRaw);
  const effectiveBook: GradebookMeta = input.gradebook ?? { system: "unknown", categories: null };
  const trustedWeights = computeTrustedWeights(gradeRows, effectiveBook);
  const builtGrading = buildBrightspaceGradingRules(effectiveBook, orgId);
  // Categories already modeled with a drop-lowest rule recompute drops dynamically during simulation;
  // tagging an item with `drop: "lms"` there would freeze it as dropped even if future work scores lower.
  const modeledDropLowestIds = new Set<string>();
  if (builtGrading.grading) {
    for (const c of effectiveBook.categories ?? []) {
      if (c.excluded || c.dropLowest <= 0 || c.drops !== c.dropLowest) continue;
      for (const item of c.items) {
        if (item.counts && builtGrading.categoryByGradeId.has(item.id)) {
          modeledDropLowestIds.add(item.id);
        }
      }
    }
  }
  const droppedIds = findDroppedGradeIds(gradeRows, effectiveBook, modeledDropLowestIds);

  // Link any existing dropbox/quiz assessments that match a Brightspace category item by title
  for (const a of assessments) {
    const link = builtGrading.categoryByTitle.get(a.title.toLowerCase());
    if (link) {
      (a as { categoryId?: CategoryId }).categoryId = link.categoryId;
      if (link.categoryWeight !== undefined) {
        (a as { categoryWeight?: number }).categoryWeight = link.categoryWeight;
      }
      if (a.weight === null && link.perItemWeight !== undefined) {
        (a as { weight: number | null }).weight = link.perItemWeight;
      }
    }
  }

  const totals: { readonly id: string; readonly name: string }[] = [];
  for (const r of gradeRows) {
    if (r.GradeObjectIdentifier == null || typeof r.GradeObjectName !== "string") continue;
    const idStr = String(r.GradeObjectIdentifier);
    const n = finiteNum(r.PointsNumerator);
    const d = finiteNum(r.PointsDenominator);
    const score = r.GradeObjectType === 1 ? pointsPercent(r) : null;
    const drop = droppedIds.has(idStr) ? { drop: "lms" as const } : {};
    const displayedGrade =
      typeof r.DisplayedGrade === "string" ? htmlToPlainText(r.DisplayedGrade).slice(0, 120) : "";
    const feedback = extractRichText(r.Comments).slice(0, 4000);
    const title = cleanAssessmentTitle(r.GradeObjectName);
    const catLink =
      builtGrading.categoryByGradeId.get(idStr) ??
      builtGrading.categoryByTitle.get(title.toLowerCase());
    const weight = trustedWeights.get(idStr) ?? catLink?.perItemWeight ?? null;
    const srcId = `src_bs_${orgId}_grade_${idStr}` as SourceId;
    const fullText = `Grade: ${displayedGrade || "Not released"}${
      n !== null && d !== null ? ` (${n} / ${d})` : ""
    }${weight !== null ? `\nTrusted weight: ${weight}%` : ""}${feedback ? `\nFeedback: ${feedback}` : ""}`;
    sources.push({
      id: srcId,
      courseId: input.course.id,
      kind: "brightspace_grade",
      title: r.GradeObjectName.slice(0, 300),
      quote: fullText,
      fullText,
      location: `Brightspace · ${input.course.code} · Grades`,
      url: courseHome,
      observedAt: input.observedAt,
      authority: "official",
      contentHash: sha256(fullText),
    });

    if (GRADEBOOK_TOTAL_TYPES.has(r.GradeObjectType)) {
      totals.push({ id: idStr, name: r.GradeObjectName });
      continue;
    }

    // Link by grade item id first (dropbox/quiz `GradeItemId`), then by title: names often differ.
    // Different work can share a cleaned title, so an entry that has its own grade item is taken.
    const sameTitle = assessments.filter(
      (a) =>
        a.title.toLowerCase() === title.toLowerCase() && (gradeItemsOf.get(a)?.has(idStr) ?? true),
    );
    const match =
      byGradeItemId.get(idStr) ??
      sameTitle.find((a) => a.rawTitle === r.GradeObjectName) ??
      sameTitle[0];
    if (match) {
      linkGradeItem(match, idStr);
      if (feedback) (match as { feedback?: string }).feedback = feedback;
      if (score !== null) {
        (match as { score: number | null }).score = score;
        (match as { state: Assessment["state"] }).state = "graded";
      }
      if (displayedGrade) (match as { displayedGrade?: string }).displayedGrade = displayedGrade;
      Object.assign(match, drop);
      if (weight !== null) (match as { weight: number | null }).weight = weight;
      if (catLink) {
        (match as { categoryId?: CategoryId }).categoryId = catLink.categoryId;
        if (catLink.categoryWeight !== undefined) {
          (match as { categoryWeight?: number }).categoryWeight = catLink.categoryWeight;
        }
      }
      match.sourceIds.push(srcId);
    } else {
      const gradeOnly: Assessment = {
        id: `asmt_bs_${orgId}_grade_${idStr}` as AssessmentId,
        courseId: input.course.id,
        title,
        rawTitle: r.GradeObjectName.slice(0, 300),
        kind: inferAssessmentKind(title),
        weight,
        ...(catLink ? { categoryId: catLink.categoryId } : {}),
        ...(catLink?.categoryWeight !== undefined
          ? { categoryWeight: catLink.categoryWeight }
          : {}),
        score,
        ...(displayedGrade ? { displayedGrade } : {}),
        ...drop,
        ...(feedback ? { feedback } : {}),
        state: score !== null ? "graded" : "upcoming",
        sourceIds: [srcId],
        brightspaceKey: `${orgId}:grade:${idStr}`,
      };
      assessments.push(gradeOnly);
      activityOf.set(gradeOnly, "grade");
      linkGradeItem(gradeOnly, idStr);
    }
  }

  // A quiz and a "show your work" dropbox (or a gradebook entry) for the same work become one item.
  const deduped = mergeActivityDuplicates(
    assessments.map((a) => ({
      assessment: a,
      activity: activityOf.get(a) ?? "grade",
      gradeItemIds: [...(gradeItemsOf.get(a) ?? [])],
      ...(dueFromEndDateOf.has(a) ? { dueFromEndDate: true } : {}),
    })),
  );

  const foldedInto = new Map(deduped.absorbed.map((r) => [r.id, r.into]));
  const byGradeItem = new Map<string, AssessmentId>();
  for (const [a, ids] of gradeItemsOf) {
    for (const gid of ids) byGradeItem.set(gid, foldedInto.get(a.id) ?? a.id);
  }
  const absorbed: RetiredAssessment[] = [...deduped.absorbed];
  // Once a quiz is hidden only its grade is listed, so the grade takes over what the quiz row held.
  for (const r of allQuizRows) {
    const gid = r.IsActive === false && r.QuizId != null ? gradeItemIdOf(r.GradeItemId) : null;
    const into = gid ? byGradeItem.get(gid) : undefined;
    if (into) absorbed.push({ id: `asmt_bs_${orgId}_quiz_${r.QuizId}` as AssessmentId, into });
  }
  for (const { id, name } of totals) {
    const category =
      effectiveBook.categories?.find((c) => c.id === id) ??
      effectiveBook.categories?.find((c) => c.name === name.trim());
    const counted = category?.items.filter((i) => i.counts) ?? [];
    const only = counted.length === 1 ? counted[0] : undefined;
    const into =
      only?.name && categoryNamesItem(name, only.name) ? byGradeItem.get(only.id) : undefined;
    absorbed.push({
      id: `asmt_bs_${orgId}_grade_${id}` as AssessmentId,
      into: into ?? null,
      ...(into ? { title: cleanAssessmentTitle(name) } : {}),
    });
  }

  // Combine Brightspace gradebook rules with any drop-lowest rules found in syllabus or announcement text
  let resolvedCourse: Course =
    builtGrading.grading && builtGrading.grading.categories.length > 0
      ? { ...input.course, grading: builtGrading.grading }
      : input.course;
  let finalAssessments = deduped.assessments;

  const syllabusCorpus = [
    input.syllabusText ?? "",
    ...sources
      .filter((s) => s.kind === "brightspace_announcement" || s.kind === "syllabus")
      .map((s) => s.fullText ?? s.quote),
  ]
    .filter(Boolean)
    .join("\n");

  const syllabusDropRules = parseSyllabusDropRules(syllabusCorpus);
  if (syllabusDropRules.length > 0) {
    const applied = applyDropRulesToCourse(resolvedCourse, finalAssessments, syllabusDropRules);
    resolvedCourse = applied.course;
    finalAssessments = applied.assessments;
  }

  const finalGrading = resolvedCourse.grading;

  return {
    assessments: finalAssessments,
    announcements,
    sources,
    ...(finalGrading ? { grading: finalGrading } : {}),
    absorbed,
  };
}
