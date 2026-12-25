import { UNIVERSITIES as MANIFESTS } from "@hayzen/core/universities";
import { describe, expect, it } from "vitest";
import {
  schoolCount,
  splitByRelease,
  syncedData,
  systemNames,
  UNIVERSITIES,
  UPCOMING_UNIVERSITIES,
} from "./universities";

const byId = (id: string) => UNIVERSITIES.find((u) => u.id === id)!;

describe("site universities", () => {
  it("lists every built-in manifest with its platforms and synced data", () => {
    expect(UNIVERSITIES.map((u) => u.id)).toEqual(Object.keys(MANIFESTS));
    for (const u of UNIVERSITIES) {
      expect(systemNames(u), u.id).not.toHaveLength(0);
      expect(syncedData(u), u.id).not.toBe("");
    }
  });

  it("keeps schools that no release has yet apart from the ones students can use", () => {
    const { released, upcoming } = splitByRelease(UNIVERSITIES, "carleton,uottawa");
    expect(released.map((u) => u.id)).toEqual(["carleton", "uottawa"]);
    expect(upcoming).toHaveLength(UNIVERSITIES.length - 2);
    expect(UPCOMING_UNIVERSITIES).toEqual([]);
  });

  it("names a platform once and claims only what the school syncs", () => {
    expect(systemNames(byId("uottawa"))).toEqual(["Brightspace", "PeopleSoft"]);
    expect(syncedData(byId("uottawa"))).toBe(
      "Coursework, timetable, exams, official grades, degree audit",
    );
    expect(syncedData(byId("utoronto"))).toBe("Coursework");
  });

  it("counts a school once per driver", () => {
    expect(schoolCount("peoplesoft_cs")).toBe(
      UNIVERSITIES.filter((u) => systemNames(u).includes("PeopleSoft")).length,
    );
  });
});
