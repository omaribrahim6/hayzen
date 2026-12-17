import { expect, it } from "vitest";
import { extractDocumentPages } from "./blob-store.js";
import { pageTreeFixture } from "./pdf-fixture.test-support.js";

it("uses page-tree order, includes blank pages, and decodes ToUnicode inside a Form", async () => {
  const result = await extractDocumentPages(pageTreeFixture(), "application/pdf", "lecture.pdf");
  expect(result.pageCount).toBe(3);
  expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
  expect(result.pages[0]!.textContent).toMatch(/Linear algebra\s+Exam structure/);
  expect(result.pages[1]!.textContent).toBe("");
  expect(result.pages[2]!.textContent).toBe("Ωπλ");
  expect(JSON.stringify(result)).not.toContain("ghost");
});

it("keeps unreadable files unindexed instead of attaching invented text to page 1", async () => {
  const result = await extractDocumentPages(
    Buffer.from("not a PDF"),
    "application/pdf",
    "unreadable.pdf",
  );
  expect(result).toEqual({ pageCount: 0, pages: [] });
});

it("does not parse an oversized document", async () => {
  const bytes = Buffer.alloc(20 * 1024 * 1024 + 1);
  expect(await extractDocumentPages(bytes, "application/pdf", "large.pdf")).toEqual({
    pageCount: 0,
    pages: [],
  });
});

it("honors cancellation without detaching the source bytes", async () => {
  const bytes = pageTreeFixture();
  const controller = new AbortController();
  controller.abort();
  const result = await extractDocumentPages(
    bytes,
    "application/pdf",
    "lecture.pdf",
    controller.signal,
  );
  expect(result).toEqual({ pageCount: 0, pages: [] });
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
});
