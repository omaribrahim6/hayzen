import { afterEach, expect, it, vi } from "vitest";
import type { CourseId, CourseMaterial, MaterialId } from "@hayzen/contracts";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { parseEmbeddingBatch, type LocalEmbedder } from "./ollama-embeddings.js";
import { breakIntoPassages, reciprocalRankFusion, samplePassages } from "./search-ranking.js";

afterEach(cleanupTempDirs);

const courseId = "algorithms" as CourseId;
const other = "architecture" as CourseId;
const study = "reading" as MaterialId;
const date = "2026-12-17T01:00:00.000Z";
function material(id = study, course = courseId): CourseMaterial {
  return {
    id,
    courseId: course,
    sourceKind: "local_import",
    modulePath: "",
    title: "Class handout",
    fileName: "handout.md",
    mimeType: "text/markdown",
    byteSize: 90,
    pageCount: 3,
    downloadState: "indexed",
    createdAt: date,
    updatedAt: date,
  };
}
const concept = "How do trains avoid crashing?";
const passages = [
  { pageNumber: 1, heading: "Reference", textContent: "Our sources are listed in the catalogue." },
  { pageNumber: 2, heading: "Schedule", textContent: "Read chapter ten." },
  {
    pageNumber: 3,
    heading: "Operating notes",
    textContent:
      "# Railway signalling\n\nOccupancy sensors isolate track segments. Signals prevent the next vehicle from entering an occupied block.",
  },
];
const fakeEmbed = vi.fn<LocalEmbedder>(async (input) =>
  parseEmbeddingBatch(
    {
      embeddings: input.map((text) =>
        /search_query:|Occupancy sensors/.test(text) ? [1, 0, 0] : [0, 1, 0],
      ),
    },
    input.length,
  ),
);

it("ranks a specific section, guards chunk sizes, and keeps page citations unique", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir(), embedLocally: fakeEmbed });
  fakeEmbed.mockClear();
  try {
    await store.clearDemo();
    await store.upsertMaterial(material(), [
      {
        pageNumber: 1,
        heading: "Study pack",
        textContent:
          "# Discrete mathematics\n\nReview set notation. \n\n# Rail networks\n\nA signal stops trains from entering a busy block.\n\nUse a second signal when needed.",
      },
      { pageNumber: 2, heading: "Signal handbook", textContent: "Talk to your instructor." },
      {
        pageNumber: 3,
        heading: "Extra reading",
        textContent: `${"inert ".repeat(2500)} semaphore at the tail.`,
      },
    ]);
    const lexical = await store.searchMaterials({ query: "signal busy block" });
    expect(lexical[0]).toMatchObject({
      materialId: study,
      pageNumber: 1,
      heading: "Rail networks",
      snippet: expect.stringContaining("[signal]"),
    });
    expect(new Set(lexical.map((hit) => hit.pageNumber)).size).toBe(lexical.length);
    expect(await store.searchMaterials({ query: "semaphore" })).toMatchObject([
      { pageNumber: 3, snippet: expect.stringContaining("[semaphore]") },
    ]);
    expect(fakeEmbed).not.toHaveBeenCalled();
  } finally {
    await store.close();
  }
});

it("finds a conceptual match without lexical overlap only after an explicit, scoped local request", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir(), embedLocally: fakeEmbed });
  fakeEmbed.mockClear();
  try {
    await store.clearDemo();
    await store.upsertMaterial(material(), passages);
    await store.upsertMaterial(material("foreign" as MaterialId, other), [
      { pageNumber: 1, textContent: "FOREIGN COURSE, not eligible to embed" },
    ]);
    expect(await store.searchMaterials({ query: concept, courseId })).toEqual([]);
    expect(fakeEmbed).not.toHaveBeenCalled();
    const hybrid = await store.searchMaterialsByMeaning({ query: concept, courseId });
    expect(hybrid).toMatchObject({
      mode: "hybrid",
      hits: [
        {
          pageNumber: 3,
          heading: "Railway signalling",
          materialId: study,
          snippet: expect.stringContaining("Occupancy sensors"),
        },
      ],
    });
    expect(fakeEmbed).toHaveBeenCalledTimes(1);
    expect(fakeEmbed.mock.calls[0]![0].join(" ")).not.toContain("FOREIGN COURSE");
    expect((await store.readMaterialPages(study, 3, 3))[0]?.textContent).toBe(
      passages[2]!.textContent,
    );
  } finally {
    await store.close();
  }
});

it("falls back on adapter failure and discards stale results after deletion during embedding", async () => {
  let waiting: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    waiting = resolve;
  });
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const embedLocally = vi
    .fn<LocalEmbedder>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementation(async (input) => {
      waiting();
      await gate;
      return parseEmbeddingBatch({ embeddings: input.map(() => [1, 0]) }, input.length);
    });
  const store = createSqliteSemesterStore({ dataDir: makeTempDir(), embedLocally });
  try {
    await store.clearDemo();
    await store.upsertMaterial(material(), passages);
    const input = { query: "occupancy", materialId: study };
    expect(await store.searchMaterialsByMeaning(input)).toEqual({
      mode: "lexical",
      reason: "unavailable",
      hits: await store.searchMaterials(input),
    });
    const inFlight = store.searchMaterialsByMeaning(input);
    await started;
    expect(await store.searchMaterialsByMeaning(input)).toMatchObject({
      mode: "lexical",
      reason: "busy",
    });
    await store.deleteMaterial(study);
    finish();
    expect(await inFlight).toEqual({ mode: "lexical", reason: "changed", hits: [] });
    expect(await store.searchMaterials(input)).toEqual([]);
  } finally {
    finish();
    await store.close();
  }
});

it("keeps bounded Unicode-safe passages on one page and limits a large semantic corpus", () => {
  const page = {
    materialId: study,
    title: "Book",
    pageNumber: 7,
    text: `# Study Notes\n\n${"🌻".repeat(1000)}`,
  };
  const chunks = breakIntoPassages(page);
  expect(chunks.length).toBeGreaterThan(1);
  expect(
    chunks.every((c) => c.heading === "Study Notes" && c.pageNumber === 7 && c.text.length <= 720),
  ).toBe(true);
  expect(chunks.every((c) => [...c.text].every((rune) => rune === "🌻"))).toBe(true);
  const sample = samplePassages(
    Array.from({ length: 36 }, (_, i) => ({ ...page, pageNumber: i + 1 })),
  );
  expect(sample).toHaveLength(48);
  expect(new Set(sample.map((p) => p.pageNumber)).size).toBe(36);
});

it("validates hostile-shaped adapter responses and fuses rankings deterministically", () => {
  for (const response of [
    null,
    { embeddings: [] },
    { embeddings: [[0, 0]] },
    { embeddings: [[Infinity]] },
    { embeddings: [["text"]] },
    { embeddings: [Array(1025).fill(1)] },
  ]) {
    expect(() => parseEmbeddingBatch(response, 1)).toThrow();
  }
  expect(Array.from(parseEmbeddingBatch({ embeddings: [[3, 4]] }, 1)[0]!)).toEqual([
    Math.fround(0.6),
    Math.fround(0.8),
  ]);
  const hit = (pageNumber: number, snippet: string) => ({
    materialId: study,
    pageNumber,
    title: "Study",
    snippet,
    score: 1,
  });
  const blended = reciprocalRankFusion(
    [hit(1, "lexical"), hit(3, "keyword")],
    [hit(2, "semantic"), hit(3, "duplicate"), hit(2, "duplicate")],
    4,
  );
  expect(blended.map((h) => [h.pageNumber, h.snippet])).toEqual([
    [3, "keyword"],
    [1, "lexical"],
    [2, "semantic"],
  ]);
});
