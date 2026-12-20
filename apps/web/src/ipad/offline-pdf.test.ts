import { expect, it, vi } from "vitest";
import { acquirePdf } from "../pdf/pdfjs";
import { purgeCompanionOfflineSession } from "./offline-notebook-vault";

const destroy = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({}), destroy }),
}));
it("evicts released blob documents and destroys both warm and held PDFs on unpair", async () => {
  const blob = acquirePdf("blob:https://companion.test/document");
  const warm = acquirePdf("https://companion.test/files/lecture");
  const held = acquirePdf("https://companion.test/files/reading");
  await Promise.all([blob.promise, warm.promise, held.promise]);
  blob.release();
  warm.release();
  await Promise.resolve();
  expect(destroy).toHaveBeenCalledTimes(1);
  await purgeCompanionOfflineSession();
  expect(destroy).toHaveBeenCalledTimes(3);
  held.release();
  const fresh = acquirePdf("https://companion.test/files/lecture");
  expect(await fresh.promise).not.toBe(await warm.promise);
  fresh.release();
  await purgeCompanionOfflineSession();
  expect(destroy).toHaveBeenCalledTimes(4);
});
