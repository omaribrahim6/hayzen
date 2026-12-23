import type { Change, ChangeId } from "@hayzen/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ChangeRow } from "./TodayList";

it("names the field and writes due dates in words instead of the stored value", () => {
  const change: Change = {
    id: "chg_1" as ChangeId,
    entityType: "assessment",
    entityId: "asm_1",
    entityTitle: "Assignment 3",
    field: "due",
    oldValue: { date: "2031-03-04", time: "23:59", tz: "America/Toronto", dateOnly: false },
    newValue: { date: "2031-03-08", time: "23:59", tz: "America/Toronto", dateOnly: false },
    oldDisplay: "2031-03-04 · 11:59 PM",
    newDisplay: "2031-03-08 · 11:59 PM",
    reason: "Extended.",
    proposedBy: "brightspace_sync",
    sourceIds: [],
    status: "pending",
    createdAt: "2026-10-10T12:00:00Z",
  };
  const html = renderToStaticMarkup(createElement(ChangeRow, { change, course: undefined }));
  expect(html).toContain("Due date:");
  expect(html).toContain("Mar 8");
  expect(html).not.toContain("2031-03-08");
});
