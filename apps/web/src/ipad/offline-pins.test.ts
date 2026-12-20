import "fake-indexeddb/auto";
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
import { syncPin } from "./offline-pins";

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
