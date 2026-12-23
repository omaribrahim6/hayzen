import { describe, expect, it } from "vitest";
import { meetingTimes } from "./courses";

describe("course card meeting times", () => {
  it("gives each start time its own days instead of the first time for every day", () => {
    expect(
      meetingTimes([
        { day: "Mon", startTime: "13:05" },
        { day: "Wed", startTime: "13:05" },
        { day: "Fri", startTime: "10:35" },
      ]),
    ).toBe("Mon/Wed 1:05 PM, Fri 10:35 AM");
  });

  it("lists a day once when two sections start together", () => {
    expect(
      meetingTimes([
        { day: "Tue", startTime: "11:35" },
        { day: "Tue", startTime: "11:35" },
      ]),
    ).toBe("Tue 11:35 AM");
  });
});
