import "fake-indexeddb/auto";
import { createDemoSemester } from "@hayzen/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { bindSession, readSession, saveSemester } from "./offline-companion-store";
import { purgeCompanionOfflineSession } from "./offline-notebook-vault";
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
  await expect(bindSession(scope.epoch, "b".repeat(64))).rejects.toThrow("Workspace changed");
  expect((await readSession()).snapshot).toBeUndefined();
  await expect(saveSemester(scope, view)).rejects.toThrow("cleared");
  const fresh = await bindSession((await readSession()).epoch, "b".repeat(64));
  await saveSemester(fresh, view);
  await purgeCompanionOfflineSession();
  expect((await readSession()).snapshot).toBeUndefined();
});

it("explains how to get a first snapshot and offers retry", () => {
  const html = renderToStaticMarkup(<OfflineBanner cachedAt={undefined} retry={() => undefined} />);
  expect(html).toContain("Connect once on the same Wi-Fi");
  expect(html).toContain("Retry");
});
