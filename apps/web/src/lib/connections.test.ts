import { describe, expect, it } from "vitest";
import type { Connection, ConnectionProvider, ConnectionState } from "@hayzen/contracts";
import { getUniversity } from "@hayzen/core";
import { platformName, signInRequest, sisContents, visibleProviders } from "./connections";

const at = (provider: ConnectionProvider, state: ConnectionState): Connection => ({
  provider,
  universityId: "uiuc",
  state,
  courseCount: 0,
});

describe("platformName", () => {
  it("names the LMS each school runs", () => {
    expect(platformName("brightspace", getUniversity("uiuc"))).toBe("Canvas");
    expect(platformName("brightspace", getUniversity("carleton"))).toBe("Brightspace");
    expect(platformName("uachieve_audit", getUniversity("uiuc"))).toBe("Degree Audit");
  });
});

describe("sisContents", () => {
  it("leaves out what the school does not support", () => {
    const at = (id: string) => sisContents(getUniversity(id));
    expect(at("carleton")).toBe("Timetable, exams, official grades, holds");
    expect(at("waterloo")).toBe("Timetable, official grades, holds");
    // Western's exam schedule has its own row and sign-in.
    expect(at("western")).toBe("Timetable, official grades, holds");
  });
});

describe("visibleProviders", () => {
  it("lists the exam schedule only at a school that has one", () => {
    const caps = { timetable: true, degreeAudit: false };
    expect(visibleProviders(getUniversity("western"), caps, [])).toEqual([
      "brightspace",
      "banner_sis",
      "western_exams",
    ]);
    expect(visibleProviders(getUniversity("carleton"), caps, [])).toEqual([
      "brightspace",
      "banner_sis",
    ]);
  });

  it("keeps a connected portal listed until the school summary loads", () => {
    const saved = [at("uachieve_audit", "connected")];
    expect(visibleProviders(getUniversity("uiuc"), undefined, saved)).toEqual([
      "brightspace",
      "uachieve_audit",
    ]);
  });
});

describe("signInRequest", () => {
  it("opens the platform that lost its session when the LMS is still signed in", () => {
    expect(
      signInRequest("uiuc", [at("brightspace", "connected"), at("uachieve_audit", "needs_reauth")]),
    ).toEqual({ universityId: "uiuc", platform: "uachieve_audit" });
  });

  it("ignores the previous school's connections when the student switches", () => {
    const carleton = [at("brightspace", "connected"), at("banner_sis", "needs_reauth")].map(
      (c) => ({ ...c, universityId: "carleton" }),
    );
    expect(signInRequest("uiuc", carleton)).toEqual({ universityId: "uiuc" });
    expect(signInRequest("carleton", carleton)).toEqual({
      universityId: "carleton",
      platform: "banner_sis",
    });
  });

  it("starts with the LMS whenever its own session is gone, or nothing needs a sign-in", () => {
    const lmsFirst = [
      undefined,
      [],
      [at("brightspace", "needs_reauth"), at("banner_sis", "needs_reauth")],
      [at("brightspace", "connected"), at("uachieve_audit", "connected")],
      // A server error is not a missing sign-in.
      [at("brightspace", "connected"), at("uachieve_audit", "error")],
    ];
    for (const connections of lmsFirst)
      expect(signInRequest("uiuc", connections)).toEqual({ universityId: "uiuc" });
    expect(signInRequest(undefined, undefined)).toEqual({});
  });
});
