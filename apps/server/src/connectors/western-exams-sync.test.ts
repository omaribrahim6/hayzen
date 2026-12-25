import { getUniversity } from "@hayzen/core";
import { describe, expect, it, vi } from "vitest";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";
import { syncWesternExams } from "./western-exams-sync.js";

const uni = getUniversity("western");
const entryUrl = uni.examPortalUrl!;
const path = "/secure/oneexperience/Examschedule/index.cfm";

function setup(html: string) {
  const applySisSync = vi.fn<SemesterStore["applySisSync"]>().mockResolvedValue({
    examsSynced: 1,
    meetingsSynced: 0,
    transcriptCoursesSynced: 0,
  });
  const saveConnection = vi.fn<SemesterStore["saveConnection"]>();
  const fetchPortalPage = vi
    .fn<NonNullable<BrightspaceBridge["fetchPortalPage"]>>()
    .mockResolvedValue({
      html,
      status: 200,
      finalUrl: entryUrl,
      redirectedToSso: false,
    });
  return {
    applySisSync,
    saveConnection,
    fetchPortalPage,
    sync: () =>
      syncWesternExams({
        universityId: uni.id,
        uni,
        syncedAt: "2026-12-01T12:00:00Z",
        store: { applySisSync, saveConnection } as unknown as SemesterStore,
        fetchPortalPage,
        emit: vi.fn(),
        lookupCourseId: () => undefined,
      }),
  };
}

describe("Western exam sync", () => {
  it("imports exam entries without overwriting Student Center data", async () => {
    const { sync, applySisSync, fetchPortalPage } =
      setup(`<h1>Your <u>December</u> Exam Schedule</h1>
      <table><thead><tr><th>Course</th><th>Assessment Date</th><th>Start Time</th><th>Location Building/Room</th></tr></thead>
      <tr><td>EXAMPLE 2000A 001</td><td>Tuesday, December-22-2026</td><td>02:00 PM</td>
      <td>Example Hall</td><td>In-Person Assessment</td><td></td><td>Assement Length: 3:00 hours.</td></tr></table>`);
    expect(await sync()).toBe(1);
    expect(fetchPortalPage).toHaveBeenCalledWith(
      uni.id,
      {
        entryUrl,
        expectedOrigin: "https://studentservices.uwo.ca",
        path,
        method: "GET",
      },
      undefined,
    );
    expect(applySisSync).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "western_exams",
        meetings: [],
        holdsSynced: false,
        transcript: [],
        exams: [
          expect.objectContaining({
            courseCode: "EXAMPLE 2000A",
            startTime: "14:00",
            endTime: "17:00",
          }),
        ],
      }),
    );
  });

  it.each([
    [
      '<meta http-equiv="Refresh" content="0;url=https://studentservices.uwo.ca/secure/oneexperience/login.cfm">',
      "needs_reauth",
    ],
    ["<h1>Your December Exam Schedule</h1>", "error"],
  ])("preserves saved exams when the page cannot be read", async (html, state) => {
    const { sync, applySisSync, saveConnection } = setup(html);
    expect(await sync()).toBe(0);
    expect(applySisSync).not.toHaveBeenCalled();
    expect(saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "western_exams", state }),
    );
  });
});
