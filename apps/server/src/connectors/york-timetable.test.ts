import { afterEach, expect, it } from "vitest";
import { RPC_METHODS, type CourseId } from "@hayzen/contracts";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";

afterEach(cleanupTempDirs);
it("imports a reviewed York timetable, preserves it on eClass refresh and rejects stale edits", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
  const courseId = "course_moodle_yorku_123" as CourseId;
  const sync = () =>
    store.applyBrightspaceSync({
      universityId: "yorku",
      lmsDriver: "moodle_lms",
      courses: [
        {
          id: courseId,
          universityId: "yorku",
          code: "TEST 1234",
          name: "Test class",
          term: "Current Semester",
          color: "denim",
        },
      ],
      assessments: [],
      announcements: [],
      sources: [],
      proposedChanges: [],
      syncedAt: new Date().toISOString(),
    });
  try {
    await store.updateSettings({ universityId: "yorku" });
    await sync();
    const schema = RPC_METHODS["university.importYorkTimetable"].input;
    const input = schema.parse({
      revision: (await store.getSemester()).revision,
      meetings: [
        {
          courseId,
          courseCode: "TEST 1234",
          section: "A",
          day: "Tue",
          kind: "Lab",
          startTime: "10:00",
          endTime: "11:20",
          startDate: "2031-01-06",
          endDate: "2031-04-08",
        },
      ],
    });
    expect(schema.safeParse({ ...input, meetings: [] }).success).toBe(false);
    expect(
      schema.safeParse({ ...input, meetings: [{ ...input.meetings[0], endTime: "08:00" }] })
        .success,
    ).toBe(false);
    await store.importYorkTimetable(input);
    await expect(store.importYorkTimetable(input)).rejects.toThrow();
    await sync();
    const refreshed = await store.getSemester();
    expect(refreshed.meetings).toHaveLength(1);
    const replace = { ...input, revision: refreshed.revision };
    await expect(
      store.importYorkTimetable({
        ...replace,
        meetings: [{ ...input.meetings[0]!, courseId: "missing" }],
      }),
    ).rejects.toThrow();
    expect((await store.getSemester()).meetings).toEqual(refreshed.meetings);
    await store.importYorkTimetable({
      ...replace,
      meetings: [{ ...input.meetings[0]!, location: "TEST 101" }],
    });
    const winter = await store.getSemester();
    expect(winter.meetings).toMatchObject([{ location: "TEST 101" }]);
    const fall = {
      ...input.meetings[0]!,
      startDate: "2031-09-02",
      endDate: "2031-12-05",
      courseCode: "DEMO 3412",
      courseId: "course_yorku_DEMO_3412",
    };
    await store.importYorkTimetable({ revision: winter.revision, meetings: [fall] });
    const both = await store.getSemester();
    expect(both.meetings).toHaveLength(2);
    expect(both.meetings).toContainEqual(expect.objectContaining(fall));
    await store.importYorkTimetable({
      revision: both.revision,
      meetings: [
        { ...fall, day: "Wed" },
        { ...fall, location: "Room 202" },
      ],
    });
    const updated = await store.getSemester();
    expect(updated.meetings).toMatchObject([
      { location: "TEST 101" },
      { day: "Wed" },
      { id: both.meetings[1]!.id, location: "Room 202" },
    ]);
    await expect(
      store.importYorkTimetable({
        revision: updated.revision,
        meetings: [fall, { ...fall, location: "Other" }],
      }),
    ).rejects.toThrow();
    expect((await store.getSemester()).meetings).toEqual(updated.meetings);
  } finally {
    await store.close();
  }
});
