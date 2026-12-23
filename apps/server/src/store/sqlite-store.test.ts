import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { AssessmentId, Course, CourseId, MaterialId } from "@hayzen/contracts";
import { SqliteEngine } from "../db/sqlite-engine.js";
import { toStoreError } from "../db/sqlite-errors.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { createSqliteSemesterStore } from "./sqlite-store.js";

afterEach(() => {
  cleanupTempDirs();
});

describe("SQLite worker crash recovery", () => {
  it("respawns the worker thread after an unexpected exit and serves subsequent calls", async () => {
    const dir = makeTempDir();
    const flagPath = join(dir, "crashed-once.flag");
    const workerPath = join(dir, "mock-worker.cjs");
    writeFileSync(
      workerPath,
      `
const { parentPort } = require("node:worker_threads");
const { existsSync, writeFileSync } = require("node:fs");
const flagPath = ${JSON.stringify(flagPath)};
parentPort.on("message", (msg) => {
  if (msg.op === "close") {
    parentPort.postMessage({ id: msg.id, ok: true, result: null });
    parentPort.close();
    return;
  }
  if (msg.op === "getOrigin" && !existsSync(flagPath)) {
    writeFileSync(flagPath, "1");
    process.exit(1);
  }
  parentPort.postMessage({ id: msg.id, ok: true, result: "demo" });
});
`,
    );

    const store = createSqliteSemesterStore({ dataDir: dir, workerScriptPath: workerPath });
    try {
      await expect(store.getOrigin()).rejects.toThrow(/exited unexpectedly/i);
      // Next call should transparently respawn the worker instead of failing permanently.
      await expect(store.getOrigin()).resolves.toBe("demo");
    } finally {
      await store.close();
    }
  });

  it("reports a worker crash as Unavailable, so a companion keeps the stroke it was saving", async () => {
    const dir = makeTempDir();
    const workerPath = join(dir, "crashing-worker.cjs");
    writeFileSync(
      workerPath,
      `
const { parentPort } = require("node:worker_threads");
parentPort.on("message", () => {
  throw new Error("boom");
});
`,
    );
    const store = createSqliteSemesterStore({ dataDir: dir, workerScriptPath: workerPath });
    try {
      await expect(
        store.upsertAnnotation({ materialId: "mat_a" as MaterialId, pageNumber: 1, kind: "ink" }),
      ).rejects.toMatchObject({ code: "Unavailable" });
    } finally {
      await store.close().catch(() => undefined);
    }
  });

  it("reports a locked database as Unavailable, so the write can be retried", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const ink = { materialId: "mat_demo_bplustree" as MaterialId, pageNumber: 1, kind: "ink" };
    const save = () => store.upsertAnnotation(ink as Parameters<typeof store.upsertAnnotation>[0]);
    await save();
    const other = new DatabaseSync(join(dir, "demo.db"));
    try {
      other.exec("BEGIN IMMEDIATE;");
      await expect(save()).rejects.toMatchObject({ code: "Unavailable" });
      other.exec("ROLLBACK;");
      await expect(save()).resolves.toMatchObject({ annotation: { kind: "ink" } });
    } finally {
      other.close();
      await store.close();
    }
  }, 15_000);

  it("names a full disk as the cause and saves again once there is room", () => {
    const engine = new SqliteEngine(makeTempDir());
    engine.getSemester();
    const db = (engine as unknown as { activeDb: DatabaseSync }).activeDb;
    const save = () =>
      engine.upsertAnnotation({
        materialId: "mat_demo_bplustree" as MaterialId,
        pageNumber: 1,
        kind: "note",
        comment: "x".repeat(4000),
      });
    try {
      db.exec("PRAGMA max_page_count = 1;");
      let failure: unknown;
      try {
        for (let i = 0; i < 200; i++) save();
      } catch (err) {
        failure = toStoreError(err);
      }
      expect(failure).toMatchObject({
        code: "Unavailable",
        message: expect.stringContaining("disk is full"),
      });
      db.exec("PRAGMA max_page_count = 100000;");
      expect(save().annotation.kind).toBe("note");
    } finally {
      engine.close();
    }
  });

  it("takes the time zone from the school, unless the update names one", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    try {
      expect((await store.updateSettings({ universityId: "uiuc" })).timezone).toBe(
        "America/Chicago",
      );
      expect((await store.updateSettings({ theme: "light" })).timezone).toBe("America/Chicago");
      expect((await store.updateSettings({ universityId: "carleton" })).timezone).toBe(
        "America/Toronto",
      );
      const named = await store.updateSettings({ universityId: "uiuc", timezone: "Asia/Tokyo" });
      expect(named.timezone).toBe("Asia/Tokyo");
    } finally {
      await store.close();
    }
  });

  it("removes sourceIds added exclusively by an approved change when undone so manual assessments stay deletable", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const sem = await store.getSemester();
      const course = sem.courses[0]!;
      const source = sem.sources[0]!;

      const manual = await store.createAssessment({
        courseId: course.id,
        title: "Self-study bonus problem set",
        kind: "Assignment",
        weight: 5,
      });
      expect(manual.sourceIds).toEqual([]);

      const chg = await store.proposeChange({
        courseId: course.id,
        entityType: "assessment",
        entityId: manual.id,
        entityTitle: manual.title,
        field: "weight",
        oldValue: 5,
        newValue: 10,
        oldDisplay: "5%",
        newDisplay: "10%",
        reason: "Syllabus mention",
        proposedBy: "ai_assistant",
        sourceIds: [source.id],
      });

      await store.approveChange(chg.id);
      const afterApprove = (await store.getSemester()).assessments.find((a) => a.id === manual.id)!;
      expect(afterApprove.sourceIds).toContain(source.id);

      await store.undoChange(chg.id);
      const afterUndo = (await store.getSemester()).assessments.find((a) => a.id === manual.id)!;
      expect(afterUndo.weight).toBe(5);
      expect(afterUndo.sourceIds).toEqual([]);

      // Student must still be able to delete their own manual assessment after undoing an AI proposal.
      await expect(store.deleteAssessment(manual.id)).resolves.toBe(true);
    } finally {
      await store.close();
    }
  });

  it("allows reopening an undone change back to pending and re-approving it without re-proposing on sync", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const sem = await store.getSemester();
      const dueChange = sem.changes.find((c) => c.field === "due")!;
      const beforeAsmt = sem.assessments.find((a) => a.id === dueChange.entityId)!;
      const originalDate = beforeAsmt.due?.date;

      await store.approveChange(dueChange.id);
      const undone = await store.undoChange(dueChange.id);
      expect(undone.change.status).toBe("undone");
      expect(
        (await store.getSemester()).assessments.find((a) => a.id === dueChange.entityId)?.due?.date,
      ).toBe(originalDate);

      // Reopening an undone change puts it back in Needs review so the student can reconsider it.
      const reopened = await store.undoChange(dueChange.id);
      expect(reopened.change.status).toBe("pending");
      expect(reopened.change.resolvedAt).toBeUndefined();

      const reapproved = await store.approveChange(dueChange.id);
      expect(reapproved.change.status).toBe("approved");
      expect(
        (await store.getSemester()).assessments.find((a) => a.id === dueChange.entityId)?.due?.date,
      ).not.toBe(originalDate);
    } finally {
      await store.close();
    }
  });
});

describe("Assessment change conflicts", () => {
  it("refuses to approve a change whose old value is stale and to undo one that a newer edit superseded", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const course = (await store.getSemester()).courses[0]!;
      const asmt = await store.createAssessment({
        courseId: course.id,
        title: "Lab report",
        kind: "Assignment",
        weight: 5,
      });
      const propose = (oldValue: number, newValue: number) =>
        store.proposeChange({
          courseId: course.id,
          entityType: "assessment",
          entityId: asmt.id,
          entityTitle: asmt.title,
          field: "weight",
          oldValue,
          newValue,
          oldDisplay: `${oldValue}%`,
          newDisplay: `${newValue}%`,
          reason: "Outline",
          proposedBy: "ai_assistant",
          sourceIds: [],
        });
      const weightNow = async () =>
        (await store.getSemester()).assessments.find((a) => a.id === asmt.id)!.weight;

      const stale = await propose(5, 10);
      await store.updateAssessment({ id: asmt.id, weight: 7 });
      await expect(store.approveChange(stale.id)).rejects.toThrow(/changed since/);
      expect(await weightNow()).toBe(7);

      const first = await propose(7, 12);
      await store.approveChange(first.id);
      const second = await propose(12, 15);
      await store.approveChange(second.id);
      await expect(store.undoChange(first.id)).rejects.toThrow(/changed after/);
      expect(await weightNow()).toBe(15);

      await store.undoChange(second.id);
      await store.undoChange(first.id);
      expect(await weightNow()).toBe(7);
    } finally {
      await store.close();
    }
  });
});

describe("Undoing an approved score", () => {
  it("keeps an excusal the student made after approving it", async () => {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    try {
      const course = (await store.getSemester()).courses[0]!;
      const { id, title } = await store.createAssessment({
        courseId: course.id,
        title: "Lab report",
        kind: "Assignment",
        weight: 5,
      });
      const now = async () => (await store.getSemester()).assessments.find((a) => a.id === id);
      const change = await store.proposeChange({
        entityType: "assessment",
        entityId: id,
        entityTitle: title,
        field: "score",
        oldValue: null,
        newValue: 80,
        oldDisplay: "Not set",
        newDisplay: "80%",
        reason: "Student said so",
        proposedBy: "ai_assistant",
        sourceIds: [],
      });
      await store.approveChange(change.id);
      expect(await now()).toMatchObject({ score: 80, state: "graded" });
      await store.updateAssessment({ id, state: "excused" });
      await store.undoChange(change.id);
      expect(await now()).toMatchObject({ score: null, state: "excused" });
    } finally {
      await store.close();
    }
  });
});

describe("LMS due date proposals", () => {
  const due = (date: string) => ({ date, tz: "America/Toronto", dateOnly: true });

  /** Syncs one Canvas item with the given date, proposing a change the way the connectors do. */
  async function lms() {
    const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
    const course: Course = {
      id: "course_canvas_1" as CourseId,
      code: "HIST 1001",
      name: "History",
      color: "moss",
      universityId: "carleton",
      term: "Fall 2026",
    };
    const id = "asmt_canvas_1" as AssessmentId;
    const stored = async () => (await store.getSemester()).assessments.find((a) => a.id === id);
    const sync = async (date: string) => {
      const old = (await stored())?.due;
      const moved = old !== undefined && old.date !== date;
      return store.applyBrightspaceSync({
        universityId: "carleton",
        lmsDriver: "canvas_lms",
        courses: [course],
        assessments: [
          {
            id,
            courseId: course.id,
            title: "Essay",
            kind: "Assignment",
            due: moved ? old : due(date),
            weight: null,
            score: null,
            state: "upcoming",
            sourceIds: [],
          },
        ],
        sources: [],
        proposedChanges: moved
          ? [
              {
                courseId: course.id,
                entityType: "assessment",
                entityId: id,
                entityTitle: "Essay",
                field: "due",
                oldValue: old,
                newValue: due(date),
                oldDisplay: old.date ?? "",
                newDisplay: date,
                reason: "Canvas published a new due date.",
                proposedBy: "canvas_sync",
                sourceIds: [],
              },
            ]
          : [],
        syncedAt: new Date().toISOString(),
      });
    };
    const pending = async () =>
      (await store.getSemester()).changes.filter((c) => c.status === "pending");
    const dates = async () => (await pending()).map((c) => c.newDisplay);
    return { store, id, sync, stored, pending, dates };
  }

  it("proposes a dismissed date again once the school has moved to another date and back", async () => {
    const { store, sync, pending, dates } = await lms();
    try {
      await sync("2026-11-10");
      await sync("2026-11-12");
      await store.dismissChange((await pending())[0]!.id);
      await sync("2026-11-12");
      expect(await dates()).toEqual([]);

      await sync("2026-11-14");
      await store.approveChange((await pending())[0]!.id);
      await sync("2026-11-12");
      expect(await dates()).toEqual(["2026-11-12"]);
    } finally {
      await store.close();
    }
  });

  it("replaces a pending date when the school moves it again, and withdraws it when it moves back", async () => {
    const { store, sync, dates } = await lms();
    try {
      await sync("2026-11-10");
      await sync("2026-11-12");
      await sync("2026-11-14");
      expect(await dates()).toEqual(["2026-11-14"]);
      await sync("2026-11-10");
      expect(await dates()).toEqual([]);
    } finally {
      await store.close();
    }
  });

  it("keeps the school's date approvable after the student edits the date themselves", async () => {
    const { store, id, sync, stored, pending } = await lms();
    try {
      await sync("2026-11-10");
      await sync("2026-11-12");
      await store.updateAssessment({ id, due: due("2026-11-20") });
      await sync("2026-11-12");
      await store.approveChange((await pending())[0]!.id);
      expect((await stored())?.due?.date).toBe("2026-11-12");
    } finally {
      await store.close();
    }
  });

  it("leaves an assistant's pending date alone and doesn't repeat the school's beside it", async () => {
    const { store, id, sync, stored, dates } = await lms();
    try {
      await sync("2026-11-10");
      await sync("2026-11-12");
      await store.proposeChange({
        entityType: "assessment",
        entityId: id,
        entityTitle: "Essay",
        field: "due",
        oldValue: (await stored())!.due,
        newValue: due("2026-11-18"),
        oldDisplay: "2026-11-10",
        newDisplay: "2026-11-18",
        reason: "Extension",
        proposedBy: "ai_assistant",
        sourceIds: [],
      });
      await sync("2026-11-12");
      await sync("2026-11-12");
      expect((await dates()).sort()).toEqual(["2026-11-12", "2026-11-18"]);
    } finally {
      await store.close();
    }
  });
});

describe("Assessment score edits", () => {
  it("returns a graded assessment to upcoming when its score is cleared", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const course = (await store.getSemester()).courses[0]!;
      const asmt = await store.createAssessment({
        courseId: course.id,
        title: "Lab report",
        kind: "Assignment",
        weight: 5,
      });
      expect((await store.updateAssessment({ id: asmt.id, score: 88 })).state).toBe("graded");
      const cleared = await store.updateAssessment({ id: asmt.id, score: null });
      expect(cleared.score).toBeNull();
      expect(cleared.state).toBe("upcoming");
    } finally {
      await store.close();
    }
  });
});

describe("Assessment categories", () => {
  it("files a new assessment under one of its course's grading categories and refuses unknown ones", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const course = (await store.getSemester()).courses.find(
        (c) => (c.grading?.categories?.length ?? 0) > 0,
      )!;
      const category = course.grading!.categories![0]!;
      const asmt = await store.createAssessment({
        courseId: course.id,
        title: "Bonus lab",
        kind: "Lab",
        weight: null,
        categoryId: category.id,
      });
      expect(asmt.categoryId).toBe(category.id);
      await expect(
        store.createAssessment({
          courseId: course.id,
          title: "Stray",
          kind: "Lab",
          weight: null,
          categoryId: "cat_nope" as never,
        }),
      ).rejects.toThrow(/no grading category/);
    } finally {
      await store.close();
    }
  });
});

describe("Brightspace duplicate retirement", () => {
  it("removes a quiz folded into its dropbox and hands its notes, score and tasks to the dropbox", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const semester = await store.getSemester();
      const course = semester.courses[0]!;
      const synced = (id: string, title: string) => ({
        id: id as never,
        courseId: course.id,
        title,
        kind: "Assignment" as const,
        weight: null,
        score: null,
        state: "upcoming" as const,
        sourceIds: [],
        brightspaceKey: id,
      });
      const base = {
        universityId: semester.universityId,
        courses: [course],
        sources: [],
        proposedChanges: [],
      };
      await store.applyBrightspaceSync({
        ...base,
        assessments: [
          synced("asmt_bs_1_drop_11", "Assignment 1"),
          synced("asmt_bs_1_quiz_21", "Assignment 1"),
        ],
        syncedAt: "2026-10-01T12:00:00.000Z",
      });
      await store.updateAssessment({
        id: "asmt_bs_1_quiz_21" as never,
        notes: "Question 4 was tricky",
        score: 80,
      });
      const task = await store.createTask({
        title: "Redo question 4",
        assessmentId: "asmt_bs_1_quiz_21" as never,
      });
      const change = await store.proposeChange({
        courseId: course.id,
        entityType: "assessment",
        entityId: "asmt_bs_1_quiz_21",
        entityTitle: "Assignment 1",
        field: "weight",
        oldValue: null,
        newValue: 5,
        oldDisplay: "Not set",
        newDisplay: "5%",
        reason: "Outline lists Assignment 1 at 5%.",
        proposedBy: "brightspace_sync",
        sourceIds: [],
      });

      await store.applyBrightspaceSync({
        ...base,
        assessments: [synced("asmt_bs_1_drop_11", "Assignment 1")],
        retiredAssessments: [
          { id: "asmt_bs_1_quiz_21" as never, into: "asmt_bs_1_drop_11" as never },
        ],
        syncedAt: "2026-10-02T12:00:00.000Z",
      });

      const after = await store.getSemester();
      const items = after.assessments.filter(
        (a) => a.title === "Assignment 1" && a.courseId === course.id,
      );
      expect(items.map((a) => a.id)).toEqual(["asmt_bs_1_drop_11"]);
      expect(items[0]).toMatchObject({
        notes: "Question 4 was tricky",
        score: 80,
        state: "graded",
      });
      expect(after.tasks.find((t) => t.id === task.id)?.assessmentId).toBe("asmt_bs_1_drop_11");
      expect((await store.approveChange(change.id)).change.status).toBe("approved");
    } finally {
      await store.close();
    }
  });
});

describe("SQLite direct store lifecycle", () => {
  it("opens the database on first use, and a store closed before any use never opens one", async () => {
    const unusedDir = join(makeTempDir(), "unused");
    const unused = createSqliteSemesterStore({ dataDir: unusedDir });
    await unused.close();
    expect(existsSync(join(unusedDir, "config.db"))).toBe(false);
    await expect(unused.getOrigin()).rejects.toThrow(/closed/i);

    const usedDir = join(makeTempDir(), "used");
    const used = createSqliteSemesterStore({ dataDir: usedDir });
    try {
      expect(existsSync(join(usedDir, "config.db"))).toBe(false);
      await expect(used.getOrigin()).resolves.toMatch(/^(real|demo)$/);
      expect(existsSync(join(usedDir, "config.db"))).toBe(true);
    } finally {
      await used.close();
    }
  });
});
