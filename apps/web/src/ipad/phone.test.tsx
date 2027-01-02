import type {
  Assessment,
  AssessmentId,
  Change,
  ChangeId,
  Course,
  CourseId,
} from "@hayzen/contracts";
import { parseDueAt } from "@hayzen/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EntryBody, PHONE_QUERY, PhoneApp } from "./Phone";
import { ChangeRow } from "./TodayList";
import { detectCompanionDevice } from "./session";
import { WifiNotice } from "./useCompanion";

describe("detectCompanionDevice", () => {
  it("identifies iPhone, iPad, Android phone, Android tablet, and generic devices accurately", () => {
    expect(
      detectCompanionDevice(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
        5,
        true,
      ),
    ).toEqual({ deviceName: "iPhone", platform: "ios" });

    expect(
      detectCompanionDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
        5,
        false,
      ),
    ).toEqual({ deviceName: "iPad", platform: "ipados" });

    expect(
      detectCompanionDevice(
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
        5,
        true,
      ),
    ).toEqual({ deviceName: "Android phone", platform: "android" });

    expect(
      detectCompanionDevice(
        "Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        5,
        false,
      ),
    ).toEqual({ deviceName: "Android tablet", platform: "android" });

    expect(detectCompanionDevice("Mozilla/5.0 (X11; Linux x86_64)", 0, true)).toEqual({
      deviceName: "Phone",
      platform: "web",
    });
    expect(detectCompanionDevice("Mozilla/5.0 (X11; Linux x86_64)", 0, false)).toEqual({
      deviceName: "Tablet",
      platform: "web",
    });
  });
});

describe("PHONE_QUERY", () => {
  it("matches narrow viewports and coarse-pointer landscape phones", () => {
    expect(PHONE_QUERY).toContain("(max-width: 700px)");
    expect(PHONE_QUERY).toContain("(max-height: 500px) and (pointer: coarse)");
  });
});

describe("ChangeRow", () => {
  it("renders pending Inbox changes read-only without desktop-only action buttons", () => {
    const course: Course = {
      id: "crs_1" as CourseId,
      code: "COMP 2401",
      name: "Systems Programming",
      color: "denim",
      term: "Fall 2026",
      universityId: "carleton",
    };
    const change: Change = {
      id: "chg_1" as ChangeId,
      courseId: course.id,
      entityType: "assessment",
      entityId: "asm_1",
      entityTitle: "Assignment 3",
      field: "due",
      oldValue: "2026-10-12",
      newValue: "2026-10-15",
      oldDisplay: "Oct 12",
      newDisplay: "Oct 15",
      reason: "Brightspace updated the deadline.",
      proposedBy: "brightspace_sync",
      sourceIds: [],
      status: "pending",
      createdAt: "2026-10-10T12:00:00Z",
    };

    const html = renderToStaticMarkup(createElement(ChangeRow, { change, course }));
    expect(html).toContain("COMP 2401");
    expect(html).toContain("Assignment 3");
    expect(html).toContain("Oct 12");
    expect(html).toContain("Oct 15");
    expect(html).not.toContain("<button");
  });
});

describe("EntryBody", () => {
  it("does not mark work the LMS cannot see as still due once its time has passed", () => {
    const now = new Date("2026-12-05T14:00:00-05:00");
    const render = (extra: Partial<Assessment>) => {
      const assessment: Assessment = {
        id: "asm_paper" as AssessmentId,
        courseId: "crs_1" as CourseId,
        title: "Paper quiz",
        kind: "Assignment",
        due: parseDueAt("2026-12-05T09:00:00-05:00")!,
        weight: null,
        score: null,
        state: "upcoming",
        sourceIds: [],
        ...extra,
      };
      return renderToStaticMarkup(
        createElement(EntryBody, {
          entry: { kind: "due", atMin: 540, assessment, course: undefined },
          isToday: true,
          now,
        }),
      );
    };
    expect(render({ submissionTracked: false })).toContain(">Past<");
    expect(render({ submissionTracked: false })).not.toContain("text-destructive-foreground");
    expect(render({ submissionTracked: true })).toContain(">Due<");
    expect(render({ submissionTracked: false, state: "missing" })).toContain(">Due<");
  });
});

it("offers Unpair before the first semester loads, even offline", () => {
  const status = { kind: "closed" } as const;
  const html = renderToStaticMarkup(
    createElement(PhoneApp, {
      transport: { status } as never,
      companion: { status, canSync: false } as never,
      onForgetDevice: async () => {},
    }),
  );
  expect(html).toContain("Unpair");
});

it("warns about the network only on a page opened over HTTP", () => {
  const notice = (protocol: string) => {
    vi.stubGlobal("window", { location: { protocol } });
    return renderToStaticMarkup(createElement(WifiNotice));
  };
  try {
    expect(notice("http:")).toContain("Sync drafts here before switching");
    expect(notice("https:")).toBe("");
  } finally {
    vi.unstubAllGlobals();
  }
});
