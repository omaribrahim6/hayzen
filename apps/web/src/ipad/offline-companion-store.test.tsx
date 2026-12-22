import "fake-indexeddb/auto";
import { createDemoSemester } from "@hayzen/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { bindSession, readSession, saveSemester } from "./offline-companion-store";
import {
  COMPANION_CACHE_CLEARED,
  COMPANION_OFFLINE_PURGED,
  purgeCompanionOfflineSession,
} from "./offline-notebook-vault";
import { OfflineBanner } from "./useCompanion";
import { CoursesTab } from "./Phone";

it("renders saved courses with the offline time and rejects stale writes after a workspace change", async () => {
  const scope = await bindSession((await readSession()).epoch, "a".repeat(64));
  const view = createDemoSemester();
  const saved = await saveSemester(scope, view);
  const { snapshot } = await readSession();
  expect(snapshot).toEqual(saved);
  expect(snapshot?.semester.courses).toEqual(view.courses);
  expect(snapshot?.semester).not.toHaveProperty("profile");
  const html = renderToStaticMarkup(
    <>
      <OfflineBanner cachedAt={snapshot!.cachedAt} retry={() => undefined} />
      <CoursesTab semester={snapshot!.semester} />
    </>,
  );
  expect(html).toContain("Computer offline · saved just now");
  expect(html).toContain("Retry");
  expect(html).toContain(view.courses[0]!.code);
  const fresh = await bindSession(scope.epoch, "b".repeat(64));
  expect((await readSession()).snapshot).toBeUndefined();
  await expect(saveSemester(scope, view)).rejects.toThrow("cleared");
  await saveSemester(fresh, view);
  await purgeCompanionOfflineSession();
  expect((await readSession()).snapshot).toBeUndefined();
});

it("starts over on a new workspace without unpairing, but never after the device was forgotten", async () => {
  const purged = vi.fn();
  const kept = new Map([["hayzen.ipad.deviceToken", "paired"]]);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", { removeItem: (key: string) => kept.delete(key) });
  const cleared = vi.fn();
  window.addEventListener(COMPANION_OFFLINE_PURGED, purged);
  window.addEventListener(COMPANION_CACHE_CLEARED, cleared);
  const { epoch } = await readSession();
  const old = await bindSession(epoch, "c".repeat(64));
  await saveSemester(old, createDemoSemester());

  // The desktop announces a switch several times, so loads overlap on the same old epoch.
  const [fresh, overlapping] = await Promise.all([
    bindSession(epoch, "d".repeat(64)),
    bindSession(epoch, "d".repeat(64)),
  ]);
  expect(overlapping).toEqual(fresh);
  expect(cleared).toHaveBeenCalledTimes(1);
  expect(fresh.binding).toBe("d".repeat(64));
  expect(await readSession()).toMatchObject({ epoch: fresh.epoch, binding: fresh.binding });
  expect((await readSession()).snapshot).toBeUndefined();
  await expect(saveSemester(old, createDemoSemester())).rejects.toThrow("cleared");
  await saveSemester(fresh, createDemoSemester());
  expect(purged).not.toHaveBeenCalled();
  expect(kept.get("hayzen.ipad.deviceToken")).toBe("paired");
  vi.unstubAllGlobals();

  await purgeCompanionOfflineSession();
  await expect(bindSession(fresh.epoch, "e".repeat(64))).rejects.toThrow("cleared");
});

it("explains how to get a first snapshot and offers retry", () => {
  const html = renderToStaticMarkup(<OfflineBanner cachedAt={undefined} retry={() => undefined} />);
  expect(html).toContain("Connect once on the same Wi-Fi");
  expect(html).toContain("Retry");
});
