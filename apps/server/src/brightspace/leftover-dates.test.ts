import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Assessment, DueAt } from "@hayzen/contracts";
import { evaluateCourseGrades } from "@hayzen/core";
import type { BrightspaceBridge, ProposeChangeInput, SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import {
  enrollmentToCourse,
  parseBrightspaceGradebook,
  parseCourseBrightspacePayload,
} from "./parser.js";
import { createBrightspaceService } from "./sync.js";

const observedAt = "2027-01-01T18:00:00.000Z";
const course = enrollmentToCourse(
  { orgId: "900", code: "SYNT 1001", name: "Synthetic", term: "Winter 2027", canAccess: true },
  0,
  "tmu",
);
const exercise = (due: string, end: string) => ({
  Id: 1,
  Name: "Exercise 1",
  GradeItemId: 11,
  DueDate: due,
  Availability: { StartDate: null, EndDate: end },
});
const lastWinter = exercise("2026-02-12T03:30:00.000Z", "2026-02-13T03:30:00.000Z");
const parse = (assignment: unknown, c = course, quizzesRaw: unknown[] = []) =>
  parseCourseBrightspacePayload({
    course: c,
    universityId: "tmu",
    timezone: "America/Toronto",
    observedAt,
    assignmentsRaw: [assignment],
    quizzesRaw,
    gradebook: parseBrightspaceGradebook({ GradingSystem: "Weighted" }, [
      { Id: 101, Name: "Exercises", Weight: 7, Grades: [{ Id: 11, Name: "Exercise 1" }] },
    ]),
  });

describe("dates left over from an earlier offering of the course", () => {
  it("lists the work as upcoming with no date, and counts no zero for it", () => {
    const { assessments, sources } = parse(lastWinter);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({ title: "Exercise 1", state: "upcoming" });
    expect(assessments[0]!.due).toBeUndefined();
    expect(assessments[0]!.closesAt).toBeUndefined();
    expect(sources.some((s) => s.fullText?.includes("2026"))).toBe(false);
    expect(evaluateCourseGrades(course, assessments).summary.currentPercent).toBeNull();
  });

  it("does the same for quizzes", () => {
    const { assessments } = parse(lastWinter, course, [
      { QuizId: 5, Name: "Quiz 1", IsActive: true, EndDate: "2026-02-10T04:59:00.000Z" },
    ]);
    const quiz = assessments.find((a) => a.title === "Quiz 1")!;
    expect(quiz.state).toBe("upcoming");
    expect(quiz.due).toBeUndefined();
  });

  it("keeps this term's dates, work reopened for this term, and a full-year course's fall work", () => {
    const due = (...args: Parameters<typeof parse>) => parse(...args).assessments[0]!.due?.date;
    expect(due(exercise("2027-02-12T03:30:00.000Z", "2027-02-13T03:30:00.000Z"))).toBe(
      "2027-02-11",
    );
    expect(due(exercise("2026-02-12T03:30:00.000Z", "2027-02-13T03:30:00.000Z"))).toBe(
      "2026-02-11",
    );
    const fall = exercise("2026-09-20T03:59:00.000Z", "2026-09-20T03:59:00.000Z");
    expect(due(fall)).toBe("2026-09-19");
    expect(due(lastWinter, { ...course, term: "Fall 2027" })).toBeUndefined();
    const nextWeek = exercise("2027-01-08T18:00:00.000Z", "2027-01-08T18:00:00.000Z");
    expect(due(nextWeek, { ...course, term: "Fall 2027" })).toBe("2027-01-08");
    expect(due(lastWinter, { ...course, term: "Current Semester" })).toBe("2026-02-11");
  });

  describe("already saved by an earlier sync", () => {
    let dir: string;
    let store: SemesterStore;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "hayzen-test-"));
      store = createSqliteSemesterStore({ dataDir: dir });
    });
    afterEach(async () => {
      await store.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const save = (assessments: Assessment[], proposedChanges: ProposeChangeInput[] = []) =>
      store.applyBrightspaceSync({
        universityId: "tmu",
        courses: [course],
        assessments,
        announcements: [],
        sources: [],
        proposedChanges,
        syncedAt: observedAt,
      });

    it("are cleared by the next sync", async () => {
      const [fresh] = parse(lastWinter).assessments;
      const date = { date: "2026-02-11", tz: "America/Toronto", dateOnly: true } as const;
      await save([{ ...fresh!, due: date, closesAt: date, submittable: false, state: "missed" }]);
      await save([fresh!]);
      const [saved] = (await store.getSemester()).assessments;
      expect(saved).toMatchObject({ title: "Exercise 1", state: "upcoming" });
      expect(saved!.due).toBeUndefined();
    });

    it("are no longer proposed in the Inbox over a date the student has", async () => {
      const [fresh] = parse(lastWinter).assessments;
      const dateOnly = (date: string): DueAt => ({ date, tz: "America/Toronto", dateOnly: true });
      const kept = { ...fresh!, due: dateOnly("2027-02-11") };
      await save(
        [kept],
        [
          {
            courseId: course.id,
            entityType: "assessment",
            entityId: kept.id,
            entityTitle: kept.title,
            field: "due",
            oldValue: kept.due,
            newValue: dateOnly("2026-02-11"),
            oldDisplay: "2027-02-11",
            newDisplay: "2026-02-11",
            reason: "Synthetic",
            proposedBy: "brightspace_sync",
            sourceIds: kept.sourceIds,
          },
        ],
      );
      expect((await store.getSemester()).changes).toHaveLength(1);
      await save([fresh!]);
      const semester = await store.getSemester();
      expect(semester.changes).toHaveLength(0);
      expect(semester.assessments[0]!.due?.date).toBe("2027-02-11");
    });

    it("give way to the instructor's new date without asking the student", async () => {
      const day = 86_400_000;
      const iso = (days: number) => new Date(Date.now() + days * day).toISOString();
      const year = new Date().getFullYear();
      const newDue = iso(5);
      const ok = (data: unknown) => ({ status: 200, isJson: true, redirectedToSso: false, data });
      const bridge: BrightspaceBridge = {
        openSignInWindow: async () => undefined,
        checkSession: async () => true,
        beginSync: async () => undefined,
        endSync: async () => undefined,
        clearSession: async () => undefined,
        fetchJson: async (_uni, path) => {
          if (path === "/d2l/api/versions/")
            return ok([
              { ProductCode: "lp", LatestVersion: "1.64" },
              { ProductCode: "le", LatestVersion: "1.100" },
            ]);
          if (path.includes("/enrollments/myenrollments/"))
            return ok({
              Items: [
                {
                  OrgUnit: {
                    Id: 500,
                    Name: `SYNTH 1001 A Synthetic Course Fall ${year}`,
                    Code: `SYNTH1001A_${year}`,
                    Type: { Id: 3 },
                  },
                  Access: {
                    CanAccess: true,
                    IsActive: true,
                    StartDate: iso(-30),
                    EndDate: iso(30),
                  },
                },
              ],
              PagingInfo: { Bookmark: null, HasMoreItems: false },
            });
          if (path.endsWith("/500/dropbox/folders/"))
            return ok([{ Id: 12, Name: "Essay", DueDate: newDue }]);
          return ok([]);
        },
      };
      const service = createBrightspaceService({ store, bridge });
      await service.syncNow("carleton");
      const before = await store.getSemester();
      const old = { instant: iso(-800), tz: "America/Toronto", dateOnly: false };
      await store.applyBrightspaceSync({
        universityId: "carleton",
        courses: before.courses,
        assessments: before.assessments.map((a) => ({ ...a, due: old })),
        sources: [],
        proposedChanges: [],
        syncedAt: new Date().toISOString(),
      });
      await service.syncNow("carleton");
      const after = await store.getSemester();
      expect(after.changes).toHaveLength(0);
      expect(after.assessments[0]!.due?.instant).toBe(newDue);
    }, 30_000);
  });
});
