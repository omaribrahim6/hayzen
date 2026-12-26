import "fake-indexeddb/auto";
import { MAX_OFFLINE_SAVED_INK, OFFLINE_NOTEBOOK_BYTE_LIMIT } from "@hayzen/contracts/protocol";
import { expect, it, vi } from "vitest";
import type {
  AnnotationId,
  MaterialId,
  OfflineNotebookSnapshot,
  OfflineStroke,
} from "@hayzen/contracts";
import { bindSession, readSession } from "./offline-companion-store";
import {
  purgeCompanionOfflineSession,
  savePin,
  readPin,
  readPdf,
  listPins,
  createOfflineNotebook,
  editPin,
  unpin,
  PDF_LIMIT,
} from "./offline-notebook-vault";
import { syncPin, syncOpenPin, undoPinStroke } from "./offline-pins";

const binding = "a".repeat(64);
const notebook: OfflineNotebookSnapshot = {
  title: "Pinned",
  materialId: "nb_old" as MaterialId,
  layout: "b".repeat(64),
  pages: [{ key: "page", paper: "lined" }],
  ink: [],
};
const stroke: OfflineStroke = {
  id: ("off_" + "1".repeat(32)) as AnnotationId,
  page: 1,
  pageKey: "page",
  stroke: {
    width: 0.003,
    color: "#000",
    points: [
      [0, 0],
      [1, 1],
    ],
  },
};

it("upgrades the original pin with its draft and stores multiple PDFs within both limits", async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("hayzen-companion-offline", 1);
    req.onupgradeneeded = () =>
      req.result
        .createObjectStore("local")
        .put({ version: 1, binding, notebook, draft: [stroke] }, "pinned-notebook");
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error);
  });
  const scope = { binding, epoch: 0 };
  expect((await readSession()).binding).toBe(binding);
  expect((await readPin(scope, notebook.materialId)).draft).toEqual([stroke]);
  const pdf = { ...notebook, materialId: "pdf" as MaterialId };
  await savePin(scope, pdf, new Blob(["%PDF"]));
  expect(await (await readPdf(scope, pdf.materialId)).text()).toBe("%PDF");
  expect(await listPins(scope)).toHaveLength(2);
  await unpin(scope, pdf.materialId);
  await expect(readPdf(scope, pdf.materialId)).rejects.toThrow();
  const blob = new Blob([new Uint8Array(PDF_LIMIT)]);
  await expect(savePin(scope, pdf, new Blob([blob, "x"]))).rejects.toThrow("20 MiB");
  for (let n = 0; n < 7; n++)
    await savePin(scope, { ...pdf, materialId: ("pdf" + n) as MaterialId }, blob);
  await expect(savePin(scope, pdf, blob)).rejects.toThrow("full");
  await purgeCompanionOfflineSession();
  const fresh = await bindSession((await readSession()).epoch, binding);
  expect(await listPins(fresh)).toEqual([]);
  await expect(readPdf(fresh, "pdf0" as MaterialId)).rejects.toThrow();
  await expect(readPin(fresh, notebook.materialId)).rejects.toThrow();
});

it("creates a local notebook, preserves conflicts for export and resumes without recreating it", async () => {
  const scope = await bindSession((await readSession()).epoch, binding);
  const local = await createOfflineNotebook(scope, "New", "grid");
  const id = local.notebook.materialId;
  const pending = { ...stroke, pageKey: String(id) };
  await editPin(scope, local, (v) => ({ ...v, draft: [pending] }));
  const call = vi
    .fn()
    .mockResolvedValueOnce({ id })
    .mockResolvedValueOnce({ binding, notebook: { ...local.notebook, layout: notebook.layout } })
    .mockRejectedValueOnce(new Error("layout changed"))
    .mockResolvedValueOnce({ result: "applied" });
  const transport = { call, status: { kind: "open" as const, serverVersion: "test" } };
  await expect(syncPin(scope, id, transport)).rejects.toThrow("layout changed");
  expect((await readPin(scope, id)).draft).toEqual([pending]);
  await expect(unpin(scope, id)).rejects.toThrow("recovery");
  const synced = await syncPin(scope, id, transport);
  expect(synced.draft).toEqual([]);
  expect(synced.notebook.ink[0]?.strokes).toEqual([stroke.stroke]);
  expect(call.mock.calls.map((c) => c[0])).toEqual([
    "notebooks.create",
    "notebooks.offlineSnapshot",
    "notebooks.replayOfflineInk",
    "notebooks.replayOfflineInk",
  ]);
});

it("acknowledges accepted strokes even when the saved ink is at capacity", async () => {
  const scope = await bindSession((await readSession()).epoch, binding);
  const ink = Array.from({ length: MAX_OFFLINE_SAVED_INK }, () => ({
    page: 1,
    color: "purple" as const,
    rects: [],
    strokes: [stroke.stroke],
  }));
  const full = await savePin(scope, { ...notebook, ink });
  await editPin(scope, full, (pin) => ({ ...pin, draft: [stroke] }));
  const call = vi.fn().mockResolvedValue({ result: "already_applied" });
  const transport = { call, status: { kind: "open" as const, serverVersion: "test" } };
  const result = await syncPin(scope, notebook.materialId, transport);
  expect(result.draft).toEqual([]);
  expect(result.notebook.ink).toHaveLength(MAX_OFFLINE_SAVED_INK);
  await syncPin(scope, notebook.materialId, transport);
  expect(call).toHaveBeenCalledTimes(1);
});

it("keeps recent ink and clears only the acknowledged entry at the snapshot byte limit", async () => {
  const scope = await bindSession((await readSession()).epoch, binding);
  const row = {
    page: 1,
    color: "purple" as const,
    rects: [],
    strokes: [
      { ...stroke.stroke, points: Array<[number, number]>(4000).fill([0.12345678, 0.87654321]) },
    ],
  };
  const ink = Array.from(
    { length: Math.floor(OFFLINE_NOTEBOOK_BYTE_LIMIT / JSON.stringify(row).length) },
    () => row,
  );
  const pin = await savePin(scope, { ...notebook, materialId: "nb_full" as MaterialId, ink });
  const large = { ...stroke, stroke: row.strokes[0]! };
  const last = { ...stroke, id: ("off_" + "2".repeat(32)) as AnnotationId };
  await editPin(scope, pin, (p) => ({ ...p, draft: [large, last] }));
  const call = vi
    .fn()
    .mockResolvedValueOnce({ result: "applied" })
    .mockRejectedValueOnce(new Error("Offline"));
  await expect(
    syncPin(scope, pin.notebook.materialId, {
      call,
      status: { kind: "open", serverVersion: "test" },
    }),
  ).rejects.toThrow("Offline");
  const saved = await readPin(scope, pin.notebook.materialId);
  expect(saved.draft).toEqual([last]);
  expect(saved.notebook.ink.length).toBe(ink.length);
  expect(JSON.stringify(saved.notebook).length).toBeLessThanOrEqual(OFFLINE_NOTEBOOK_BYTE_LIMIT);
});

it("shares one replay for a background sync and a notebook opened on reconnect", async () => {
  const scope = await bindSession((await readSession()).epoch, binding);
  const pin = await createOfflineNotebook(scope, "Two callers", "grid");
  const id = pin.notebook.materialId;
  const call = vi
    .fn()
    .mockResolvedValue({ binding, notebook: { ...pin.notebook, layout: notebook.layout } });
  const transport = { call, status: { kind: "open" as const, serverVersion: "test" } };
  const first = syncPin(scope, id, transport);
  const second = syncPin(scope, id, transport);
  const results = await Promise.allSettled([first, second]);
  expect(first).toBe(second);
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  expect(call.mock.calls.map((c) => c[0])).toEqual([
    "notebooks.create",
    "notebooks.offlineSnapshot",
  ]);
  expect(syncPin(scope, id, transport)).not.toBe(first);
  await syncPin(scope, id, transport);
});

it("refreshes the open draft after partial sync and undoes only the newest persisted stroke", async () => {
  const scope = await bindSession((await readSession()).epoch, binding);
  const pin = await createOfflineNotebook(scope, "Progress", "lined");
  const id = pin.notebook.materialId;
  const pending = { ...stroke, pageKey: String(id) };
  await editPin(scope, pin, (v) => ({ ...v, draft: [pending] }));
  const call = vi
    .fn()
    .mockResolvedValueOnce({ id })
    .mockResolvedValueOnce({ binding, notebook: { ...pin.notebook, layout: notebook.layout } })
    .mockRejectedValueOnce(new Error("Interrupted"));
  const update = vi.fn();
  await expect(
    syncOpenPin(scope, id, { call, status: { kind: "open", serverVersion: "test" } }, update),
  ).rejects.toThrow("Interrupted");
  const saved = await readPin(scope, id);
  expect(update).toHaveBeenCalledWith(saved);
  expect(saved.create).toBeUndefined();
  expect(saved.notebook.layout).toBe(notebook.layout);
  await editPin(scope, saved, (v) => ({
    ...v,
    draft: [pending, { ...pending, id: ("off_" + "2".repeat(32)) as AnnotationId }],
  }));
  expect((await undoPinStroke(scope, id)).draft).toEqual([pending]);
});
