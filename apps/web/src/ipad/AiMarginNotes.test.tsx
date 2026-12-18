import type { MaterialAnnotation, MaterialId } from "@hayzen/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AiMarginNotes, aiNotesForPage } from "./AiMarginNotes";

const materialId = "mat_fixture_ai_margin" as MaterialId;
const notes = [
  {
    id: "ann_ai_here",
    materialId,
    pageNumber: 2,
    layer: "ai",
    kind: "ai_note",
    quote: "Synthetic quote",
    comment: "Review the <angle> here.",
  },
  {
    id: "ann_hidden",
    materialId,
    pageNumber: 2,
    pageHidden: true,
    layer: "ai",
    kind: "ai_note",
    comment: "Hidden page",
  },
  {
    id: "ann_other_page",
    materialId,
    pageNumber: 3,
    layer: "ai",
    kind: "ai_note",
    comment: "Wrong page",
  },
  {
    id: "ann_student",
    materialId,
    pageNumber: 2,
    layer: "student",
    kind: "note",
    comment: "Student note",
  },
  {
    id: "ann_other_doc",
    materialId: "elsewhere",
    pageNumber: 2,
    layer: "ai",
    kind: "ai_note",
    comment: "Wrong side",
  },
] as MaterialAnnotation[];

it("shows only AI margin notes for this material and currently visible page", () => {
  expect(aiNotesForPage(notes, materialId, 2).map((n) => n.id)).toEqual(["ann_ai_here"]);
  const html = renderToStaticMarkup(
    createElement(AiMarginNotes, { annotations: notes, materialId, page: 2 }),
  );
  expect(html).toContain("<details");
  expect(html).not.toContain("<details open");
  expect(html).toContain("AI notes on page 2");
  expect(html).toContain("Review the &lt;angle&gt; here.");
  expect(html).not.toMatch(
    /Wrong page|Wrong side|Hidden page|Student note|<button|<input|<textarea/,
  );
  expect(
    renderToStaticMarkup(createElement(AiMarginNotes, { annotations: notes, materialId, page: 1 })),
  ).toBe("");
});
