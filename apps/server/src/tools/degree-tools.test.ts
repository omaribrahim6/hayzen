import { afterEach, expect, it } from "vitest";
import { HAYZEN_TOOLS } from "./registry.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { makeTempDir, cleanupTempDirs } from "../test-support.js";

afterEach(cleanupTempDirs);
it("handles read-only graduation tool dispatch against the local store without changing the workspace", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
  const dispatch = HAYZEN_TOOLS.find((t) => t.name === "tool_call")!;
  try {
    const before = await store.getSemester();
    const prereq = await dispatch.execute(
      {
        name: "prereq_chain_check",
        arguments: {
          plan: {
            terms: [{ label: "Fall 2030", courses: [{ code: "EXAM 234" }] }],
            prerequisites: [],
          },
        },
      },
      store,
    );
    expect(prereq.data).toMatchObject({
      mode: "what_if",
      terms: [{ courses: [{ state: "unknown" }] }],
    });
    const gaps = await dispatch.execute({ name: "elective_gap_analyze", arguments: {} }, store);
    expect(gaps.data).toMatchObject({ audit: "synced", gaps: expect.any(Array) });
    expect(await store.getSemester()).toEqual(before);
  } finally {
    await store.close();
  }
});
