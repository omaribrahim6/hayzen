import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { NotebookPageControls } from "~/components/NotebookPageControls";
import { AskPanel, draftAfterAnswer } from "./AskPanel";
import { canOpenClass } from "./classMode";

it("disables notebook edits and export without a connection", () => {
  const material = {
    id: "nb",
    notebook: {
      pages: [
        { id: "a", paper: "grid" },
        { id: "b", paper: "lined" },
      ],
    },
  };
  const html = renderToStaticMarkup(
    <NotebookPageControls
      material={material as never}
      page={1}
      transport={{ mode: "live", status: { kind: "closed" } } as never}
      onLayout={() => {}}
    />,
  );
  const buttons = html.match(/<button[^>]*>/g)!;
  expect(buttons.length).toBeGreaterThanOrEqual(5);
  expect(buttons.every((button) => button.includes(" disabled="))).toBe(true);
});
it("prevents offline and repeated class opens", () => {
  expect(canOpenClass({ kind: "closed" }, false)).toBe(false);
  const open = { kind: "open", serverVersion: "test" } as const;
  expect(canOpenClass(open, true)).toBe(false);
  expect(canOpenClass(open, false)).toBe(true);
});
it("explains why Ask is offline and only clears the submitted draft on success", () => {
  const html = renderToStaticMarkup(
    <AskPanel
      transport={{ status: { kind: "closed" } } as never}
      selection={null}
      onSelectionUsed={() => {}}
      onClose={() => {}}
    />,
  );
  expect(html).toContain("Connect to your computer to ask");
  expect(draftAfterAnswer("first", "first", "error")).toBe("first");
  expect(draftAfterAnswer("next", "first", "done")).toBe("next");
  expect(draftAfterAnswer("first", "first", "done")).toBe("");
});
