import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ArchivedTerm, CourseMaterial, SemesterView, UniversityId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { parseAcademicTerm } from "@hayzen/core";

export function singleAcademicTerm(label: string | undefined) {
  const term = label && parseAcademicTerm(label);
  if (!term || term.season === "full_year") return null;
  return {
    label: term.label,
    order: term.year * 4 + ["winter", "spring", "summer", "fall"].indexOf(term.season),
  };
}

export function incomingCourseTerm(courses: readonly { term: string }[]): string | null {
  const labels = new Set(courses.map((c) => singleAcademicTerm(c.term)?.label ?? ""));
  return labels.size === 1 ? [...labels][0] || null : null;
}

/** Legacy v7 workspaces can have a placeholder header but usable course labels. */
export function liveAcademicTerm(db: DatabaseSync) {
  const header = db.prepare("SELECT value FROM meta WHERE key = 'term_label'").get()?.value;
  const known = singleAcademicTerm(typeof header === "string" ? header : undefined);
  if (known) return known;
  const rows = db.prepare("SELECT DISTINCT json_extract(json,'$.term') AS term FROM courses").all();
  return singleAcademicTerm(
    incomingCourseTerm(rows.map((r) => ({ term: String(r.term ?? "") }))) ?? undefined,
  );
}

export function archiveList(db: DatabaseSync): ArchivedTerm[] {
  return db
    .prepare(`SELECT id, label, university_id AS universityId, archived_at AS archivedAt
    FROM archived_terms ORDER BY archived_at DESC, id`)
    .all() as unknown as ArchivedTerm[];
}

/** Caller owns a single transaction covering the archive, reset and incoming sync. */
export function archiveBeforeSync(
  db: DatabaseSync,
  incomingLabel: string | undefined,
  universityId: UniversityId,
  syncedAt: string,
  revision: number,
) {
  const incoming = singleAcademicTerm(incomingLabel);
  const current = liveAcademicTerm(db);
  if (!incoming || !current || incoming.order === current.order) return;
  if (incoming.order < current.order) {
    throw new HayzenRpcError(
      "Conflict",
      `Sync returned ${incoming.label}; the live term is ${current.label}. No older data was applied.`,
    );
  }
  const id = randomUUID();
  const priorUniversity = db
    .prepare("SELECT json_extract(json,'$.universityId') AS id FROM courses LIMIT 1")
    .get()?.id;
  db.prepare("INSERT INTO archived_terms VALUES (?, ?, ?, ?, ?)").run(
    id,
    current.label,
    typeof priorUniversity === "string" ? priorUniversity : universityId,
    syncedAt,
    revision,
  );
  // The table/column names here are fixed application constants, never client input.
  const snapshot = (table: string, where = "1") =>
    db
      .prepare(`INSERT INTO term_archive_rows
    SELECT ?, ?, id, json FROM ${table} WHERE ${where}`)
      .run(id, table);
  const academic = [
    "courses",
    "assessments",
    "meetings",
    "exams",
    "tasks",
    "announcements",
    "sources",
    "changes",
    "receipts",
  ];
  for (const table of [...academic, "transcript", "holds"]) snapshot(table);
  const academicMaterials = "SELECT id FROM materials WHERE course_id IS NOT NULL";
  const study = [
    ["annotations", `course_id IS NOT NULL OR material_id IN (${academicMaterials})`],
    ["flashcards", `course_id IS NOT NULL OR material_id IN (${academicMaterials})`],
    ["note_folders", "course_id IS NOT NULL"],
    ["materials", "course_id IS NOT NULL"],
  ] as const;
  for (const [table, where] of study) snapshot(table, where);
  db.prepare(`INSERT INTO term_archive_pages SELECT ?, material_id, page_number, heading, text_content
    FROM material_pages WHERE material_id IN (${academicMaterials})`).run(id);
  db.prepare(`INSERT INTO term_archive_rows SELECT ?, 'annotation_ops', op_id, json FROM annotation_ops
    WHERE material_id IN (${academicMaterials})`).run(id);
  db.exec(`DELETE FROM material_chunks_fts WHERE material_id IN (${academicMaterials});
    DELETE FROM annotation_ops WHERE material_id IN (${academicMaterials});`);
  for (const [table, where] of study) db.exec(`DELETE FROM ${table} WHERE ${where}`);
  for (const table of academic) {
    if (table === "sources") {
      // These sources back student-wide records which survive a term change.
      db.exec(
        "DELETE FROM sources WHERE course_id IS NOT NULL OR COALESCE(json_extract(json, '$.kind'), '') NOT IN ('banner_grades','banner_holds','banner_status','uachieve_audit')",
      );
    } else if (table === "tasks") {
      db.exec(
        "DELETE FROM tasks WHERE json_extract(json,'$.courseId') IS NOT NULL OR json_extract(json,'$.assessmentId') IS NOT NULL OR json_extract(json,'$.due') IS NOT NULL",
      );
    } else db.exec(`DELETE FROM ${table}`);
  }
  // Transcript, holds, profile, audit, SSO connections, unfiled personal notebooks, and
  // chat threads span terms. Keep them intact; do not copy expired deadline/task queues.
}

function readRows<T>(db: DatabaseSync, termId: string, kind: string): T[] {
  return db
    .prepare("SELECT json FROM term_archive_rows WHERE term_id=? AND kind=? ORDER BY rowid")
    .all(termId, kind)
    .map((r) => JSON.parse(r.json as string) as T);
}
export function readArchive(db: DatabaseSync, id: string): SemesterView {
  const term = db.prepare("SELECT * FROM archived_terms WHERE id=?").get(id);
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
export function archivedMaterialByHash(db: DatabaseSync, hash: string): CourseMaterial | null {
  const row = db
    .prepare(
      "SELECT json FROM term_archive_rows WHERE kind='materials' AND json_extract(json, '$.sha256')=? LIMIT 1",
    )
    .get(hash);
  return row ? (JSON.parse(row.json as string) as CourseMaterial) : null;
}
export { readRows as readArchiveRows };
