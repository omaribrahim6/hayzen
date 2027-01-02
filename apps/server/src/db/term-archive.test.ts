import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { parsePeopleSoftTerm, selectToday, selectCurrentTermCourses } from "@hayzen/core";
import { createDemoSemester } from "@hayzen/core/demo";
import type {
  AssessmentId,
  CourseId,
  CourseMaterial,
  ExamEvent,
  ExamId,
  MaterialId,
  Source,
  SourceId,
} from "@hayzen/contracts";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { SqliteEngine } from "./sqlite-engine.js";
import { isExamBeforeTerm } from "./term-archive.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { searchToolCatalog } from "../tools/exposure.js";
import { HAYZEN_TOOLS } from "../tools/registry.js";

afterEach(cleanupTempDirs);
const id = "course_bs_reused" as CourseId;
const assessmentId = "asmt_bs_reused" as AssessmentId;
const materialId = "mat_binder" as MaterialId;
const hash = "a".repeat(64);
const timestamp = "2027-01-03T10:00:00.000Z";
const synthetic = createDemoSemester();
function feed(term: string, title = term, courseId = id) {
  return {
    universityId: synthetic.universityId,
    courses: [{ ...synthetic.courses[0]!, id: courseId, code: "TEST 1000", name: title, term }],
    assessments: [
      {
        id: assessmentId,
        courseId,
        title,
        kind: "Assignment" as const,
        weight: 10,
        score: null,
        state: "upcoming" as const,
        due: { date: "2027-01-04", tz: "UTC", dateOnly: true },
        sourceIds: [],
      },
    ],
    proposedChanges: [],
    sources: [],
    syncedAt: timestamp,
  };
}
const notebook: CourseMaterial = {
  id: materialId,
  courseId: id,
  sourceKind: "local_import",
  title: "Practice sheet",
  fileName: "practice.txt",
  mimeType: "text/plain",
  byteSize: 18,
  pageCount: 1,
  modulePath: "",
  sha256: hash,
  downloadState: "indexed",
  createdAt: timestamp,
  updatedAt: timestamp,
};
describe("term archive", () => {
  it("separates retakes, study files, annotations, and deadlines without switching live data", () => {
    const dir = makeTempDir();
    let engine = new SqliteEngine(dir);
    try {
      engine.applyBrightspaceSync(feed("Fall 2026", "Old test"));
      engine.updateAssessment({ id: assessmentId, score: 83, notes: "keep my work" });
      engine.createTask({ title: "Fall deadline", assessmentId });
      engine.createTask({ title: "Personal reminder" });
      const chat = engine.createThread("Long-running study chat");
      engine.upsertMaterial(notebook, [{ pageNumber: 1, textContent: "Original worksheet" }]);
      engine.upsertAnnotation({ materialId, pageNumber: 1, kind: "highlight", quote: "Original" });
      engine.createFlashcards([{ materialId, front: "Fall-only question", back: "Fall answer" }]);
      // An unfiled personal item is not owned by the departing term.
      const { courseId: _course, sha256: _hash, ...unfiled } = notebook;
      const personalId = "mat_personal" as MaterialId;
      engine.upsertMaterial({ ...unfiled, id: personalId });
      engine.applyBrightspaceSync(feed("Winter 2027", "New test"));
      const terms = engine.listArchivedTerms();
      expect(terms.map((t) => t.label)).toEqual(["Fall 2026"]);
      const termId = terms[0]!.id;
      expect(engine.getArchivedSemester(termId).assessments).toMatchObject([
        { id: assessmentId, score: 83, notes: "keep my work", title: "Old test" },
      ]);
      expect(engine.getArchivedSemester(termId).tasks.map((t) => t.title)).toEqual([
        "Fall deadline",
      ]);
      expect(engine.searchMaterials({ query: "Original worksheet" })).toEqual([]);
      expect(engine.getArchivedStudy(termId).materials.map((m) => m.id)).toEqual([materialId]);
      expect(engine.getArchivedPage({ termId, materialId, pageNumber: 1 })).toMatchObject({
        text: "Original worksheet",
        annotations: [{ quote: "Original" }],
      });
      expect(engine.getArchivedStudy(termId).flashcards.map((c) => c.front)).toEqual([
        "Fall-only question",
      ]);
      expect(engine.listFlashcards()).toEqual([]);
      expect(engine.archivedBlobReference(hash)?.id).toBe(materialId);
      expect(engine.getMaterialBySha256(hash)).toBeNull();
      expect(engine.listMaterials().map((m) => m.id)).toEqual([personalId]);
      expect(engine.listThreads().map((t) => t.id)).toContain(chat.id);
      const current = engine.getSemester();
      expect(current.termLabel).toBe("Winter 2027");
      expect(current.assessments).toMatchObject([{ title: "New test", score: null }]);
      const today = selectToday(current, new Date(timestamp), "UTC");
      expect(today.openTasks.map((t) => t.title)).toEqual(["Personal reminder"]);
      expect(today.urgentAssessments.map((x) => x.assessment.title)).toEqual(["New test"]);
      engine.applyBrightspaceSync(feed("Winter 2027", "New test"));
      engine.close();
      engine = new SqliteEngine(dir);
      expect(engine.listArchivedTerms()).toHaveLength(1);
      expect(engine.getArchivedSemester(termId).courses[0]!.name).toBe("Old test");
      expect(engine.getSemester().courses[0]!.name).toBe("New test");
      expect(() => engine.applyBrightspaceSync(feed("Fall 2026", "Late response"))).toThrow(
        /older data/i,
      );
      expect(engine.getSemester().courses[0]!.name).toBe("New test");
    } finally {
      engine.close();
    }
  });
  it("leaves the old semester untouched when an incoming transaction fails after archiving", () => {
    const dir = makeTempDir();
    const engine = new SqliteEngine(dir);
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      const db = new DatabaseSync(join(dir, "hayzen.db"));
      try {
        db.exec(
          "CREATE TRIGGER reject_fixture BEFORE INSERT ON courses BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;",
        );
      } finally {
        db.close();
      }
      expect(() => engine.applyBrightspaceSync(feed("Winter 2027"))).toThrow("synthetic failure");
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(engine.getSemester().courses.map((c) => c.term)).toEqual(["Fall 2026"]);
    } finally {
      engine.close();
    }
  });
  it("migrates an existing v7 workspace without moving or reseeding live records", () => {
    const dir = makeTempDir();
    let engine = new SqliteEngine(dir);
    engine.applyBrightspaceSync(feed("Fall 2026"));
    engine.close();
    const db = new DatabaseSync(join(dir, "hayzen.db"));
    try {
      db.exec(
        "DROP TABLE term_archive_pages; DROP TABLE term_archive_rows; DROP TABLE archived_terms; PRAGMA user_version = 7;",
      );
    } finally {
      db.close();
    }
    engine = new SqliteEngine(dir);
    try {
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(engine.getSemester().assessments[0]?.id).toBe(assessmentId);
      engine.applyBrightspaceSync(feed("Winter 2027"));
      expect(engine.getArchivedSemester(engine.listArchivedTerms()[0]!.id).courses[0]?.id).toBe(id);
    } finally {
      engine.close();
    }
  });
  it("ignores empty enrollment and transcript-only SIS feeds and rejects uncertain term changes", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      engine.applyBrightspaceSync({ ...feed("Winter 2027"), courses: [], assessments: [] });
      engine.applySisSync({
        universityId: synthetic.universityId,
        meetings: [],
        exams: [],
        transcript: [],
        holds: [],
        sources: [],
        termLabel: "Winter 2027",
        syncedAt: timestamp,
      });
      const mixed = feed("Winter 2027");
      expect(() =>
        engine.applyBrightspaceSync({
          ...mixed,
          courses: [
            ...mixed.courses,
            ...feed("Fall 2026", "Fall", "course_bs_other" as CourseId).courses,
          ],
        }),
      ).toThrow(/multiple terms/i);
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(engine.getSemester().termLabel).toBe("Fall 2026");
    } finally {
      engine.close();
    }
  });
  it("handles a SIS timetable arriving before the LMS and leaves one archive across both syncs", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      const sis = (termLabel: string) => ({
        universityId: synthetic.universityId,
        meetings: [{ ...synthetic.meetings[0]!, courseId: id }],
        exams: [],
        transcript: [],
        holds: [],
        sources: [],
        termLabel,
        syncedAt: timestamp,
      });
      engine.applySisSync(sis("Fall 2026"));
      engine.applySisSync(sis("Winter 2027"));
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026"]);
      expect(engine.getArchivedSemester(engine.listArchivedTerms()[0]!.id).meetings).toHaveLength(
        1,
      );
      expect(engine.getSemester().assessments).toHaveLength(0);
      engine.applyBrightspaceSync(feed("Winter 2027"));
      expect(engine.getSemester().courses.map((c) => c.term)).toEqual(["Winter 2027"]);
      expect(() => engine.applySisSync(sis("Fall 2026"))).toThrow(/older data/i);
      expect(engine.listArchivedTerms()).toHaveLength(1);
    } finally {
      engine.close();
    }
  });
  it("holds a SIS term that has not started, keeps the live term syncing, and switches a week before class", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(feed("Fall 2026", "TEST 1000 - Fall 2026"));
      const source = (kind: "banner_schedule" | "banner_grades") => ({
        id: `src_${kind}` as SourceId,
        kind,
        title: kind,
        quote: "synthetic",
        location: "synthetic",
        observedAt: timestamp,
        authority: "official" as const,
      });
      const winter = (syncedAt: string) => ({
        universityId: synthetic.universityId,
        meetings: [
          {
            ...synthetic.meetings[0]!,
            courseId: id,
            startDate: "2027-01-11",
            endDate: "2027-04-23",
          },
        ],
        courseTitles: [{ id, name: "A Winter topic" }],
        registrations: [{ term: "Winter 2027", code: "TEST 1000", name: "A Winter topic" }],
        exams: [],
        transcript: [],
        holds: [],
        sources: [source("banner_schedule"), source("banner_grades")],
        termLabel: "Winter 2027",
        syncedAt,
      });

      // 19 days before the first class: Winter is listed, but Fall is still what the LMS serves.
      const early = engine.applySisSync(winter("2026-12-23T10:00:00.000Z"));
      expect(early.heldTerm).toEqual({
        label: "Winter 2027",
        firstClassDate: "2027-01-11",
        switchDate: "2027-01-04",
      });
      expect(early.meetingsSynced).toBe(0);
      expect(engine.getSemester().registrations).toEqual(
        winter("2026-12-23T10:00:00.000Z").registrations,
      );
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(engine.getSemester().termLabel).toBe("Fall 2026");
      expect(engine.getSemester().courses[0]!.name).toBe("TEST 1000 - Fall 2026");
      expect(engine.getSemester().meetings).toEqual([]);
      expect(engine.getSemester().sources.map((s) => s.id)).toEqual(["src_banner_grades"]);
      expect(() => engine.applyBrightspaceSync(feed("Fall 2026"))).not.toThrow();

      // The evening before the switch in Toronto (already Jan 4 in UTC) it still holds.
      expect(engine.applySisSync(winter("2027-01-04T04:59:00.000Z")).heldTerm).toBeDefined();
      const late = engine.applySisSync(winter("2027-01-04T05:00:00.000Z"));
      expect(late.heldTerm).toBeUndefined();
      expect(late.meetingsSynced).toBe(1);
      expect(engine.getSemester().registrations).toHaveLength(1);
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026"]);
      expect(engine.getSemester().termLabel).toBe("Winter 2027");
      expect(engine.getSemester().meetings).toHaveLength(1);
    } finally {
      engine.close();
    }
  });
  const upcoming = (termLabel: string, startDate: string, syncedAt: string) => ({
    universityId: synthetic.universityId,
    meetings: [{ ...synthetic.meetings[0]!, courseId: id, startDate }],
    exams: [] as ExamEvent[],
    transcript: [],
    holds: [],
    sources: [] as Source[],
    termLabel,
    syncedAt,
  });
  it.each([
    ["America/Toronto", "2027-08-31T03:59:00.000Z", "2027-08-31T04:00:00.000Z"],
    ["America/Vancouver", "2027-08-31T06:59:00.000Z", "2027-08-31T07:00:00.000Z"],
  ])(
    "releases a held term at local midnight during daylight time in %s",
    (timezone, before, on) => {
      const engine = new SqliteEngine(makeTempDir());
      try {
        engine.updateSettings({ timezone });
        engine.applyBrightspaceSync(feed("Winter 2027"));
        expect(engine.applySisSync(upcoming("Fall 2027", "2027-09-07", before)).heldTerm).toEqual({
          label: "Fall 2027",
          firstClassDate: "2027-09-07",
          switchDate: "2027-08-31",
        });
        expect(
          engine.applySisSync(upcoming("Fall 2027", "2027-09-07", on)).heldTerm,
        ).toBeUndefined();
        expect(engine.getSemester().termLabel).toBe("Fall 2027");
      } finally {
        engine.close();
      }
    },
  );
  it("keeps the live term's timetable, courses and grades while a term is held, and still takes its exams, transcript, holds and profile", () => {
    const engine = new SqliteEngine(makeTempDir());
    const { termCode: _, ...base } = synthetic.exams[0]!;
    const exam = (name: string, date: string, termCode?: string): ExamEvent => ({
      ...base,
      ...(termCode ? { termCode } : {}),
      id: `exam_${name}` as ExamId,
      courseId: id,
      courseCode: name,
      date,
      sourceIds: ["src_exams" as SourceId],
    });
    const examSource: Source = {
      id: "src_exams" as SourceId,
      kind: "banner_exam",
      title: "Exams",
      quote: "synthetic",
      location: "synthetic",
      observedAt: timestamp,
      authority: "official",
    };
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      engine.applySisSync(upcoming("Fall 2026", "2026-09-09", "2026-12-01T10:00:00.000Z"));
      engine.updateAssessment({ id: assessmentId, score: 83, notes: "keep my work" });
      const before = engine.getSemester();

      const winterOnly = engine.applySisSync({
        ...upcoming("Winter 2027", "2027-01-11", "2026-12-08T10:00:00.000Z"),
        exams: [exam("LATER 1000", "2027-04-20")],
        sources: [examSource],
      });
      expect(winterOnly).toMatchObject({ meetingsSynced: 0, examsSynced: 0 });
      expect(engine.getSemester().exams).toEqual([]);
      expect(engine.getSemester().sources).toEqual([]);

      const saved = engine.applySisSync({
        ...upcoming("Winter 2027", "2027-01-11", "2026-12-08T11:00:00.000Z"),
        exams: [
          exam("TEST 1000", "2026-12-15"),
          exam("DEFER 1000", "2027-01-20", "20269"),
          exam("DEFER 2000", "2027-01-21", "202630"),
          exam("LATER 1000", "2027-04-20", "20271"),
        ],
        transcript: [synthetic.transcript![0]!],
        holds: [{ id: "hold_1", holdType: "Library", reason: "Fine", blocksRegistration: true }],
        profile: { cumulativeGpa: 9.5 },
        sources: [examSource],
      });
      const after = engine.getSemester();
      expect(saved).toMatchObject({ heldTerm: { label: "Winter 2027" }, examsSynced: 3 });
      expect(after.termLabel).toBe("Fall 2026");
      expect(after.meetings).toEqual(before.meetings);
      expect(after.courses).toEqual(before.courses);
      expect(after.assessments).toEqual(before.assessments);
      expect(after.exams.map((e) => e.courseCode)).toEqual([
        "TEST 1000",
        "DEFER 1000",
        "DEFER 2000",
      ]);
      expect(after.sources.map((s) => s.id)).toEqual(["src_exams"]);
      expect(after.transcript).toHaveLength(1);
      expect(after.holds).toHaveLength(1);
      expect(after.profile?.cumulativeGpa).toBe(9.5);
      expect(engine.listArchivedTerms()).toEqual([]);
    } finally {
      engine.close();
    }
  });
  it("remembers when the held term starts until that term is live", () => {
    const dir = makeTempDir();
    const winter = (syncedAt: string) => upcoming("Winter 2027", "2027-01-11", syncedAt);
    const nextTerm = { label: "Winter 2027", firstClassDate: "2027-01-11" };
    let engine = new SqliteEngine(dir);
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      expect(engine.getSemester().nextTerm).toBeUndefined();
      engine.applySisSync(winter("2026-12-23T10:00:00.000Z"));
      engine.applySisSync({ ...winter("2026-12-24T10:00:00.000Z"), meetings: [] });
      engine.close();
      engine = new SqliteEngine(dir);
      expect(engine.getSemester().nextTerm).toMatchObject(nextTerm);
      expect(engine.getSemester().nextTerm?.meetings).toHaveLength(1);
      expect(engine.getSemester().meetings).toEqual([]);

      // The course site can move first, before the portal's timetable is applied.
      engine.applyBrightspaceSync(feed("Winter 2027"));
      expect(engine.getSemester()).toMatchObject({ termLabel: "Winter 2027", nextTerm });
      engine.applySisSync(winter("2027-01-05T10:00:00.000Z"));
      expect(engine.getSemester().nextTerm).toBeUndefined();
      expect(engine.getSemester().meetings).toHaveLength(1);

      engine.applySisSync(upcoming("Spring 2027", "2027-05-10", "2027-02-01T10:00:00.000Z"));
      expect(engine.getSemester().nextTerm?.label).toBe("Spring 2027");
      engine.applyBrightspaceSync(feed("Fall 2027"));
      expect(engine.getSemester().nextTerm).toBeUndefined();
    } finally {
      engine.close();
    }
  });
  it("lets the course site load the current term when an upcoming SIS term landed in an empty workspace first", () => {
    const engine = new SqliteEngine(makeTempDir());
    const early = "2026-12-23T10:00:00.000Z";
    try {
      engine.applySisSync(upcoming("Winter 2027", "2027-01-11", early));
      expect(engine.getSemester().termLabel).toBe("Winter 2027");
      engine.applyBrightspaceSync({ ...feed("Fall 2026"), syncedAt: early });
      expect(engine.getSemester().termLabel).toBe("Fall 2026");
      expect(engine.getSemester().courses).toHaveLength(1);
      expect(engine.getSemester().meetings).toEqual([]);
      expect(
        engine.applySisSync(upcoming("Winter 2027", "2027-01-11", early)).heldTerm,
      ).toBeDefined();
      expect(engine.listArchivedTerms()).toEqual([]);
    } finally {
      engine.close();
    }
  });
  it("still refuses an older LMS term once the SIS term is due or the older term is archived", () => {
    const due = new SqliteEngine(makeTempDir());
    try {
      due.applySisSync(upcoming("Winter 2027", "2027-01-11", "2027-01-05T10:00:00.000Z"));
      expect(() =>
        due.applyBrightspaceSync({ ...feed("Fall 2026"), syncedAt: "2027-01-05T10:00:00.000Z" }),
      ).toThrow(/older data/i);
      expect(due.getSemester().meetings).toHaveLength(1);
    } finally {
      due.close();
    }
    const archived = new SqliteEngine(makeTempDir());
    try {
      const early = "2026-12-23T10:00:00.000Z";
      archived.applyBrightspaceSync({ ...feed("Fall 2026"), syncedAt: early });
      const { startDate: _, ...undated } = upcoming("Winter 2027", "2027-01-11", early)
        .meetings[0]!;
      archived.applySisSync({
        ...upcoming("Winter 2027", "2027-01-11", early),
        meetings: [undated],
      });
      archived.applySisSync(upcoming("Winter 2027", "2027-01-11", early));
      expect(() =>
        archived.applyBrightspaceSync({ ...feed("Fall 2026"), syncedAt: early }),
      ).toThrow(/older data/i);
      expect(archived.listArchivedTerms()).toHaveLength(1);
    } finally {
      archived.close();
    }
  });
  it("does not hold a newer SIS term without a class start date or without live courses", () => {
    const sis = (meeting: object) => ({
      universityId: synthetic.universityId,
      meetings: [{ ...synthetic.meetings[0]!, courseId: id, ...meeting }],
      exams: [],
      transcript: [],
      holds: [],
      sources: [],
      termLabel: "Winter 2027",
      syncedAt: "2026-12-23T10:00:00.000Z",
    });
    const undated = new SqliteEngine(makeTempDir());
    try {
      undated.applyBrightspaceSync(feed("Fall 2026"));
      expect(undated.applySisSync(sis({})).heldTerm).toBeUndefined();
      expect(undated.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026"]);
    } finally {
      undated.close();
    }
    const empty = new SqliteEngine(makeTempDir());
    try {
      const saved = empty.applySisSync(sis({ startDate: "2027-01-11" }));
      expect(saved.heldTerm).toBeUndefined();
      expect(saved.meetingsSynced).toBe(1);
      expect(empty.getSemester().termLabel).toBe("Winter 2027");
    } finally {
      empty.close();
    }
  });
  it("rolls over cleanly with a full-year course alongside single-term courses and keeps demo isolated", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const fullYearCourse = feed("2026-2027", "Capstone", "course_bs_fy" as CourseId).courses[0]!;
      const fall = feed("Fall 2026", "Fall Course");
      engine.applyBrightspaceSync({ ...fall, courses: [...fall.courses, fullYearCourse] });
      const winter = feed("Winter 2027", "Winter Course");
      engine.applyBrightspaceSync({ ...winter, courses: [...winter.courses, fullYearCourse] });
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026"]);
      expect(engine.getSemester().termLabel).toBe("Winter 2027");
      engine.loadDemo();
      expect(engine.listArchivedTerms()).toEqual([]);
    } finally {
      engine.close();
    }
  });
  it("scopes AI lookup and search to current data unless the archive ID is explicit", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    try {
      await store.applyBrightspaceSync(feed("Fall 2026", "Archive-only fiction"));
      await store.applyBrightspaceSync(feed("Winter 2027", "Current fiction"));
      const termId = (await store.listArchivedTerms())[0]!.id;
      expect(searchToolCatalog(HAYZEN_TOOLS, "past semester archive").map((t) => t.name)).toContain(
        "list_terms",
      );
      const dispatcher = HAYZEN_TOOLS.find((t) => t.name === "tool_call")!;
      const call = (name: string, args: Record<string, unknown>) =>
        dispatcher.execute({ name, arguments: args }, store);
      expect(JSON.stringify((await call("get_course", { courseId: id })).data)).not.toContain(
        "Archive-only fiction",
      );
      expect(JSON.stringify((await call("get_course", { courseId: id, termId })).data)).toContain(
        "Archive-only fiction",
      );
      expect(
        JSON.stringify((await call("search_semester", { query: "Archive-only", termId })).data),
      ).toContain("Archive-only fiction");
      expect(
        JSON.stringify((await call("search_semester", { query: "Archive-only" })).data),
      ).not.toContain("Archive-only fiction");
      expect(
        JSON.stringify((await call("get_course", { courseId: id, termId })).data),
      ).not.toContain(assessmentId);
      expect(JSON.stringify((await call("list_terms", {})).data)).toContain(termId);
    } finally {
      await store.close();
    }
  });
});

it.each(["incomplete", "filtered", "dropped"] as const)(
  "preserves work for a %s enrollment",
  (mode) => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const old = feed("Fall 2026");
      engine.applyBrightspaceSync(old);
      engine.upsertMaterial(notebook, [{ pageNumber: 1, textContent: "Saved worksheet" }]);
      engine.upsertAnnotation({ materialId, pageNumber: 1, kind: "highlight", quote: "Saved" });
      engine.createFlashcards([{ materialId, front: "Question", back: "Answer" }]);
      engine.createTask({ title: "Read", assessmentId });
      const other = feed("Fall 2026", "Other", "course_bs_other" as CourseId);
      engine.applyBrightspaceSync({
        ...other,
        assessments: [],
        ...(mode === "incomplete"
          ? {}
          : { completeEnrollmentOrgIds: mode === "filtered" ? ["other", "reused"] : ["other"] }),
      });
      if (mode === "dropped") {
        const archive = engine.listArchivedTerms()[0];
        expect(archive?.label).toBe("Fall 2026 (dropped)");
        expect(
          engine.getArchivedPage({ termId: archive!.id, materialId, pageNumber: 1 }),
        ).toMatchObject({ text: "Saved worksheet", annotations: [{ quote: "Saved" }] });
        expect(engine.getArchivedStudy(archive!.id).flashcards).toHaveLength(1);
        expect(engine.listMaterials()).toEqual([]);
        expect(engine.listFlashcards()).toEqual([]);
        expect(engine.getSemester().tasks).toEqual([]);
      } else {
        expect(engine.getSemester().courses.map((c) => c.id)).toContain(id);
        expect(engine.listArchivedTerms()).toEqual([]);
      }
    } finally {
      engine.close();
    }
  },
);

it("leaves courses alone when the enrollment feed selects none", () => {
  const engine = new SqliteEngine(makeTempDir());
  try {
    engine.applyBrightspaceSync(feed("Fall 2026"));
    for (const completeEnrollmentOrgIds of [[], ["orientation"]])
      engine.applyBrightspaceSync({
        ...feed("Fall 2026"),
        courses: [],
        assessments: [],
        completeEnrollmentOrgIds,
      });
    expect(engine.getSemester().courses).toHaveLength(1);
    expect(engine.getSemester().assessments).toHaveLength(1);
  } finally {
    engine.close();
  }
});

it.each(["added item", "outline"])(
  "archives a dropped course when the only work in it is an %s",
  (work) => {
    const engine = new SqliteEngine(makeTempDir());
    const base = feed("Fall 2026");
    const syllabus = {
      materialId,
      contentHash: hash,
      consolidatedAt: timestamp,
      schemaVersion: 1 as const,
      facts: [],
    };
    try {
      engine.applyBrightspaceSync(
        work === "outline" ? { ...base, courses: [{ ...base.courses[0]!, syllabus }] } : base,
      );
      if (work === "added item")
        engine.createAssessment({
          courseId: id,
          title: "Reading group",
          kind: "Assignment",
          weight: null,
        });
      engine.applyBrightspaceSync({
        ...feed("Fall 2026", "Other", "course_bs_other" as CourseId),
        assessments: [],
        completeEnrollmentOrgIds: ["other"],
      });
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026 (dropped)"]);
    } finally {
      engine.close();
    }
  },
);

it("keeps an item live when its old lab shell is dropped after the item moved to the lecture", () => {
  const engine = new SqliteEngine(makeTempDir());
  const lecture = "course_bs_lecture" as CourseId;
  try {
    engine.applyBrightspaceSync(feed("Fall 2026"));
    engine.applyBrightspaceSync(feed("Fall 2026", "Lecture", lecture));
    engine.updateAssessment({ id: assessmentId, notes: "Bring goggles" });
    engine.applyBrightspaceSync({
      ...feed("Fall 2026", "Lecture", lecture),
      completeEnrollmentOrgIds: ["lecture"],
    });
    expect(engine.getSemester().assessments).toMatchObject([
      { courseId: lecture, notes: "Bring goggles" },
    ]);
  } finally {
    engine.close();
  }
});

it.each([true, false])(
  "clears resolved changes and all receipts when a dropped course is pruned (hasWork %s)",
  (hasWork) => {
    const dir = makeTempDir();
    const engine = new SqliteEngine(dir);
    const keptCourse = "course_bs_kept" as CourseId;
    const keptAsmt = "asmt_bs_kept" as AssessmentId;
    try {
      const droppedFeed = feed("Fall 2026");
      const keptFeed = {
        ...feed("Fall 2026", "Kept", keptCourse),
        assessments: [{ ...droppedFeed.assessments[0]!, id: keptAsmt, courseId: keptCourse }],
      };
      engine.applyBrightspaceSync({
        ...droppedFeed,
        courses: [...droppedFeed.courses, ...keptFeed.courses],
        assessments: [...droppedFeed.assessments, ...keptFeed.assessments],
      });
      const propose = (entityId: AssessmentId, newValue: string) =>
        engine.proposeChange({
          entityType: "assessment",
          entityId,
          entityTitle: "Fall 2026",
          field: "notes",
          oldValue: null,
          newValue,
          oldDisplay: "",
          newDisplay: newValue,
          reason: "test",
          proposedBy: "ai_assistant",
          sourceIds: [],
        }).change.id;
      const dismissedId = propose(assessmentId, "dismissed note");
      engine.dismissChange(dismissedId);
      const reopenedId = propose(assessmentId, "reopened note");
      engine.dismissChange(reopenedId);
      engine.undoChange(reopenedId); // pending again, with dismiss + undo receipts in SQLite
      let approvedId: string | undefined;
      if (hasWork) {
        approvedId = propose(assessmentId, "saved work note");
        engine.approveChange(approvedId as never);
      }
      const keptChange = propose(keptAsmt, "kept note");
      engine.approveChange(keptChange);

      engine.applyBrightspaceSync({
        ...keptFeed,
        completeEnrollmentOrgIds: ["kept"],
      });

      expect(engine.getSemester().changes.map((c) => c.id)).toEqual([keptChange]);
      const db = new DatabaseSync(join(dir, "hayzen.db"), { readOnly: true });
      try {
        const receiptChanges = (
          db.prepare("SELECT DISTINCT change_id FROM receipts").all() as Array<{
            change_id: string;
          }>
        ).map((r) => r.change_id);
        expect(receiptChanges).toEqual([keptChange]);
      } finally {
        db.close();
      }
      if (hasWork) {
        const [archive] = engine.listArchivedTerms();
        expect(archive?.label).toBe("Fall 2026 (dropped)");
        expect(
          engine
            .getArchivedSemester(archive!.id)
            .changes.map((c) => c.id)
            .sort(),
        ).toEqual([approvedId!, dismissedId, reopenedId].sort());
      } else {
        expect(engine.listArchivedTerms()).toEqual([]);
      }
      engine.undoChange(keptChange);
      expect(engine.getSemester().assessments[0]?.notes).toBeUndefined();
    } finally {
      engine.close();
    }
  },
);

it.each([false, true])("retains manual due and live category on resync (retired %s)", (retired) => {
  const engine = new SqliteEngine(makeTempDir());
  try {
    const input = feed("Fall 2026");
    const categoryId = "cat_manual" as import("@hayzen/contracts").CategoryId;
    const category = {
      id: categoryId,
      name: "Work",
      weight: 25,
      dropLowest: 0,
      itemWeighting: "weighted" as const,
    };
    const courses = [{ ...input.courses[0]!, grading: { categories: [category] } }];
    const original = input.assessments[0]!;
    const { due, ...undated } = original;
    const fresh = { ...undated, id: retired ? ("asmt_bs_survivor" as AssessmentId) : assessmentId };
    engine.applyBrightspaceSync({
      ...input,
      courses,
      assessments: [{ ...original, categoryId, categoryWeight: 20 }, ...(retired ? [fresh] : [])],
    });
    const next = {
      ...input,
      courses,
      assessments: [fresh],
      retiredAssessments: retired ? [{ id: assessmentId, into: fresh.id }] : [],
    };
    engine.applyBrightspaceSync(next);
    expect(engine.getSemester().assessments[0]).toMatchObject({
      due,
      categoryId,
      categoryWeight: 20,
    });
    engine.applyBrightspaceSync({
      ...next,
      courses: [{ ...courses[0]!, grading: { categories: [] } }],
    });
    expect(engine.getSemester().assessments[0]?.categoryId).toBeUndefined();
    expect(engine.getSemester().assessments[0]?.categoryWeight).toBeUndefined();
  } finally {
    engine.close();
  }
});

const sis = {
  universityId: synthetic.universityId,
  meetings: [],
  exams: [],
  holds: [],
  sources: [],
  transcript: [],
  syncedAt: timestamp,
};

it("merges partial profile pages and clears explicitly empty windows", () => {
  const engine = new SqliteEngine(makeTempDir());
  try {
    const registrationWindows = [{ from: "2026-03-01", beginTime: "10:00" }];
    engine.applySisSync({ ...sis, profile: { major: "Computing", registrationWindows } });
    engine.applySisSync({ ...sis, profile: { level: "Undergraduate" } });
    expect(engine.getSemester().profile).toMatchObject({
      major: "Computing",
      level: "Undergraduate",
      registrationWindows,
    });
    engine.applySisSync({ ...sis, profile: { registrationWindows: [] } });
    expect(engine.getSemester().profile).toMatchObject({
      major: "Computing",
      registrationWindows: [],
    });
  } finally {
    engine.close();
  }
});

it("keeps an instructor already set on the course", () => {
  const engine = new SqliteEngine(makeTempDir());
  try {
    const data = feed("Fall 2026");
    engine.applyBrightspaceSync({
      ...data,
      courses: [{ ...data.courses[0]!, instructor: "Manual instructor" }],
    });
    engine.applySisSync({
      ...sis,
      meetings: [{ ...synthetic.meetings[0]!, courseId: id, instructor: "Schedule instructor" }],
    });
    expect(engine.getSemester().courses[0]?.instructor).toBe("Manual instructor");
  } finally {
    engine.close();
  }
});

it.each([true, false])(
  "moves notes and cards with a material (replace pages %s)",
  (replacePages) => {
    const dir = makeTempDir();
    const engine = new SqliteEngine(dir);
    try {
      engine.applyBrightspaceSync(feed("Fall 2026"));
      const pages = [{ pageNumber: 1, textContent: "Practice" }];
      engine.upsertMaterial(notebook, pages);
      engine.upsertAnnotation({ materialId, pageNumber: 1, kind: "highlight", quote: "Practice" });
      engine.createFlashcards([{ materialId, courseId: id, front: "Review", back: "Answer" }]);
      const { courseId: _old, ...unfiled } = notebook;
      for (const courseId of ["course_bs_synth" as CourseId, undefined]) {
        engine.upsertMaterial(
          { ...unfiled, ...(courseId ? { courseId } : {}) },
          replacePages ? pages : undefined,
        );
        const db = new DatabaseSync(join(dir, "hayzen.db"), { readOnly: true });
        try {
          for (const table of ["annotations", "flashcards"]) {
            const row = db
              .prepare(`SELECT course_id,json FROM ${table} WHERE material_id=?`)
              .get(materialId)!;
            expect(row.course_id).toBe(courseId ?? null);
            expect(JSON.parse(String(row.json)).courseId).toBe(courseId);
          }
        } finally {
          db.close();
        }
      }
      engine.applyBrightspaceSync(feed("Winter 2027"));
      expect(engine.listFlashcards()).toHaveLength(1);
      expect(engine.listAnnotations({ materialId })).toHaveLength(1);
    } finally {
      engine.close();
    }
  },
);

it("commits only the owning season and archives Fall on January 1", () => {
  const engine = new SqliteEngine(makeTempDir());
  try {
    const shells = ["Fall 2026", "Winter 2027", "2026-2027"].map((term, i) => ({
      orgId: String(i),
      term,
      name: term,
      code: "BIO " + (1000 + i),
      canAccess: true,
    }));
    for (const day of [
      "2026-12-15",
      "2026-12-22",
      "2026-12-31",
      "2027-01-01",
      "2027-01-05",
      "2027-01-19",
    ]) {
      const now = new Date(day + "T12:00Z");
      const selected = selectCurrentTermCourses(shells, { now });
      const input = feed(selected[0]!.term);
      const courses = selected.map((s) => ({
        ...input.courses[0]!,
        id: ("course_bs_" + s.orgId) as CourseId,
        code: s.code,
        term: s.term,
      }));
      engine.applyBrightspaceSync({
        ...input,
        courses,
        assessments: [],
        syncedAt: now.toISOString(),
      });
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(
        day.startsWith("2027") ? ["Fall 2026"] : [],
      );
      expect(
        engine
          .getSemester()
          .courses.map((c) => c.term)
          .sort(),
      ).toEqual(["2026-2027", day.startsWith("2027") ? "Winter 2027" : "Fall 2026"]);
    }
  } finally {
    engine.close();
  }
});

describe("Canvas semesters", () => {
  const FALL = "2026 - Fall";
  const SPRING = "2027 - Spring";
  const canvas = (...rows: ReadonlyArray<readonly [number: number, term: string]>) => ({
    ...feed(FALL),
    universityId: "uiuc",
    lmsDriver: "canvas_lms" as const,
    courses: rows.map(([n, term]) => ({
      ...synthetic.courses[0]!,
      id: `course_canvas_uiuc_${n}` as CourseId,
      universityId: "uiuc",
      code: `SYN ${n}`,
      name: `Course ${n}`,
      term,
    })),
    assessments: rows.map(([n]) => ({
      id: `asmt_canvas_uiuc_${n}_1` as AssessmentId,
      courseId: `course_canvas_uiuc_${n}` as CourseId,
      title: `Homework ${n}`,
      kind: "Assignment" as const,
      weight: null,
      score: null,
      state: "upcoming" as const,
      submissionTracked: false,
      due: { date: "2027-01-04", tz: "UTC", dateOnly: true },
      sourceIds: [],
    })),
  });
  const codes = (list: ReadonlyArray<{ code: string }>) => list.map((c) => c.code).sort();

  it("archives a finished semester once Canvas lists only the next, without touching the new courses", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(canvas([101, FALL], [102, FALL]));
      engine.updateAssessment({ id: "asmt_canvas_uiuc_101_1" as AssessmentId, notes: "fall note" });
      engine.createTask({
        title: "Fall task",
        assessmentId: "asmt_canvas_uiuc_101_1" as AssessmentId,
      });

      // The semesters overlap: Canvas still lists a fall course, so nothing moves yet.
      engine.applyBrightspaceSync(canvas([101, FALL], [102, FALL], [201, SPRING]));
      engine.applyBrightspaceSync(canvas([102, FALL], [201, SPRING]));
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 101", "SYN 102", "SYN 201"]);

      // The student already uses the spring course.
      const springWork = "asmt_canvas_uiuc_201_1" as AssessmentId;
      engine.updateCourse({ id: "course_canvas_uiuc_201" as CourseId, name: "My spring course" });
      engine.updateAssessment({ id: springWork, notes: "spring note", state: "submitted" });
      engine.createTask({ title: "Spring task", assessmentId: springWork });
      engine.createTask({ title: "Personal reminder" });

      engine.applyBrightspaceSync(canvas([201, SPRING]));
      const terms = engine.listArchivedTerms();
      expect(terms).toMatchObject([{ label: "Fall 2026", universityId: "uiuc" }]);
      const archive = engine.getArchivedSemester(terms[0]!.id);
      expect(codes(archive.courses)).toEqual(["SYN 101", "SYN 102"]);
      expect(archive.assessments).toHaveLength(2);
      expect(archive.assessments.find((a) => a.title === "Homework 101")?.notes).toBe("fall note");
      expect(archive.tasks.map((t) => t.title)).toEqual(["Fall task"]);

      const live = engine.getSemester();
      expect(live.termLabel).toBe("Spring 2027");
      expect(live.courses).toMatchObject([{ code: "SYN 201", name: "My spring course" }]);
      expect(live.assessments).toMatchObject([
        { id: springWork, notes: "spring note", state: "submitted" },
      ]);
      expect(live.tasks.map((t) => t.title).sort()).toEqual(["Personal reminder", "Spring task"]);

      engine.applyBrightspaceSync(canvas([201, SPRING]));
      expect(engine.listArchivedTerms()).toHaveLength(1);
    } finally {
      engine.close();
    }
  });

  it("moves the finished semester's resolved Inbox history too, so nothing can reopen a course that left", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const fallWork = "asmt_canvas_uiuc_101_1" as AssessmentId;
      const springWork = "asmt_canvas_uiuc_201_1" as AssessmentId;
      engine.applyBrightspaceSync(canvas([101, FALL], [201, SPRING]));
      const propose = (entityId: AssessmentId, newValue: string) =>
        engine.proposeChange({
          entityType: "assessment",
          entityId,
          entityTitle: "Homework",
          field: "notes",
          oldValue: null,
          newValue,
          oldDisplay: "",
          newDisplay: newValue,
          reason: "test",
          proposedBy: "ai_assistant",
          sourceIds: [],
        }).change.id;
      engine.approveChange(propose(fallWork, "approved fall note"));
      engine.dismissChange(propose(fallWork, "dismissed fall note"));
      const kept = propose(springWork, "approved spring note");
      engine.approveChange(kept);

      engine.applyBrightspaceSync(canvas([201, SPRING]));
      expect(engine.getSemester().changes.map((c) => c.id)).toEqual([kept]);
      const [term] = engine.listArchivedTerms();
      expect(
        engine
          .getArchivedSemester(term!.id)
          .changes.map((c) => c.status)
          .sort(),
      ).toEqual(["approved", "dismissed"]);
      engine.undoChange(kept);
      expect(engine.getSemester().assessments[0]?.notes).toBeUndefined();
    } finally {
      engine.close();
    }
  });

  it("leaves courses alone when Canvas gives no clear sign that a semester ended", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      // Another LMS's course and a year-round site are not part of the finished semester.
      engine.applyBrightspaceSync(feed("Winter 2026", "Other LMS"));
      engine.applyBrightspaceSync(canvas([101, FALL], [900, "Ongoing"]));
      const before = codes(engine.getSemester().courses);
      engine.applyBrightspaceSync(canvas()); // between semesters
      engine.applyBrightspaceSync(canvas([900, "Ongoing"]));
      engine.applyBrightspaceSync(canvas([50, "2026 - Summer"])); // an older one reopened
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 50", ...before].sort());

      engine.applyBrightspaceSync(canvas([201, SPRING], [900, "Ongoing"]));
      expect(
        engine
          .listArchivedTerms()
          .map((t) => t.label)
          .sort(),
      ).toEqual(["Fall 2026", "Summer 2026"]);
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 201", "SYN 900", "TEST 1000"]);
    } finally {
      engine.close();
    }
  });

  it("archives a full-year course only once its whole year is over", () => {
    const engine = new SqliteEngine(makeTempDir());
    const YEAR = "2026 Fall-Winter";
    try {
      engine.applyBrightspaceSync(canvas([101, "2026 Fall"], [110, YEAR]));
      engine.updateAssessment({ id: "asmt_canvas_uiuc_110_1" as AssessmentId, notes: "year note" });

      // Winter and a US-style spring still fall inside the year, even if Canvas hides the course for a while.
      engine.applyBrightspaceSync(canvas([201, "2027 Winter"]));
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Fall 2026"]);
      engine.applyBrightspaceSync(canvas([202, SPRING]));
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 110", "SYN 202"]);

      engine.applyBrightspaceSync(canvas([301, "2027 Summer"]));
      const year = engine.listArchivedTerms().find((t) => t.label === "2026-2027");
      const archive = engine.getArchivedSemester(year!.id);
      expect(codes(archive.courses)).toEqual(["SYN 110"]);
      expect(archive.assessments[0]?.notes).toBe("year note");
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 301"]);
    } finally {
      engine.close();
    }
  });

  it("names and rolls over a workspace with only full-year courses", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(
        canvas([90, "2026 Summer"], [101, "2026 Fall"], [110, "2026 Fall-Winter"]),
      );
      engine.applyBrightspaceSync(canvas([110, "2026 Fall-Winter"], [900, "Ongoing"]));
      expect(engine.getSemester().termLabel).toBe("2026-2027");
      expect(engine.listArchivedTerms().map((t) => t.label)).toEqual(["Summer 2026"]);

      engine.applyBrightspaceSync(canvas([210, "2027 Fall-Winter"]));
      expect(engine.getSemester().termLabel).toBe("2027-2028");
      expect(
        engine
          .listArchivedTerms()
          .map((t) => t.label)
          .sort(),
      ).toEqual(["2026-2027", "Fall 2026", "Summer 2026"]);
      expect(codes(engine.getSemester().courses)).toEqual(["SYN 210", "SYN 900"]);
    } finally {
      engine.close();
    }
  });
});

describe("Moodle semesters", () => {
  const moodle = (
    universityId: "concordia" | "yorku",
    ...rows: ReadonlyArray<readonly [number: number, term: string]>
  ) => ({
    ...feed("Fall 2026"),
    universityId,
    lmsDriver: "moodle_lms" as const,
    courses: rows.map(([n, term]) => ({
      ...synthetic.courses[0]!,
      id: `course_moodle_${universityId}_${n}` as CourseId,
      universityId,
      code: `COMP ${n}`,
      name: `Course ${n}`,
      term,
    })),
    assessments: rows.map(([n]) => ({
      id: `asmt_moodle_${universityId}_${n}` as AssessmentId,
      courseId: `course_moodle_${universityId}_${n}` as CourseId,
      title: `Assignment ${n}`,
      kind: "Assignment" as const,
      weight: null,
      score: null,
      state: "upcoming" as const,
      due: { date: "2027-01-04", tz: "UTC", dateOnly: true },
      sourceIds: [],
    })),
  });

  it("archives finished Moodle courses on rollover and keeps Concordia SIS rollover consistent", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(moodle("concordia", [101, "Fall 2026"], [102, "Fall 2026"]));
      engine.updateAssessment({
        id: "asmt_moodle_concordia_101" as AssessmentId,
        notes: "fall moodle note",
      });
      engine.createTask({
        title: "Fall moodle task",
        assessmentId: "asmt_moodle_concordia_101" as AssessmentId,
      });

      // Overlap: Moodle lists both Fall and Winter, so nothing archives yet.
      engine.applyBrightspaceSync(moodle("concordia", [102, "Fall 2026"], [201, "Winter 2027"]));
      expect(engine.listArchivedTerms()).toEqual([]);

      // Rollover: Moodle lists only Winter 2027, followed by Concordia SIS sync for Winter 2027.
      engine.applyBrightspaceSync(moodle("concordia", [201, "Winter 2027"]));
      engine.applySisSync({
        universityId: "concordia",
        meetings: [
          {
            ...synthetic.meetings[0]!,
            courseId: "course_moodle_concordia_201" as CourseId,
            startDate: "2027-01-11",
          },
        ],
        exams: [],
        transcript: [],
        holds: [],
        sources: [],
        termLabel: "Winter 2027",
        syncedAt: "2027-01-05T10:00:00.000Z",
      });

      const terms = engine.listArchivedTerms();
      expect(terms).toMatchObject([{ label: "Fall 2026", universityId: "concordia" }]);
      const archive = engine.getArchivedSemester(terms[0]!.id);
      expect(archive.courses.map((c) => c.code).sort()).toEqual(["COMP 101", "COMP 102"]);
      expect(archive.assessments.find((a) => a.title === "Assignment 101")?.notes).toBe(
        "fall moodle note",
      );
      expect(archive.tasks.map((t) => t.title)).toEqual(["Fall moodle task"]);

      const live = engine.getSemester();
      expect(live.termLabel).toBe("Winter 2027");
      expect(live.courses.map((c) => c.code)).toEqual(["COMP 201"]);
      expect(live.assessments.map((a) => a.title)).toEqual(["Assignment 201"]);
    } finally {
      engine.close();
    }
  });

  it("leaves undated Moodle feeds untouched", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      engine.applyBrightspaceSync(moodle("yorku", [101, "Current Semester"]));
      engine.applyBrightspaceSync(moodle("yorku", [201, "Current Semester"]));
      expect(engine.listArchivedTerms()).toEqual([]);
      expect(
        engine
          .getSemester()
          .courses.map((c) => c.code)
          .sort(),
      ).toEqual(["COMP 101", "COMP 201"]);
    } finally {
      engine.close();
    }
  });
});

it("keeps UCalgary's Spring exams while Summer is held", () => {
  const held = {
    label: "Summer 2027",
    firstClassDate: "2027-07-05",
    switchDate: "2027-06-28",
  };
  const code = (term: string) => parsePeopleSoftTerm(term, true)!.code;
  expect(isExamBeforeTerm({ termCode: code("Spring 2027"), date: "2027-06-22" }, held)).toBe(true);
  expect(isExamBeforeTerm({ termCode: code("Summer 2027"), date: "2027-08-20" }, held)).toBe(false);
});
