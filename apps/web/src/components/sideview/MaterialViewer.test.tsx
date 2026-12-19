import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NoteComposer } from "./MaterialViewer";

describe("NoteComposer", () => {
  it("wraps tag chips and places Cancel/Save in their own action row so they fit inside the 300px panel", () => {
    const html = renderToStaticMarkup(
      createElement(NoteComposer, {
        note: { text: "Check B+ tree split rule", tag: "note" },
        page: 2,
        busy: false,
        onChange: () => undefined,
        onCancel: () => undefined,
        onSubmit: () => undefined,
      }),
    );

    const tagsMatch = /<div[^>]*data-note-tags[^>]*>([\s\S]*?)<\/div>/.exec(html);
    const actionsMatch = /<div[^>]*data-note-actions[^>]*>([\s\S]*?)<\/div>/.exec(html);

    expect(tagsMatch).not.toBeNull();
    expect(tagsMatch?.[0]).toContain("flex-wrap");
    expect(tagsMatch?.[1]).toContain("Key");
    expect(tagsMatch?.[1]).toContain("Confused");
    expect(tagsMatch?.[1]).toContain("Exam");
    expect(tagsMatch?.[1]).toContain("Formula");
    expect(tagsMatch?.[1]).toContain("Note");
    expect(tagsMatch?.[1]).not.toContain("Cancel");
    expect(tagsMatch?.[1]).not.toContain("Save");

    expect(actionsMatch).not.toBeNull();
    expect(actionsMatch?.[1]).toContain("Cancel");
    expect(actionsMatch?.[1]).toContain("Save");
  });
});
