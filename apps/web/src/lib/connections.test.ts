import { describe, expect, it } from "vitest";
import type { Connection, ConnectionProvider, ConnectionState } from "@hayzen/contracts";
import { getUniversity } from "@hayzen/core";
import {
  awaitsNotice,
  partialSyncDetail,
  platformName,
  signInRequest,
  sisContents,
  visibleProviders,
} from "./connections";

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

describe("awaitsNotice", () => {
  const tmu = getUniversity("tmu");
  const text = tmu.audit?.driver === "peoplesoft_cs" ? tmu.audit.notice!.text : "";
  const accepted = (universityId: string, words: string) => ({
    acceptedAuditNotice: {
      universityId: universityId as never,
      text: words,
      acceptedAt: "2026-12-30T12:00:00.000Z",
    },
  });

  it("holds only the audit, until the student agrees to the current wording at this school", () => {
    expect(awaitsNotice("uachieve_audit", tmu, { acceptedAuditNotice: null })).toBe(true);
    expect(awaitsNotice("uachieve_audit", tmu, accepted("tmu", "An older notice"))).toBe(true);
    expect(awaitsNotice("uachieve_audit", tmu, accepted("uottawa", text))).toBe(true);
    expect(awaitsNotice("uachieve_audit", tmu, accepted("tmu", text))).toBe(false);
    expect(awaitsNotice("banner_sis", tmu, { acceptedAuditNotice: null })).toBe(false);
    expect(
      awaitsNotice("uachieve_audit", getUniversity("uottawa"), { acceptedAuditNotice: null }),
    ).toBe(false);
  });
});

describe("partialSyncDetail", () => {
  const carleton = getUniversity("carleton");

  it("asks for a new sign-in only when a session ended", () => {
    expect(partialSyncDetail([at("banner_sis", "needs_reauth")], carleton)).toBe(
      "SIS Portal couldn't finish. Click Sign in on the row above to refresh.",
    );
    expect(partialSyncDetail([at("banner_sis", "error")], carleton)).toBe(
      "SIS Portal couldn't finish. See the error above and try Sync all again later.",
    );
  });

  it("gives each platform its own advice when both happen", () => {
    expect(
      partialSyncDetail(
        [at("banner_sis", "error"), at("uachieve_audit", "needs_reauth")],
        carleton,
      ),
    ).toBe(
      "Degree Audit couldn't finish. Click Sign in on the row above to refresh. SIS Portal couldn't finish. See the error above and try Sync all again later.",
    );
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
