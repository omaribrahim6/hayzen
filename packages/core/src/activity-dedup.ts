import type { Assessment, AssessmentId, DueAt } from "@hayzen/contracts";
import { dueSortKeyMs } from "./time.js";

/**
 * Courses often post one piece of work twice on Brightspace: a multiple-choice quiz and a dropbox
 * for the "show your work" PDF, or a gradebook entry whose name differs from its dropbox. Listed
 * apart, the half that is not graded looks forgotten. These are folded into one item when they
 * share a gradebook item, when their names agree once hand-in wording is set aside, or when they
 * unambiguously share a numbered work stem and one adds a topic subtitle — provided they are due
 * together and are not marked as two separate gradebook entries.
 */
export type SyncedActivity = "dropbox" | "quiz" | "grade";

export interface ActivityCandidate {
  readonly assessment: Assessment;
  readonly activity: SyncedActivity;
  /** Brightspace grade items this entry is linked to (its own `GradeItemId`, or the grade it took). */
  readonly gradeItemIds: ReadonlyArray<string>;
  /** True when `due` came from an availability `EndDate` because the LMS omitted `DueDate`. */
  readonly dueFromEndDate?: boolean;
}

/** Due dates further apart than this belong to different work, even under one name. */
const SAME_WORK_WINDOW_MS = 48 * 60 * 60 * 1000;

/** Words that describe how work is handed in or answered, not which work it is. */
const HAND_IN_WORDS = new Set([
  "submit",
  "submission",
  "submissions",
  "upload",
  "uploads",
  "place",
  "here",
  "dropbox",
  "drop",
  "box",
  "hand",
  "in",
  "pdf",
  "pdfs",
  "file",
  "files",
  "show",
  "your",
  "you",
  "my",
  "work",
  "working",
  "workings",
  "paperwork",
  "rough",
  "scratch",
  "scan",
  "scanned",
  "scans",
  "handwritten",
  "supporting",
  "folder",
  "attachment",
  "attachments",
  "turnin",
  "solution",
  "solutions",
  "complete",
  "completed",
  "multiple",
  "choice",
  "mc",
  "mcq",
  "online",
  "answer",
  "answers",
  "written",
  "question",
  "questions",
  "portion",
  "component",
  "the",
  "an",
  "to",
  "for",
  "of",
  "and",
  "on",
  "with",
  "d2l",
  "brightspace",
  "dépôt",
  "remise",
  "deposit",
]);
const FORMAT_WORDS = new Set(["quiz", "quizzes"]);
const WORD_ALIASES: Readonly<Record<string, string>> = {
  a: "assignment",
  asg: "assignment",
  asgn: "assignment",
  asn: "assignment",
  assgn: "assignment",
  assign: "assignment",
  assn: "assignment",
  asmt: "assignment",
  assmt: "assignment",
  asst: "assignment",
  assignments: "assignment",
  hw: "homework",
  hws: "homework",
  homeworks: "homework",
  laboratory: "lab",
  laboratories: "lab",
  labs: "lab",
  pset: "problem set",
  psets: "problem set",
  ps: "problem set",
  tutorials: "tutorial",
  tut: "tutorial",
  tuts: "tutorial",
  exercises: "exercise",
  deliverables: "deliverable",
  milestones: "milestone",
  projects: "project",
  reports: "report",
  midterms: "midterm",
  devoirs: "devoir",
  laboratoires: "laboratoire",
};
const WORK_TYPE_WORDS = new Set([
  "assignment",
  "lab",
  "quiz",
  "quizzes",
  "homework",
  "tutorial",
  "exercise",
  "project",
  "report",
  "deliverable",
  "milestone",
  "midterm",
  "test",
  "exam",
  "module",
  "week",
  "unit",
  "chapter",
  "devoir",
  "laboratoire",
  "examen",
]);
const NUMBER_FILLER_WORDS = new Set(["no", "num", "number"]);
const PAPER_WORK_FOLLOWERS = new Set([
  "work",
  "working",
  "workings",
  "solution",
  "solutions",
  "submission",
  "submissions",
  "copy",
  "copies",
]);
/** Leading course code; "lab 101" and the like name the work itself. */
const COURSE_CODE =
  /^(?!(?:lab|quiz|test|exam|task|week|unit|part|page)\s?\d)(?:[a-z]{2,5}\*|[a-z]{3,4}\s?)\d{3,5}[a-z]?(?:\*[a-z0-9]{2,6})?(?:\s*\((?:fa|wi|sp|su|f|w|s)(?:20)?[23]\d\))?(?:\s*[-–:_]\s*|\s+(?=(?:assignment|assn|asgn|asg|asn|assign|asst|asmt|assmt|a\d|lab|laboratory|quiz|homework|hw|problem|pset|ps\d|midterm|exam|test|project|report|tutorial|tut|exercise|deliverable|milestone|devoir|laboratoire)\b))/;
const TERM_TOKEN = /^(?:[fws][23]\d|20[23]\d|fall|winter|summer|spring|automne|hiver|été)$/;
const WORK_NUMBER = /^\d+[a-z]?$/;
const ROMAN_NUMERAL = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)$/;
const SUBPART_CODE = /^(?:v|p|q)\d+$/;
const SUBTITLE_SEPARATOR = /[:\-–—(]/;

/**
 * Words that mark a distinct sub-deliverable, alternate sitting, or separate activity even when
 * followed by a topic phrase ("Lab 1 Prelab", "Assignment 1 Part A", "Assignment 1 Practice").
 */
const SUBPART_MARKER_WORDS = new Set([
  "prelab",
  "postlab",
  "inlab",
  "prequiz",
  "postquiz",
  "part",
  "parts",
  "section",
  "phase",
  "stage",
  "draft",
  "proposal",
  "checkpoint",
  "milestone",
  "bonus",
  "extra",
  "makeup",
  "retake",
  "retest",
  "resubmission",
  "resubmit",
  "regrade",
  "peer",
  "practice",
  "sample",
  "mock",
  "survey",
  "attendance",
  "participation",
  "deferred",
  "optional",
  "attempt",
  "version",
  "followup",
  "supplemental",
  "supplementary",
  "alternate",
  "alternative",
]);

/**
 * Words that name a separate deliverable when they make up the entire extra tail ("Lab 1 Report",
 * "Lab 1 Code", "Assignment 1 Review"), while still allowing topic subtitles that happen to mention
 * them alongside subject words ("Assignment 4: Machine Code and Assembly").
 */
const DELIVERABLE_ONLY_WORDS = new Set([
  "report",
  "reports",
  "code",
  "coding",
  "program",
  "programming",
  "demo",
  "demonstration",
  "essay",
  "presentation",
  "slides",
  "video",
  "poster",
  "reflection",
  "outline",
  "review",
  "prep",
  "preparation",
  "warmup",
  "feedback",
  "evaluation",
  "discussion",
  "forum",
  "reading",
  "readings",
  "worksheet",
  "oral",
  "interview",
  "late",
  "final",
  "initial",
  "preliminary",
  "lab",
  "test",
  "exam",
  "midterm",
  "project",
  "exercise",
  "tutorial",
  "homework",
  "quiz",
  "practical",
  "theory",
  "theoretical",
  "individual",
  "group",
  "team",
  "partner",
  "pair",
  "paper",
  "writeup",
  "notebook",
  "script",
  "readme",
  "summary",
  "journal",
  "log",
  "logbook",
  "checklist",
  "rubric",
]);

const UNNUMBERED_WORK_STEMS: ReadonlyArray<readonly string[]> = [
  ["final", "exam"],
  ["final", "project"],
  ["term", "project"],
  ["course", "project"],
  ["capstone", "project"],
  ["midterm", "exam"],
  ["midterm"],
  ["capstone"],
];

function identityTokens(rawTitle: string): string[] {
  const text = rawTitle.normalize("NFKC").toLowerCase().trim().replace(COURSE_CODE, "");
  const rawTokens: string[] = [];
  for (const piece of text.split(/[^\p{L}\p{N}]+/u)) {
    if (!piece || TERM_TOKEN.test(piece)) continue;
    // "A1", "hw03", "Lab2" read as a word and a number.
    const glued = /^(\p{L}+?)(\d+[a-z]?)$/u.exec(piece);
    const parts = glued && glued[1] && glued[2] ? [glued[1], glued[2]] : [piece];
    for (const part of parts) {
      rawTokens.push(WORK_NUMBER.test(part) ? part.replace(/^0+(?=\d)/, "") : part);
    }
  }
  const named: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const t = rawTokens[i]!;
    const prev = rawTokens[i - 1];
    const next = rawTokens[i + 1];
    // A lone "a" names an assignment before a number ("A1"), a part label at the end or after
    // "part"/"section" ("Assignment 1 A", "Assignment 1 Part A"), and an article elsewhere.
    if (t === "a") {
      if (/^\d/.test(next ?? "")) {
        named.push("assignment");
        continue;
      }
      if (next !== undefined && prev !== "part" && prev !== "section") continue;
      named.push("a");
      continue;
    }
    // "paper work" / "work on paper" describes the hand-in medium; "Paper 1" / "Term Paper" stays.
    if (
      t === "paper" &&
      (prev === "on" || (next !== undefined && PAPER_WORK_FOLLOWERS.has(next)))
    ) {
      continue;
    }
    const prevNamed = named.at(-1);
    // "Assignment No. 1" / "Assignment Number 1" -> "assignment 1", while "Assignment 1: Number Systems" keeps "number".
    if (
      NUMBER_FILLER_WORDS.has(t) &&
      prevNamed !== undefined &&
      (WORK_TYPE_WORDS.has(prevNamed) || prevNamed === "set") &&
      /^\d/.test(next ?? "")
    ) {
      continue;
    }
    const expanded = WORD_ALIASES[t] ?? t;
    if (expanded.includes(" ")) named.push(...expanded.split(" "));
    else named.push(expanded);
  }
  const meaningful = named.filter((t) => t && !HAND_IN_WORDS.has(t));
  // "Quiz 1" and "Quiz 1: Loops" name a quiz as the work itself; "Assignment 1 Quiz" is the quiz half of Assignment 1.
  if (meaningful.length >= 2 && FORMAT_WORDS.has(meaningful[0]!) && /^\d/.test(meaningful[1]!)) {
    return ["quiz", ...meaningful.slice(1).filter((t) => !FORMAT_WORDS.has(t))];
  }
  const withoutFormat = meaningful.filter((t) => !FORMAT_WORDS.has(t));
  return withoutFormat.some((t) => /\p{L}/u.test(t)) ? withoutFormat : meaningful;
}

/**
 * What a title names once course codes, term tags and hand-in wording are removed:
 * "SYSC 2310 - A1 Quiz F26", "Assignment 1 - Submit your work (PDF)" and "Assignment 1" all
 * name "assignment 1", while "Lab 1 Prelab" and "Lab 1 Report" stay apart. Null when nothing is left.
 */
export function activityIdentity(rawTitle: string): string | null {
  const kept = identityTokens(rawTitle);
  return kept.length > 0 ? kept.join(" ") : null;
}

interface ParsedWorkStem {
  readonly stem: string;
  readonly tail: readonly string[];
  readonly numbered: boolean;
}

function parseWorkStem(tokens: ReadonlyArray<string>, rawTitle: string): ParsedWorkStem | null {
  if (
    tokens.length >= 3 &&
    tokens[0] === "problem" &&
    tokens[1] === "set" &&
    WORK_NUMBER.test(tokens[2]!)
  ) {
    return { stem: `problem set ${tokens[2]!}`, tail: tokens.slice(3), numbered: true };
  }
  if (tokens.length >= 2 && WORK_TYPE_WORDS.has(tokens[0]!) && WORK_NUMBER.test(tokens[1]!)) {
    const type = tokens[0] === "quizzes" ? "quiz" : tokens[0]!;
    return { stem: `${type} ${tokens[1]!}`, tail: tokens.slice(2), numbered: true };
  }
  // Unnumbered stems never match anything carrying a number ("Midterm" vs "Midterm 1").
  if (tokens.some((t) => /\d/.test(t))) return null;
  for (const head of UNNUMBERED_WORK_STEMS) {
    if (tokens.length < head.length) continue;
    if (!head.every((word, idx) => tokens[idx] === word)) continue;
    const tail = tokens.slice(head.length);
    if (tail.length > 0 && !SUBTITLE_SEPARATOR.test(rawTitle)) return null;
    return { stem: head.join(" "), tail, numbered: false };
  }
  return null;
}

function hasCompoundSubpart(tokens: ReadonlyArray<string>): boolean {
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i]!;
    const b = tokens[i + 1]!;
    if (
      (a === "pre" || a === "post") &&
      (b === "lab" ||
        b === "quiz" ||
        b === "assignment" ||
        b === "class" ||
        b === "work" ||
        b === "test")
    ) {
      return true;
    }
    if (a === "in" && (b === "lab" || b === "class")) return true;
    if ((a === "make" || a === "follow") && b === "up") return true;
    if (
      a === "self" &&
      (b === "assessment" || b === "evaluation" || b === "reflection" || b === "check")
    ) {
      return true;
    }
    if (a === "take" && /^\d+$/.test(b)) return true;
  }
  return false;
}

function isTopicSubtitle(extra: ReadonlyArray<string>, fullTail: ReadonlyArray<string>): boolean {
  if (extra.length === 0) return true;
  if (hasCompoundSubpart(fullTail)) return false;
  for (const t of extra) {
    if (SUBPART_MARKER_WORDS.has(t) || SUBPART_CODE.test(t)) return false;
  }
  return extra.some(
    (t) =>
      t.length >= 3 &&
      /^\p{L}+$/u.test(t) &&
      !ROMAN_NUMERAL.test(t) &&
      !DELIVERABLE_ONLY_WORDS.has(t),
  );
}

/** True when `shorter` appears in order inside `longer` and the extra tokens form a valid topic subtitle. */
function orderedExtraTokens(
  shorter: ReadonlyArray<string>,
  longer: ReadonlyArray<string>,
): string[] | null {
  const extra: string[] = [];
  let sIdx = 0;
  for (const token of longer) {
    if (sIdx < shorter.length && token === shorter[sIdx]) sIdx++;
    else extra.push(token);
  }
  return sIdx === shorter.length ? extra : null;
}

function tailsCompatible(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const extra = orderedExtraTokens(shorter, longer);
  if (extra === null) return false;
  return isTopicSubtitle(extra, longer);
}

const ACTIVITY_RANK: Readonly<Record<SyncedActivity, number>> = { dropbox: 0, quiz: 1, grade: 2 };

interface TimedCandidate {
  readonly assessment: Assessment;
  readonly dueMs: number;
  readonly dueFromEndDate?: boolean | undefined;
}

function parseIsoMs(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function pairTimesCompatible(a: TimedCandidate, b: TimedCandidate): boolean {
  if (a.dueMs === Number.MAX_SAFE_INTEGER || b.dueMs === Number.MAX_SAFE_INTEGER) return true;
  if (Math.abs(a.dueMs - b.dueMs) <= SAME_WORK_WINDOW_MS) return true;
  // Brightspace quizzes often omit DueDate and expose only a late/term EndDate.
  if (a.dueFromEndDate === b.dueFromEndDate) return false;
  const inferred = a.dueFromEndDate ? a : b;
  const explicit = a.dueFromEndDate ? b : a;
  const explicitCloseMs = dueSortKeyMs(explicit.assessment.closesAt);
  if (
    explicitCloseMs !== Number.MAX_SAFE_INTEGER &&
    Math.abs(inferred.dueMs - explicitCloseMs) <= SAME_WORK_WINDOW_MS
  ) {
    return true;
  }
  if (explicit.dueMs <= inferred.dueMs + SAME_WORK_WINDOW_MS) {
    const subA = parseIsoMs(a.assessment.submittedAt);
    const subB = parseIsoMs(b.assessment.submittedAt);
    if (subA !== null && subB !== null && Math.abs(subA - subB) <= SAME_WORK_WINDOW_MS) {
      return true;
    }
    const openA = dueSortKeyMs(a.assessment.availableFrom);
    const openB = dueSortKeyMs(b.assessment.availableFrom);
    if (
      openA !== Number.MAX_SAFE_INTEGER &&
      openB !== Number.MAX_SAFE_INTEGER &&
      Math.abs(openA - openB) <= SAME_WORK_WINDOW_MS
    ) {
      return true;
    }
  }
  return false;
}

interface Group {
  readonly identity: string;
  readonly stem: ParsedWorkStem | null;
  readonly members: ActivityCandidate[];
  readonly timed: TimedCandidate[];
  readonly gradeItems: Set<string>;
}

function gradeItemsCompatible(a: ReadonlySet<string>, b: Iterable<string>): boolean {
  let distinctCount = a.size;
  if (distinctCount > 1) return false;
  let firstExtra: string | undefined;
  for (const id of b) {
    if (!a.has(id) && id !== firstExtra) {
      distinctCount++;
      if (distinctCount > 1) return false;
      firstExtra = id;
    }
  }
  return true;
}

function fits(group: Group, item: ActivityCandidate, timed: TimedCandidate): boolean {
  if (group.members.some((m) => m.activity === item.activity)) return false;
  if (!gradeItemsCompatible(group.gradeItems, item.gradeItemIds)) return false;
  for (const other of group.timed) {
    if (!pairTimesCompatible(other, timed)) return false;
  }
  return true;
}

function groupsFit(target: Group, source: Group): boolean {
  for (const m of source.members) {
    if (target.members.some((t) => t.activity === m.activity)) return false;
  }
  if (!gradeItemsCompatible(target.gradeItems, source.gradeItems)) return false;
  for (const t of target.timed) {
    for (const s of source.timed) {
      if (!pairTimesCompatible(t, s)) return false;
    }
  }
  return true;
}

const pickDue = (dues: ReadonlyArray<DueAt | undefined>, latest: boolean): DueAt | undefined => {
  let best: DueAt | undefined;
  let bestMs = 0;
  for (const d of dues) {
    if (!d) continue;
    const ms = dueSortKeyMs(d);
    if (!best || (latest ? ms > bestMs : ms < bestMs)) {
      best = d;
      bestMs = ms;
    }
  }
  return best;
};

/**
 * Choose the better display title between two representations of the same work: prefer a title
 * that carries a real topic subtitle ("Assignment 1: Number Systems and Radix Complement" over
 * "Assignment 1"), and among titles with the same informative words prefer the shorter, cleaner one
 * ("Assignment 1" over "Assignment 1 (Multiple Choice)").
 */
export function pickPreferredAssessmentName(a: Assessment, b: Assessment): Assessment {
  const scoreA = identityTokens(a.title).length;
  const scoreB = identityTokens(b.title).length;
  if (scoreB !== scoreA) return scoreB > scoreA ? b : a;
  return b.title.length < a.title.length ? b : a;
}

function combine(members: ReadonlyArray<ActivityCandidate>): Assessment {
  const ordered = [...members].sort(
    (a, b) => ACTIVITY_RANK[a.activity] - ACTIVITY_RANK[b.activity],
  );
  const all = ordered.map((m) => m.assessment);
  const lead = all[0]!;
  const named = all.reduce((best, a) => pickPreferredAssessmentName(best, a), lead);
  const graded = all.find((a) => a.score !== null) ?? all.find((a) => a.state === "graded");
  const handIns = ordered.filter((m) => m.activity !== "grade").map((m) => m.assessment);
  const work = handIns.length > 0 ? handIns : all;

  let state: Assessment["state"];
  if (graded) state = "graded";
  else if (work.some((a) => a.state === "upcoming")) state = "upcoming";
  else if (work.some((a) => a.state === "missed")) state = "missed";
  else if (work.every((a) => a.state === "excused")) state = "excused";
  else state = "submitted";

  const submittedAt =
    state === "submitted" || state === "graded"
      ? work
          .map((a) => a.submittedAt)
          .filter((s): s is string => Boolean(s))
          .sort()
          .at(-1)
      : undefined;
  const tracked = work.every((a) => a.submissionTracked === true);
  const submittable = work.some((a) => a.submittable === true)
    ? true
    : work.some((a) => a.submittable === false)
      ? false
      : undefined;
  const due = pickDue(
    all.map((a) => a.due),
    false,
  );
  const availableFrom = pickDue(
    all.map((a) => a.availableFrom),
    false,
  );
  const closesAt = pickDue(
    all.map((a) => a.closesAt),
    true,
  );
  const categorized =
    graded?.categoryId !== undefined ? graded : all.find((a) => a.categoryId !== undefined);
  const feedback = graded?.feedback ?? all.find((a) => a.feedback)?.feedback;
  const displayedGrade =
    graded?.displayedGrade ?? all.find((a) => a.displayedGrade)?.displayedGrade;
  const {
    due: _due,
    availableFrom: _from,
    closesAt: _closes,
    submittable: _submittable,
    submissionTracked: _tracked,
    submittedAt: _submittedAt,
    categoryId: _category,
    categoryWeight: _categoryWeight,
    feedback: _feedback,
    displayedGrade: _displayed,
    rawTitle: _rawTitle,
    ...base
  } = lead;

  return {
    ...base,
    title: named.title,
    ...(named.rawTitle !== undefined ? { rawTitle: named.rawTitle } : {}),
    kind: named.kind,
    ...(due ? { due } : {}),
    ...(availableFrom ? { availableFrom } : {}),
    ...(closesAt ? { closesAt } : {}),
    ...(submittable !== undefined ? { submittable } : {}),
    ...(tracked ? { submissionTracked: true } : {}),
    ...(submittedAt ? { submittedAt } : {}),
    weight: graded?.weight ?? all.find((a) => a.weight !== null)?.weight ?? null,
    ...(categorized?.categoryId !== undefined ? { categoryId: categorized.categoryId } : {}),
    ...(categorized?.categoryWeight !== undefined
      ? { categoryWeight: categorized.categoryWeight }
      : {}),
    score: graded?.score ?? null,
    ...(displayedGrade ? { displayedGrade } : {}),
    ...(feedback ? { feedback } : {}),
    state,
    sourceIds: [...new Set(all.flatMap((a) => a.sourceIds))],
  };
}

/**
 * Fold the dropbox, quiz and gradebook entries that are one piece of work into a single item.
 * The dropbox keeps its id (then the quiz, then the grade), so a student's notes stay put;
 * `absorbed` names the ids that were folded in, for the store to retire.
 */
export function mergeActivityDuplicates(items: ReadonlyArray<ActivityCandidate>): {
  readonly assessments: Assessment[];
  readonly absorbed: ReadonlyArray<{ readonly id: AssessmentId; readonly into: AssessmentId }>;
} {
  const groups: Group[] = [];
  const groupsByIdentity = new Map<string, Group[]>();
  const groupsByGradeItem = new Map<string, Group[]>();
  const groupOf = new Map<ActivityCandidate, Group>();
  const ordered = [...items].sort((a, b) => ACTIVITY_RANK[a.activity] - ACTIVITY_RANK[b.activity]);

  const registerGradeItems = (group: Group, ids: ReadonlyArray<string>) => {
    for (const id of ids) {
      group.gradeItems.add(id);
      const list = groupsByGradeItem.get(id);
      if (!list) groupsByGradeItem.set(id, [group]);
      else if (!list.includes(group)) list.push(group);
    }
  };

  // Passes 1 & 2: shared GradeItemId (same gradebook column) first, then exact normalized identity.
  for (const item of ordered) {
    const raw = item.assessment.rawTitle ?? item.assessment.title;
    const tokens = identityTokens(raw);
    const identity = tokens.length > 0 ? tokens.join(" ") : null;
    const timed: TimedCandidate = {
      assessment: item.assessment,
      dueMs: dueSortKeyMs(item.assessment.due),
      dueFromEndDate: item.dueFromEndDate,
    };

    let group: Group | undefined;
    if (item.gradeItemIds.length === 1) {
      const gid = item.gradeItemIds[0]!;
      group = groupsByGradeItem.get(gid)?.find((g) => fits(g, item, timed));
    }
    if (!group && identity) {
      group = groupsByIdentity.get(identity)?.find((g) => fits(g, item, timed));
    }

    if (group) {
      group.members.push(item);
      group.timed.push(timed);
      registerGradeItems(group, item.gradeItemIds);
      groupOf.set(item, group);
    } else {
      const fresh: Group = {
        identity: identity ?? "",
        stem: parseWorkStem(tokens, raw),
        members: [item],
        timed: [timed],
        gradeItems: new Set<string>(),
      };
      registerGradeItems(fresh, item.gradeItemIds);
      groups.push(fresh);
      if (identity) {
        const bucket = groupsByIdentity.get(identity);
        if (bucket) bucket.push(fresh);
        else groupsByIdentity.set(identity, [fresh]);
      }
      groupOf.set(item, fresh);
    }
  }

  // Pass 3: unambiguous work-stem + topic-subtitle match ("Assignment 1" + "Assignment 1: Number Systems").
  const stemBuckets = new Map<string, Group[]>();
  for (const group of groups) {
    const parsed = group.stem;
    if (!parsed) continue;
    // Exclude distinct sub-components ("Lab 1 Prelab", "Assignment 1 Practice") so they neither merge nor poison uniqueness.
    if (!isTopicSubtitle(parsed.tail, parsed.tail)) continue;
    const list = stemBuckets.get(parsed.stem);
    if (list) list.push(group);
    else stemBuckets.set(parsed.stem, [group]);
  }

  const mergeInto = (target: Group, source: Group) => {
    for (const member of source.members) {
      target.members.push(member);
      groupOf.set(member, target);
    }
    target.timed.push(...source.timed);
    for (const gid of source.gradeItems) target.gradeItems.add(gid);
    source.members.length = 0;
  };

  for (const bucket of stemBuckets.values()) {
    if (bucket.length < 2) continue;
    // Require uniqueness per activity type within this stem so a bare dropbox never guesses between two quizzes.
    const seenActivities = new Set<SyncedActivity>();
    let ambiguous = false;
    for (const g of bucket) {
      for (const m of g.members) {
        if (seenActivities.has(m.activity)) {
          ambiguous = true;
          break;
        }
        seenActivities.add(m.activity);
      }
      if (ambiguous) break;
    }
    if (ambiguous) continue;

    // Require every pair of non-empty subtitles in the stem bucket to agree, so a bare item never
    // guesses between two different topic subtitles ("Boolean Algebra" vs "Number Systems").
    let conflictingSubtitles = false;
    for (let i = 0; i < bucket.length && !conflictingSubtitles; i++) {
      const ti = bucket[i]!.stem!.tail;
      if (ti.length === 0) continue;
      for (let j = i + 1; j < bucket.length; j++) {
        const tj = bucket[j]!.stem!.tail;
        if (tj.length > 0 && !tailsCompatible(ti, tj)) {
          conflictingSubtitles = true;
          break;
        }
      }
    }
    if (conflictingSubtitles) continue;

    // Anchor on the first group (lowest activity rank) and fold compatible groups in order.
    const live: Array<{ group: Group; tail: readonly string[] }> = [];
    for (const g of bucket) {
      const tail = g.stem!.tail;
      const target = live.find(
        (entry) => groupsFit(entry.group, g) && tailsCompatible(entry.tail, tail),
      );
      if (target) {
        mergeInto(target.group, g);
        if (tail.length > target.tail.length) target.tail = tail;
      } else {
        live.push({ group: g, tail });
      }
    }
  }

  const assessments: Assessment[] = [];
  const absorbed: Array<{ id: AssessmentId; into: AssessmentId }> = [];
  const emitted = new Set<Group>();
  for (const item of items) {
    const group = groupOf.get(item)!;
    if (group.members.length === 1) {
      assessments.push(item.assessment);
      continue;
    }
    if (emitted.has(group)) continue;
    emitted.add(group);
    const merged = combine(group.members);
    assessments.push(merged);
    for (const m of group.members) {
      if (m.assessment.id !== merged.id) absorbed.push({ id: m.assessment.id, into: merged.id });
    }
  }
  return { assessments, absorbed };
}

function scoresCompatible(a: Assessment, b: Assessment): boolean {
  return a.score === null || b.score === null || Math.abs(a.score - b.score) < 0.01;
}

function makeTimed(assessment: Assessment): TimedCandidate {
  const dueMs = dueSortKeyMs(assessment.due);
  const dueFromEndDate =
    inferBrightspaceActivity(assessment.id) === "quiz" &&
    dueMs !== Number.MAX_SAFE_INTEGER &&
    dueMs === dueSortKeyMs(assessment.closesAt);
  return { assessment, dueMs, dueFromEndDate };
}

/**
 * Find the matching assessment from another shell of the same course (e.g. lecture vs lab shell).
 * Checks exact cleaned title first, then exact activity identity, then unambiguous stem+subtitle.
 */
export function findCrossShellDuplicate(
  existing: ReadonlyArray<Assessment>,
  incoming: Assessment,
): number {
  const incomingTimed = makeTimed(incoming);
  const incomingTitle = incoming.title.trim().toLowerCase();
  const exactTitleMatches: number[] = [];
  for (let i = 0; i < existing.length; i++) {
    const a = existing[i]!;
    if (a.title.trim().toLowerCase() !== incomingTitle) continue;
    if (!scoresCompatible(a, incoming)) continue;
    if (!pairTimesCompatible(makeTimed(a), incomingTimed)) continue;
    exactTitleMatches.push(i);
  }
  if (exactTitleMatches.length === 1) return exactTitleMatches[0]!;

  const incomingRaw = incoming.rawTitle ?? incoming.title;
  const incomingTokens = identityTokens(incomingRaw);
  const incomingId = incomingTokens.length > 0 ? incomingTokens.join(" ") : null;

  if (incomingId) {
    const exactIdMatches: number[] = [];
    for (let i = 0; i < existing.length; i++) {
      const a = existing[i]!;
      if (!scoresCompatible(a, incoming)) continue;
      if (!pairTimesCompatible(makeTimed(a), incomingTimed)) continue;
      if (activityIdentity(a.rawTitle ?? a.title) === incomingId) exactIdMatches.push(i);
    }
    if (exactIdMatches.length === 1) return exactIdMatches[0]!;
  }

  const incomingStem = parseWorkStem(incomingTokens, incomingRaw);
  if (!incomingStem || !isTopicSubtitle(incomingStem.tail, incomingStem.tail)) return -1;

  const stemMatches: number[] = [];
  let stemPeers = 0;
  for (let i = 0; i < existing.length; i++) {
    const a = existing[i]!;
    const raw = a.rawTitle ?? a.title;
    const tokens = identityTokens(raw);
    const parsed = parseWorkStem(tokens, raw);
    if (!parsed || parsed.stem !== incomingStem.stem) continue;
    if (!isTopicSubtitle(parsed.tail, parsed.tail)) continue;
    stemPeers++;
    if (
      scoresCompatible(a, incoming) &&
      pairTimesCompatible(makeTimed(a), incomingTimed) &&
      tailsCompatible(parsed.tail, incomingStem.tail)
    ) {
      stemMatches.push(i);
    }
  }
  return stemPeers === 1 && stemMatches.length === 1 ? stemMatches[0]! : -1;
}

const BRIGHTSPACE_ACTIVITY_RE = /^asmt_bs_[^_]+_(drop|quiz|grade)_/;
const BRIGHTSPACE_SOURCE_ACTIVITY_RE = /^src_bs_[^_]+_(asmt|quiz|grade)_/;
const BRIGHTSPACE_GRADE_SOURCE_RE = /^src_bs_.+_grade_(\d+)$/;

function inferBrightspaceActivity(id: string): SyncedActivity | null {
  const m = BRIGHTSPACE_ACTIVITY_RE.exec(id);
  if (!m) return null;
  return m[1] === "drop" ? "dropbox" : (m[1] as SyncedActivity);
}

function inferBrightspaceActivities(a: Assessment): Set<SyncedActivity> {
  const set = new Set<SyncedActivity>();
  const primary = inferBrightspaceActivity(a.id);
  if (primary) set.add(primary);
  for (const s of a.sourceIds) {
    const m = BRIGHTSPACE_SOURCE_ACTIVITY_RE.exec(s);
    if (!m) continue;
    set.add(m[1] === "asmt" ? "dropbox" : (m[1] as SyncedActivity));
  }
  return set;
}

function extractBrightspaceGradeItems(a: Assessment): Set<string> {
  const set = new Set<string>();
  for (const s of a.sourceIds) {
    const m = BRIGHTSPACE_GRADE_SOURCE_RE.exec(s);
    if (m?.[1]) set.add(m[1]);
  }
  return set;
}

/**
 * Find the listed assessment that an unlisted stored Brightspace row duplicates (e.g. a hidden
 * dropbox folder whose graded quiz/grade row is still synced). Never folds two items of the same
 * activity type or two items with distinct gradebook entries.
 */
export function findUnlistedDuplicate(
  listed: ReadonlyArray<Assessment>,
  stored: Assessment,
): AssessmentId | null {
  const storedActivity = inferBrightspaceActivity(stored.id);
  if (!storedActivity) return null;
  const storedGradeItems = extractBrightspaceGradeItems(stored);
  const storedRaw = stored.rawTitle ?? stored.title;
  const storedTokens = identityTokens(storedRaw);
  const storedId = storedTokens.length > 0 ? storedTokens.join(" ") : null;
  const storedTimed = makeTimed(stored);

  const eligible = listed.filter(
    (a) =>
      a.courseId === stored.courseId &&
      !inferBrightspaceActivities(a).has(storedActivity) &&
      gradeItemsCompatible(extractBrightspaceGradeItems(a), storedGradeItems) &&
      scoresCompatible(a, stored) &&
      pairTimesCompatible(makeTimed(a), storedTimed),
  );
  if (eligible.length === 0) return null;

  if (storedId) {
    const exactMatches = eligible.filter(
      (a) => activityIdentity(a.rawTitle ?? a.title) === storedId,
    );
    if (exactMatches.length === 1) return exactMatches[0]!.id;
  }

  const storedStem = parseWorkStem(storedTokens, storedRaw);
  if (!storedStem || !isTopicSubtitle(storedStem.tail, storedStem.tail)) return null;

  let courseStemPeers = 0;
  for (const a of listed) {
    if (a.courseId !== stored.courseId) continue;
    const raw = a.rawTitle ?? a.title;
    const parsed = parseWorkStem(identityTokens(raw), raw);
    if (parsed && parsed.stem === storedStem.stem && isTopicSubtitle(parsed.tail, parsed.tail)) {
      courseStemPeers++;
    }
  }
  if (courseStemPeers !== 1) return null;

  const stemMatches = eligible.filter((a) => {
    const raw = a.rawTitle ?? a.title;
    const parsed = parseWorkStem(identityTokens(raw), raw);
    return (
      parsed !== null &&
      parsed.stem === storedStem.stem &&
      isTopicSubtitle(parsed.tail, parsed.tail) &&
      tailsCompatible(parsed.tail, storedStem.tail)
    );
  });
  return stemMatches.length === 1 ? stemMatches[0]!.id : null;
}

const titleWords = (title: string): string[] =>
  title
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Whether a gradebook category names the same work as its only item: "Lab 6" holding "Lab 6 - autograder".
 * A pool with one item so far ("Quizzes" or "Quiz" holding "Quiz 1") does not.
 */
export function categoryNamesItem(category: string, item: string): boolean {
  const names = titleWords(category);
  const words = titleWords(item);
  const numbers = (list: string[]) => list.filter((w) => /^\d+$/.test(w)).join(" ");
  return (
    names.length > 0 && names.every((w) => words.includes(w)) && numbers(names) === numbers(words)
  );
}
