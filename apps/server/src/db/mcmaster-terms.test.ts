import { afterEach, describe, expect, it } from "vitest";
import type { Assessment, AssessmentId, CourseId } from "@hayzen/contracts";
import {
  dateMcMasterCoursesFromActivity,
  mcmasterTermFromAccess,
  mcmasterTermFromActivity,
  parsePeopleSoftClassSchedule,
} from "@hayzen/core";
import {
  enrollmentToCourse,
  parseBrightspaceEnrollments,
  selectCurrentTermEnrollments,
} from "../brightspace/parser.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { SqliteEngine } from "./sqlite-engine.js";

afterEach(cleanupTempDirs);
const syncedAt = "2026-12-29T22:00:00.000Z";

// Entirely synthetic enrollment and timetable data.
function enrollment(
  id = 101,
  name = "COMPSCI 2XX3:Example Course",
  access: { StartDate?: string | null; EndDate?: string | null } = {},
  code: string | null = null,
) {
  return {
    Items: [
      {
        OrgUnit: { Id: id, Name: name, Code: code, Type: { Id: 3 } },
        Access: { CanAccess: true, IsActive: true, ...access },
      },
    ],
    PagingInfo: { HasMoreItems: false },
  };
}
function course(access: { StartDate?: string | null; EndDate?: string | null } = {}) {
  const parsed = parseBrightspaceEnrollments(enrollment(101, undefined, access), "mcmaster");
  const selected = selectCurrentTermEnrollments(parsed.enrollments, { now: new Date(syncedAt) });
  return enrollmentToCourse(selected[0]!, 0, "mcmaster");
}
function assignment(courseId: CourseId, date: string, n = 1): Assessment {
  return {
    id: `asmt_example_${courseId}_${n}` as AssessmentId,
    courseId,
    title: `Example assignment ${n}`,
    kind: "Assignment",
    weight: null,
    score: null,
    state: "upcoming",
    due: { date, tz: "America/Toronto", dateOnly: true },
    sourceIds: [],
  };
}
function timetable(courseId: CourseId, term = "2026 Fall Term", code = "COMPSCI 2XX3") {
  const html = `<span id="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR">${term} | Undergraduate | McMaster University</span>
  <table><tr><td class="PAGROUPDIVIDER">${code} - Example Course</td></tr></table>
  <span id="STATUS$0">Enrolled</span>
  <span id="DERIVED_CLS_DTL_CLASS_NBR$0">1001</span>
  <span id="MTG_SECTION$0">C01</span>
  <span id="MTG_COMP$0">Lecture</span>
  <span id="MTG_SCHED$0">MoWe 10:00AM - 11:20AM</span>
  <span id="MTG_LOC$0">EXM 101</span>
  <span id="MTG_DATES$0">${term.includes("Winter") ? "01/04/2027 - 04/09/2027" : "09/08/2026 - 12/10/2026"}</span>`;
  const parsed = parsePeopleSoftClassSchedule(html, () => courseId);
  expect(parsed.term).not.toBeNull();
  return {
    universityId: "mcmaster" as const,
    meetings: parsed.courses.flatMap((c) => c.meetings),
    exams: [],
    transcript: [],
    holds: [],
    sources: [],
    termLabel: parsed.term!.label,
    syncedAt,
  };
}
function save(
  engine: SqliteEngine,
  courses: ReturnType<typeof course>[],
  assessments: Assessment[] = [],
  universityId: "mcmaster" | "uottawa" = "mcmaster",
) {
  engine.applyBrightspaceSync({
    universityId,
    courses: courses.map((c) => ({ ...c, universityId })),
    assessments,
    announcements: [],
    sources: [],
    proposedChanges: [],
    syncedAt,
  });
}

describe("McMaster terms", () => {
  it("dates unlabeled Avenue courses from access dates in Toronto", () => {
    expect(
      course({
        StartDate: "2026-08-28T04:00:00Z",
        EndDate: "2027-01-10T04:59:00Z",
      }).term,
    ).toBe("Fall 2026");
    expect(mcmasterTermFromAccess("2026-12-28T05:00:00Z", undefined)).toBe("Winter 2027");
    expect(mcmasterTermFromAccess("2027-01-01T02:00:00Z", undefined)).toBe("Winter 2027");
    expect(mcmasterTermFromAccess("2027-04-28", "2027-06-18")).toBe("Summer 2027");
    expect(mcmasterTermFromAccess("2027-07-02", undefined)).toBe("Summer 2027");
    expect(mcmasterTermFromAccess(undefined, "2027-01-08")).toBe("Fall 2026");
    expect(mcmasterTermFromAccess("2026-12-10", "2026-09-01")).toBeNull();
    expect(mcmasterTermFromAccess("invalid", undefined)).toBeNull();
    expect(mcmasterTermFromAccess("2026-09-01", "2027-04-20")).toBeNull();
    expect(mcmasterTermFromAccess(undefined, undefined)).toBeNull();
  });

  it("keeps explicit terms first and leaves other universities unchanged", () => {
    const read = (name: string, code: string | null = null) =>
      parseBrightspaceEnrollments(
        enrollment(101, name, { StartDate: "2026-09-01" }, code),
        "mcmaster",
      ).enrollments[0]!.term;
    expect(read("COMPSCI 2XX3:Example - Winter 2027")).toBe("Winter 2027");
    expect(read("COMPSCI 2XX3:Example", "COMPSCI2XX3_Winter2027")).toBe("Winter 2027");
    expect(read("COMPSCI 2XX3:Example", "COMPSCI2XX3_2027_Winter")).toBe("Winter 2027");
    expect(read("COMPSCI 2XX3:Example", "COMPSCI2XX3_Spring2027")).toBe("Summer 2027");
    expect(
      parseBrightspaceEnrollments(
        enrollment(101, undefined, { StartDate: "2026-09-01" }),
        "uottawa",
      ).enrollments[0]!.term,
    ).toBe("Current Semester");
  });

  it("uses deadlines and announcements only when they identify one term", () => {
    const c = course();
    expect(c.term).toBe("Current Semester");
    const work = [assignment(c.id, "2026-10-04"), assignment(c.id, "2026-12-02", 2)];
    expect(mcmasterTermFromActivity(c.id, work, [])).toBe("Fall 2026");
    expect(
      mcmasterTermFromActivity(
        c.id,
        [...work, assignment(c.id, "2027-02-02", 3), assignment(c.id, "2027-02-03", 4)],
        [],
      ),
    ).toBeNull();
    const ann = (postedAt: string, n: number) => ({
      id: `ann_example_${n}`,
      courseId: c.id,
      title: "Example",
      body: "Example",
      postedAt,
      externalId: `example_${n}`,
    });
    const announcements = [
      ann("2026-09-08T16:00:00Z", 1),
      ann("2026-10-01T16:00:00Z", 2),
    ] as unknown as Parameters<typeof mcmasterTermFromActivity>[2];
    expect(mcmasterTermFromActivity(c.id, [], announcements)).toBe("Fall 2026");

    const other = enrollmentToCourse(
      parseBrightspaceEnrollments(enrollment(102, "MATH 1XX3:Other Example"), "mcmaster")
        .enrollments[0]!,
      1,
      "mcmaster",
    );
    const result = dateMcMasterCoursesFromActivity(
      [
        { course: c, canInfer: true },
        { course: other, canInfer: true },
      ],
      [...work, assignment(other.id, "2027-01-20")],
      [],
      new Date(syncedAt),
    );
    expect(result.courses.map((x) => x.term)).toEqual(["Fall 2026", "Current Semester"]);
    expect([...result.excluded]).toEqual([other.id]);
  });

  it("stores the Mosaic timetable for a dated Avenue course", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const c = course({ StartDate: "2026-09-01T04:00:00Z", EndDate: "2026-12-31T04:59:00Z" });
      save(engine, [c]);
      engine.applySisSync(timetable(c.id));
      const sem = engine.getSemester();
      expect(sem.termLabel).toBe("Fall 2026");
      expect(sem.meetings).toHaveLength(2);
      expect(sem.meetings.every((m) => m.courseId === c.id)).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("matches Avenue spring labels to Mosaic without archiving the same term", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      for (const label of ["Spring 2027", "2027 Spring/Summer", "Spring2027"]) {
        const parsed = parseBrightspaceEnrollments(
          enrollment(101, "COMPSCI 2XX3:Example - " + label),
          "mcmaster",
        );
        const select = (date: string) =>
          selectCurrentTermEnrollments(parsed.enrollments, { now: new Date(date) });
        expect(select("2027-02-20")).toEqual([]);
        const selected = select("2027-07-10");
        expect(selected).toHaveLength(1);
        const c = enrollmentToCourse(selected[0]!, 0, "mcmaster");
        save(engine, [c]);
        engine.applySisSync(timetable(c.id, "2027 Spring/Summer Term"));
        expect(engine.getSemester().courses).toMatchObject([{ id: c.id, term: "Summer 2027" }]);
        expect(engine.listArchivedTerms()).toEqual([]);
      }
    } finally {
      engine.close();
    }
  });

  it("accepts new Avenue dates only when they cover all previously undated shells", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const c = course();
      save(engine, [c]);
      const dated = { ...c, term: "Fall 2026" };
      expect(() => save(engine, [{ ...dated, id: "course_bs_999" as CourseId }])).toThrow(
        /No courses were replaced/,
      );
      save(engine, [dated]);
      expect(engine.getSemester().courses).toMatchObject([{ id: c.id, term: "Fall 2026" }]);
      expect(engine.listArchivedTerms()).toEqual([]);
    } finally {
      engine.close();
    }
  });

  it("repairs an existing undated workspace from saved coursework or matching Mosaic courses", () => {
    for (const withWork of [true, false]) {
      const engine = new SqliteEngine(makeTempDir());
      try {
        const c = course();
        save(engine, [c], withWork ? [assignment(c.id, "2026-10-04")] : []);
        engine.applySisSync(timetable(c.id));
        expect(engine.getSemester().courses[0]).toMatchObject({ id: c.id, term: "Fall 2026" });
        expect(engine.getSemester().meetings).toHaveLength(2);
        save(engine, [c]);
        expect(engine.getSemester().courses[0]!.term).toBe("Fall 2026");
        expect(engine.listArchivedTerms()).toEqual([]);
      } finally {
        engine.close();
      }
    }
  });

  it("holds an upcoming term without relabeling the previous course, and rejects unmatched data", () => {
    const engine = new SqliteEngine(makeTempDir());
    try {
      const c = course();
      save(engine, [c], [assignment(c.id, "2026-10-04")]);
      const winter = timetable(
        "course_banner_math1xx3" as CourseId,
        "2027 Winter Term",
        "MATH 1XX3",
      );
      const result = engine.applySisSync({ ...winter, syncedAt: "2026-12-20T22:00:00.000Z" });
      expect(result.heldTerm?.label).toBe("Winter 2027");
      expect(engine.getSemester().courses[0]!.term).toBe("Fall 2026");
      expect(engine.getSemester().meetings).toEqual([]);
    } finally {
      engine.close();
    }

    for (const uni of ["mcmaster", "uottawa"] as const) {
      const e = new SqliteEngine(makeTempDir());
      try {
        const c = course();
        save(e, [c], [], uni);
        const incoming = timetable(
          c.id,
          "2026 Fall Term",
          uni === "mcmaster" ? "MATH 1XX3" : "COMPSCI 2XX3",
        );
        expect(() => e.applySisSync({ ...incoming, universityId: uni })).toThrow(
          /No timetable was replaced/,
        );
        expect(e.getSemester().courses[0]!.term).toBe("Current Semester");
        expect(e.getSemester().meetings).toEqual([]);
      } finally {
        e.close();
      }
    }
  });

  it("reads McMaster codes in a Fluid class schedule", () => {
    const html = `<div id="win0divSSR_SBJCT_LVL1_row$0">
      <h2><a id="DERIVED_SSR_FL_SSR_SCRTAB_DTLS$0">COMPSCI 2XX3 - Example Course</a></h2>
      <span id="DERIVED_SSR_FL_SSR_DRV_STAT$392$$0">Enrolled</span>
      <span id="DERIVED_SSR_FL_SSR_SBJ_CAT_NBR$355$$0">Section C01 LEC 1001</span>
      <span id="DERIVED_SSR_FL_SSR_ST_END_DT1$0">2026/09/08 - 2026/12/10</span>
      <span id="DERIVED_SSR_FL_SSR_DAYS1$0">MoWe</span>
      <span id="DERIVED_SSR_FL_SSR_DAYSTIMES1$0">10:00AM - 11:20AM</span>
    </div>`;
    const parsed = parsePeopleSoftClassSchedule(html, (c) => c as CourseId);
    expect(parsed.courses[0]).toMatchObject({
      courseCode: "COMPSCI 2XX3",
      title: "Example Course",
    });
    expect(parsed.courses[0]!.meetings).toHaveLength(2);
  });
});
