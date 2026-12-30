import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  Announcement,
  ArchivedTerm,
  Assessment,
  ClassMeeting,
  ExamEvent,
  CourseMaterial,
  Course,
  CourseId,
  Flashcard,
  MaterialAnnotation,
  MaterialId,
  NoteFolder,
  RpcOutput,
  NextTerm,
  SemesterView,
  UniversityId,
} from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import type { HeldSisTerm, UpcomingSisTerm } from "../interfaces.js";
import {
  identifyNotebookMaterial,
  mcmasterTermFromActivity,
  parseAcademicTerm,
} from "@hayzen/core";

const SEASON_ORDER = ["winter", "spring", "summer", "fall"] as const;
const ACADEMIC_MATERIALS = "SELECT id FROM materials WHERE course_id IS NOT NULL";
const TERM_TASKS_WHERE =
  "json_extract(json, '$.courseId') IS NOT NULL OR json_extract(json, '$.assessmentId') IS NOT NULL OR json_extract(json, '$.due') IS NOT NULL";
const LIVE_SOURCES_DELETE_WHERE =
  "course_id IS NOT NULL OR COALESCE(json_extract(json, '$.kind'), '') NOT IN ('banner_grades','banner_holds','banner_status','uachieve_audit')";
const CLEARED_ACADEMIC = [
  "courses",
  "assessments",
  "meetings",
  "exams",
  "announcements",
  "changes",
] as const;
const STUDY_TABLES: ReadonlyArray<readonly [string, string]> = [
  ["annotations", `course_id IS NOT NULL OR material_id IN (${ACADEMIC_MATERIALS})`],
  ["flashcards", `course_id IS NOT NULL OR material_id IN (${ACADEMIC_MATERIALS})`],
  ["note_folders", "course_id IS NOT NULL"],
  ["materials", "course_id IS NOT NULL"],
];

export function singleAcademicTerm(
  label: string | undefined,
): { readonly label: string; readonly order: number } | null {
  const term = label ? parseAcademicTerm(label) : null;
  if (!term || term.season === "full_year") return null;
  return { label: term.label, order: term.year * 4 + SEASON_ORDER.indexOf(term.season) };
}

/** The first and last semester a term covers. A full year runs from fall until the next spring at the latest. */
function termSpan(
  label: string,
): { readonly label: string; readonly start: number; readonly end: number } | null {
  const single = singleAcademicTerm(label);
  if (single) return { label: single.label, start: single.order, end: single.order };
  const year = parseAcademicTerm(label);
  if (!year) return null;
  return {
    label: year.label,
    start: year.year * 4 + SEASON_ORDER.indexOf("fall"),
    end: (year.endYear ?? year.year + 1) * 4 + SEASON_ORDER.indexOf("spring"),
  };
}

/** The one semester an overlapping LMS lists, or the one full year when it lists nothing shorter. */
function listedLmsTerm(listed: readonly Course[]) {
  const spans = listed.flatMap((c) => termSpan(c.term) ?? []);
  const single = spans.filter((s) => s.start === s.end);
  const pool = single.length > 0 ? single : spans;
  return pool.every((s) => s.label === pool[0]!.label) ? pool[0] : undefined;
}

function distinctCourseTerms(courses: readonly { term: string }[]): Set<string> {
  const labels = new Set<string>();
  for (const c of courses) {
    const parsed = singleAcademicTerm(c.term);
    if (parsed) labels.add(parsed.label);
  }
  return labels;
}

export function incomingCourseTerm(courses: readonly { term: string }[]): string | null {
  const labels = distinctCourseTerms(courses);
  return labels.size === 1 ? [...labels][0]! : null;
}

/** Legacy v7 workspaces can have a placeholder `term_label` while courses carry dated terms. */
export function liveAcademicTerm(db: DatabaseSync) {
  const header = db.prepare("SELECT value FROM meta WHERE key = 'term_label'").get()?.value;
  const known = singleAcademicTerm(typeof header === "string" ? header : undefined);
  if (known) return known;
  const rows = db
    .prepare("SELECT DISTINCT json_extract(json, '$.term') AS term FROM courses")
    .all();
  return singleAcademicTerm(
    incomingCourseTerm(rows.map((r) => ({ term: String(r.term ?? "") }))) ?? undefined,
  );
}

const hasCourses = (db: DatabaseSync) =>
  db.prepare("SELECT 1 FROM courses LIMIT 1").get() !== undefined;

/** Caller owns a single transaction covering the archive, reset, and incoming sync. */
function archiveBeforeSync(
  db: DatabaseSync,
  incomingLabel: string,
  universityId: UniversityId,
  syncedAt: string,
  revision: number,
  undatedError: string,
): void {
  const incoming = singleAcademicTerm(incomingLabel);
  if (!incoming) return;
  const current = liveAcademicTerm(db);
  if (!current) {
    if (hasCourses(db)) throw new HayzenRpcError("Conflict", undatedError);
    return;
  }
  if (incoming.order === current.order) return;
  if (incoming.order < current.order) {
    throw new HayzenRpcError(
      "Conflict",
      `Sync returned ${incoming.label}; the live term is ${current.label}. No older data was applied.`,
    );
  }

  const id = randomUUID();
  const priorUni = db
    .prepare("SELECT json_extract(json, '$.universityId') AS id FROM courses LIMIT 1")
    .get()?.id;
  db.prepare("INSERT INTO archived_terms VALUES (?, ?, ?, ?, ?)").run(
    id,
    current.label,
    typeof priorUni === "string" ? priorUni : universityId,
    syncedAt,
    revision,
  );

  const snapshot = (table: string, where = "1") =>
    db
      .prepare(`INSERT INTO term_archive_rows SELECT ?, ?, id, json FROM ${table} WHERE ${where}`)
      .run(id, table);

  for (const table of [...CLEARED_ACADEMIC, "sources", "transcript", "holds"]) snapshot(table);
  snapshot("tasks", TERM_TASKS_WHERE);
  for (const [table, where] of STUDY_TABLES) snapshot(table, where);
  db.prepare(
    `INSERT INTO term_archive_pages
     SELECT ?, material_id, page_number, heading, text_content
     FROM material_pages WHERE material_id IN (${ACADEMIC_MATERIALS})`,
  ).run(id);

  db.exec(`
    DELETE FROM material_chunks_fts
      WHERE rowid IN (SELECT rowid FROM material_pages WHERE material_id IN (${ACADEMIC_MATERIALS}));
    DELETE FROM annotation_ops WHERE material_id IN (${ACADEMIC_MATERIALS});
  `);
  for (const [table, where] of STUDY_TABLES) db.exec(`DELETE FROM ${table} WHERE ${where}`);
  for (const table of [...CLEARED_ACADEMIC, "receipts"]) db.exec(`DELETE FROM ${table}`);
  db.exec(`DELETE FROM tasks WHERE ${TERM_TASKS_WHERE}`);
  db.exec(`DELETE FROM sources WHERE ${LIVE_SOURCES_DELETE_WHERE}`);
}

const OWNED = "course_id = $course";
const OWN_MATERIALS = `SELECT id FROM materials WHERE ${OWNED}`;
const OWN_ASSESSMENTS = `SELECT id FROM assessments WHERE ${OWNED}`;
const OWN_TASKS = `json_extract(json,'$.courseId') = $course OR json_extract(json,'$.assessmentId') IN (${OWN_ASSESSMENTS})`;
const OWN_STUDY = `material_id IN (${OWN_MATERIALS}) OR (material_id IS NULL AND ${OWNED})`;
const OWN_CHANGES = `json_extract(json,'$.courseId') = $course OR json_extract(json,'$.entityId') = $course OR json_extract(json,'$.entityId') IN (${OWN_ASSESSMENTS}) OR json_extract(json,'$.entityId') IN (SELECT id FROM tasks WHERE ${OWN_TASKS})`;
/** Everything one course owns. Rows that others are found through (assessments, materials) come after them. */
const COURSE_ROWS: ReadonlyArray<readonly [table: string, where: string]> = [
  ["changes", OWN_CHANGES],
  ["tasks", OWN_TASKS],
  ["annotations", OWN_STUDY],
  ["flashcards", OWN_STUDY],
  ["note_folders", OWNED],
  ["materials", OWNED],
  ["announcements", OWNED],
  ["sources", OWNED],
  ["assessments", OWNED],
  ["courses", "id = $course"],
];

/** Moves one course and everything it owns (including resolved Inbox history and receipts) out of the live semester. */
function removeCourse(db: DatabaseSync, course: CourseId, archiveId: string | null): void {
  const params = { course };
  if (archiveId !== null) {
    for (const [table, where] of COURSE_ROWS) {
      db.prepare(
        `INSERT INTO term_archive_rows SELECT $id,$table,id,json FROM ${table} WHERE ${where}`,
      ).run({ ...params, id: archiveId, table });
    }
    db.prepare(
      `INSERT INTO term_archive_pages SELECT $id,material_id,page_number,heading,text_content FROM material_pages WHERE material_id IN (${OWN_MATERIALS})`,
    ).run({ ...params, id: archiveId });
  }
  db.prepare(`DELETE FROM material_chunks_fts WHERE material_id IN (${OWN_MATERIALS})`).run(params);
  db.prepare(`DELETE FROM annotation_ops WHERE material_id IN (${OWN_MATERIALS})`).run(params);
  db.prepare(
    `DELETE FROM receipts WHERE change_id IN (SELECT id FROM changes WHERE ${OWN_CHANGES})`,
  ).run(params);
  for (const [table, where] of COURSE_ROWS)
    db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(params);
}

function createArchive(
  db: DatabaseSync,
  label: string,
  universityId: UniversityId,
  syncedAt: string,
  revision: number,
): string {
  const id = randomUUID();
  db.prepare("INSERT INTO archived_terms VALUES (?,?,?,?,?)").run(
    id,
    label,
    universityId,
    syncedAt,
    revision,
  );
  return id;
}

export function pruneDroppedCourse(
  db: DatabaseSync,
  course: Course,
  syncedAt: string,
  revision: number,
) {
  const work = [
    ["annotations", OWN_STUDY],
    ["flashcards", OWN_STUDY],
    ["note_folders", OWNED],
    ["tasks", OWN_TASKS],
    [
      "materials",
      `${OWNED} AND (json_extract(json,'$.sourceKind') <> 'brightspace_content' OR sha256 IS NOT NULL OR json_extract(json,'$.downloadState') IN ('cached','indexed'))`,
    ],
    [
      "assessments",
      `${OWNED} AND (id NOT LIKE 'asmt_bs_%' OR json_extract(json,'$.score') IS NOT NULL OR length(json_extract(json,'$.notes')) > 0)`,
    ],
    ["courses", "id = $course AND json_extract(json,'$.syllabus') IS NOT NULL"],
  ];
  const hasWork = work.some(([table, where]) =>
    db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get({ course: course.id }),
  );
  const archiveId = hasWork
    ? createArchive(db, `${course.term} (dropped)`, course.universityId, syncedAt, revision)
    : null;
  removeCourse(db, course.id, archiveId);
}

/**
 * Canvas and Moodle list every active course, so two semesters overlap until the old one's courses end there. Once the
 * feed lists only a later semester, the earlier courses move to the archive. The later ones stay as they are: the
 * student may have been using them since the overlap. Returns the one term listed, or null when that is not clear.
 */
export function archiveFinishedLmsTerms(
  db: DatabaseSync,
  listed: readonly Course[],
  universityId: UniversityId,
  driver: "canvas_lms" | "moodle_lms" | "blackboard_lms",
  syncedAt: string,
  revision: number,
): string | null {
  const current = listedLmsTerm(listed);
  if (!current) return null;
  const prefix =
    driver === "moodle_lms"
      ? `course_moodle_${universityId}_`
      : driver === "blackboard_lms"
        ? `course_bb_${universityId}_`
        : `course_canvas_${universityId}_`;
  const listedIds = new Set(listed.map((c) => c.id));
  const archives = new Map<string, string>();
  for (const row of db.prepare("SELECT json FROM courses").all()) {
    const course = JSON.parse(row.json as string) as Course;
    const term = termSpan(course.term);
    if (
      !course.id.startsWith(prefix) ||
      listedIds.has(course.id) ||
      !term ||
      term.end >= current.start
    )
      continue;
    const archiveId =
      archives.get(term.label) ??
      createArchive(db, term.label, course.universityId, syncedAt, revision);
    archives.set(term.label, archiveId);
    removeCourse(db, course.id, archiveId);
  }
  return current.label;
}

export function archiveBeforeBrightspaceSync(
  db: DatabaseSync,
  courses: readonly { term: string }[],
  universityId: UniversityId,
  syncedAt: string,
  revision: number,
  today: string,
): string | null {
  if (courses.length === 0) return null;
  const knownTerms = distinctCourseTerms(courses);
  if (knownTerms.size > 1) {
    throw new HayzenRpcError(
      "Conflict",
      "Sync returned courses from multiple terms. No rollover was applied.",
    );
  }
  const detectedTerm = knownTerms.size === 1 ? [...knownTerms][0]! : null;
  if (!detectedTerm) {
    if (liveAcademicTerm(db) && hasCourses(db)) {
      throw new HayzenRpcError(
        "Conflict",
        "The enrollment feed did not identify a semester. Existing courses were left untouched.",
      );
    }
    return null;
  }
  if (upcomingTimetableYields(db, detectedTerm, today)) {
    db.exec(`
      DELETE FROM meetings;
      DELETE FROM exams;
      DELETE FROM sources WHERE json_extract(json, '$.kind') IN ('banner_schedule','banner_exam');
    `);
    return detectedTerm;
  }
  archiveBeforeSync(
    db,
    detectedTerm,
    universityId,
    syncedAt,
    revision,
    "Existing course terms could not be dated. No courses were replaced.",
  );
  return detectedTerm;
}

/** How long before a term's first class the SIS may move the workspace into it. */
const UPCOMING_TERM_LEAD_DAYS = 7;

type DatedMeeting = { readonly startDate?: string | undefined };

/** The first class and the day the workspace may move into that term; null once that day is here or when no date is known. */
function upcomingSwitch(
  meetings: readonly DatedMeeting[],
  today: string,
): Pick<HeldSisTerm, "firstClassDate" | "switchDate"> | null {
  const firstClassDate = meetings.flatMap((m) => (m.startDate ? [m.startDate] : [])).sort()[0];
  if (!firstClassDate) return null;
  const first = Date.parse(`${firstClassDate}T00:00:00Z`);
  if (Number.isNaN(first)) return null;
  const switchDate = new Date(first - UPCOMING_TERM_LEAD_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return today < switchDate ? { firstClassDate, switchDate } : null;
}

/**
 * A SIS can list only the next term weeks before it starts (TMU drops the finished term from My
 * Class Schedule), while the LMS still serves the term that just ended and its grades are still
 * arriving. Rolling over then archives live courses the LMS keeps updating and every LMS sync is
 * refused as older data. So a newer SIS term waits until `UPCOMING_TERM_LEAD_DAYS` before its
 * first class. Without a class start date there is nothing to wait for and rollover proceeds.
 * `today` is the student's local date.
 */
export function heldUpcomingSisTerm(
  db: DatabaseSync,
  payload: {
    readonly termLabel?: string | undefined;
    readonly meetings: readonly DatedMeeting[];
  },
  today: string,
): HeldSisTerm | null {
  const incoming = singleAcademicTerm(payload.termLabel);
  const current = liveAcademicTerm(db);
  if (!incoming || !current || incoming.order <= current.order || !hasCourses(db)) return null;
  const upcoming = upcomingSwitch(payload.meetings, today);
  return upcoming && { label: incoming.label, ...upcoming };
}

/** An exam page can still list the live term while the timetable has moved on. Undated terms go by the exam date. */
export function isExamBeforeTerm(
  exam: { readonly termCode?: string | undefined; readonly date: string },
  held: HeldSisTerm,
): boolean {
  const examTerm = singleAcademicTerm(exam.termCode);
  return examTerm
    ? examTerm.order < singleAcademicTerm(held.label)!.order
    : exam.date < held.firstClassDate;
}

/** What to remember about a term that has not started; null when none of its classes has a start date. */
export function toNextTerm(term: UpcomingSisTerm): NextTerm | null {
  const meetings = term.meetings.filter((m) => m.startDate);
  const firstClassDate = meetings.map((m) => m.startDate!).sort()[0];
  return firstClassDate ? { label: term.label, firstClassDate, meetings } : null;
}

/** The stored upcoming term, unless the live semester has already moved past it. */
export function readNextTerm(db: DatabaseSync): NextTerm | undefined {
  const raw = db.prepare("SELECT value FROM meta WHERE key = 'next_term_json'").get()?.value;
  if (typeof raw !== "string") return undefined;
  const next = JSON.parse(raw) as NextTerm;
  const current = liveAcademicTerm(db);
  return current && singleAcademicTerm(next.label)!.order >= current.order ? next : undefined;
}

/** True when the workspace holds only an upcoming SIS timetable, saved before the LMS first reported the current term. */
function upcomingTimetableYields(db: DatabaseSync, lmsTerm: string, today: string): boolean {
  const incoming = singleAcademicTerm(lmsTerm);
  const current = liveAcademicTerm(db);
  if (!incoming || !current || incoming.order >= current.order || hasCourses(db)) return false;
  if (db.prepare("SELECT 1 FROM archived_terms WHERE label = ?").get(incoming.label)) return false;
  const meetings = db
    .prepare("SELECT json FROM meetings")
    .all()
    .map((r) => JSON.parse(r.json as string) as DatedMeeting);
  return upcomingSwitch(meetings, today) !== null;
}

/**
 * Avenue shells often omit the term. A McMaster workspace saved that way can be dated by its
 * saved coursework, or by a Mosaic timetable containing every one of those courses.
 * Unrelated courses stay undated so the existing guard still prevents mixing semesters.
 */
export function dateUndatedMcMasterWorkspace(
  db: DatabaseSync,
  payload: {
    readonly universityId: UniversityId;
    readonly termLabel?: string | undefined;
    readonly meetings: readonly ClassMeeting[];
    readonly exams: readonly ExamEvent[];
  },
): void {
  if (payload.universityId !== "mcmaster") return;
  if (payload.meetings.length === 0 && payload.exams.length === 0) return;
  const incoming = singleAcademicTerm(payload.termLabel);
  if (!incoming || liveAcademicTerm(db)) return;
  const courses = db
    .prepare("SELECT json FROM courses")
    .all()
    .map((r) => JSON.parse(String(r.json)) as Course);
  if (
    courses.length === 0 ||
    courses.some((c) => c.universityId !== "mcmaster" || c.term !== "Current Semester")
  )
    return;

  const assessments = db
    .prepare("SELECT json FROM assessments")
    .all()
    .map((r) => JSON.parse(String(r.json)) as Assessment);
  const announcements = db
    .prepare("SELECT json FROM announcements")
    .all()
    .map((r) => JSON.parse(String(r.json)) as Announcement);
  const norm = (s: string | undefined) => (s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const timetable = new Set(
    payload.meetings.flatMap((m) => (m.courseCode ? [norm(m.courseCode)] : [])),
  );
  const evidence = courses.map((c) => ({
    course: c,
    term: mcmasterTermFromActivity(c.id, assessments, announcements),
    matches: timetable.has(norm(c.code)),
  }));
  const known = new Set(evidence.flatMap((e) => (e.term ? [e.term] : [])));
  if (known.size > 1) return;
  const chosen = [...known][0] ?? incoming.label;
  const safe = evidence.every((e) =>
    e.term ? e.term === chosen : chosen === incoming.label && e.matches,
  );
  if (!safe) return;
  const update = db.prepare("UPDATE courses SET json = ? WHERE id = ?");
  for (const c of courses) update.run(JSON.stringify({ ...c, term: chosen }), c.id);
  db.prepare(
    "INSERT INTO meta (key, value) VALUES ('term_label', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(chosen);
}

export function archiveBeforeSisSync(
  db: DatabaseSync,
  payload: {
    readonly termLabel?: string | undefined;
    readonly meetingsCount: number;
    readonly examsCount: number;
    readonly universityId: UniversityId;
    readonly syncedAt: string;
    readonly revision: number;
  },
): string | null {
  // Transcript/holds alone span terms and must not trigger rollover without active timetable/exams.
  const sisTerm =
    payload.meetingsCount > 0 || payload.examsCount > 0
      ? singleAcademicTerm(payload.termLabel)
      : null;
  if (!sisTerm) return null;
  archiveBeforeSync(
    db,
    sisTerm.label,
    payload.universityId,
    payload.syncedAt,
    payload.revision,
    "Existing course terms could not be dated. No timetable was replaced.",
  );
  return sisTerm.label;
}

export function archiveList(db: DatabaseSync): ArchivedTerm[] {
  return db
    .prepare(
      `SELECT id, label, university_id AS universityId, archived_at AS archivedAt
       FROM archived_terms ORDER BY archived_at DESC, id`,
    )
    .all() as unknown as ArchivedTerm[];
}

function readRows<T>(db: DatabaseSync, termId: string, kind: string): T[] {
  return db
    .prepare("SELECT json FROM term_archive_rows WHERE term_id = ? AND kind = ? ORDER BY rowid")
    .all(termId, kind)
    .map((r) => JSON.parse(r.json as string) as T);
}

export function readArchive(db: DatabaseSync, id: string): SemesterView {
  const term = db.prepare("SELECT * FROM archived_terms WHERE id = ?").get(id);
  if (!term) throw new HayzenRpcError("NotFound", "Archived term not found.");
  return {
    origin: "real",
    universityId: term.university_id as UniversityId,
    revision: Number(term.revision),
    termLabel: String(term.label),
    archivedTermId: id,
    courses: readRows(db, id, "courses"),
    assessments: readRows(db, id, "assessments"),
    meetings: readRows(db, id, "meetings"),
    exams: readRows(db, id, "exams"),
    tasks: readRows(db, id, "tasks"),
    announcements: readRows(db, id, "announcements"),
    sources: readRows(db, id, "sources"),
    changes: readRows(db, id, "changes"),
    transcript: readRows(db, id, "transcript"),
    holds: readRows(db, id, "holds"),
    connections: [],
  };
}

export function readArchiveStudy(db: DatabaseSync, id: string): RpcOutput<"terms.study"> {
  if (!db.prepare("SELECT 1 FROM archived_terms WHERE id = ?").get(id)) {
    throw new HayzenRpcError("NotFound", "Archived term not found.");
  }
  return {
    materials: readRows<CourseMaterial>(db, id, "materials").map(identifyNotebookMaterial),
    flashcards: readRows<Flashcard>(db, id, "flashcards").filter((card) => !card.pageHidden),
    folders: readRows<NoteFolder>(db, id, "note_folders"),
  };
}

export function readArchivePage(
  db: DatabaseSync,
  input: { readonly termId: string; readonly materialId: MaterialId; readonly pageNumber: number },
): RpcOutput<"terms.page"> {
  const page = db
    .prepare(
      `SELECT text_content AS text FROM term_archive_pages
       WHERE term_id = ? AND material_id = ? AND page_number = ?`,
    )
    .get(input.termId, input.materialId, input.pageNumber);
  const annotations = db
    .prepare(
      `SELECT json FROM term_archive_rows
       WHERE term_id = ? AND kind = 'annotations'
         AND json_extract(json, '$.materialId') = ?
         AND json_extract(json, '$.pageNumber') = ?
         AND COALESCE(json_extract(json, '$.pageHidden'), 0) = 0
       ORDER BY rowid`,
    )
    .all(input.termId, input.materialId, input.pageNumber)
    .map((r) => JSON.parse(r.json as string) as MaterialAnnotation);
  if (
    !page &&
    annotations.length === 0 &&
    !db
      .prepare(
        "SELECT 1 FROM term_archive_rows WHERE term_id = ? AND kind = 'materials' AND entity_id = ?",
      )
      .get(input.termId, input.materialId)
  ) {
    throw new HayzenRpcError("NotFound", "Archived material not found in this term.");
  }
  return { text: String(page?.text ?? ""), annotations };
}

export function archivedMaterialByHash(db: DatabaseSync, hash: string): CourseMaterial | null {
  const row = db
    .prepare(
      "SELECT json FROM term_archive_rows WHERE kind = 'materials' AND json_extract(json, '$.sha256') = ? LIMIT 1",
    )
    .get(hash);
  return row ? (JSON.parse(row.json as string) as CourseMaterial) : null;
}
