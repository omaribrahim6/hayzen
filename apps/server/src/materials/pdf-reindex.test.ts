import { afterEach, expect, it } from "vitest";
import { pageTreeFixture } from "./pdf-fixture.test-support.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { importLocalMaterial } from "./service.js";
import { reindexCachedPdfs } from "./pdf-reindex.js";

afterEach(cleanupTempDirs);

it("rebuilds only stale derived pages and FTS in place, preserving blob, metadata and annotation ops", async () => {
  const dir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir: dir });
  try {
    await store.clearDemo();
    const material = await importLocalMaterial(dir, store, {
      fileName: "lecture.pdf",
      mimeType: "application/pdf",
      content: pageTreeFixture().toString("base64"),
    });
    const { pdfTextVersion, ...old } = material;
    expect(pdfTextVersion).toBe(1);
    await store.upsertMaterial({ ...old, title: "Renamed lecture", pageCount: 1 }, [
      { pageNumber: 1, textContent: "ghostterm" },
    ]);
    const { annotation } = await store.upsertAnnotation({
      materialId: material.id,
      pageNumber: 1,
      kind: "note",
      comment: "My margin note",
    });
    const previousOps = await store.listAnnotationOps(0);
    await reindexCachedPdfs(dir, store, "real", new AbortController().signal);
    expect(await store.getMaterial(material.id)).toMatchObject({
      pdfTextVersion: 1,
      title: "Renamed lecture",
      pageCount: 3,
      sha256: material.sha256,
    });
    expect(await store.searchMaterials({ query: "ghostterm" })).toHaveLength(0);
    expect((await store.searchMaterials({ query: "Ωπλ" }))[0]).toMatchObject({
      materialId: material.id,
      pageNumber: 3,
    });
    expect((await store.listAnnotations({ materialId: material.id }))[0]?.id).toBe(annotation.id);
    expect(await store.listAnnotationOps(0)).toEqual(previousOps);
    const rev = (await store.getSemester()).revision;
    await reindexCachedPdfs(dir, store, "real", new AbortController().signal);
    expect((await store.getSemester()).revision).toBe(rev);
    const bogus = [{ pageNumber: 1, textContent: "bogus" }];
    expect(await store.replacePdfIndex("demo", material.id, material.sha256!, 2, bogus)).toBe(
      false,
    );
    expect(await store.replacePdfIndex("real", material.id, "f".repeat(64), 2, bogus)).toBe(false);
    await store.deleteMaterial(material.id);
    expect(await store.replacePdfIndex("real", material.id, material.sha256!, 2, bogus)).toBe(
      false,
    );
    expect(await store.getMaterial(material.id)).toBeNull();
  } finally {
    await store.close();
  }
}, 15000);

it("caches and deduplicates an unreadable import without exposing invented page citations", async () => {
  const dataDir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir });
  const input = {
    fileName: "broken.pdf",
    mimeType: "application/pdf",
    content: Buffer.from("not a PDF").toString("base64"),
  };
  try {
    await store.clearDemo();
    const material = await importLocalMaterial(dataDir, store, input);
    expect(material).toMatchObject({ downloadState: "cached", pageCount: 0 });
    expect(material.sha256).toHaveLength(64);
    expect((await importLocalMaterial(dataDir, store, input)).id).toBe(material.id);
    expect(await store.searchMaterials({ query: "PDF" })).toEqual([]);
  } finally {
    await store.close();
  }
});
