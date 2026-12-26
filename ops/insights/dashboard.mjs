import { stats } from "./stats.mjs";
import { sql } from "./store.mjs";
import { schools, refreshSchools } from "./registry.mjs";
await refreshSchools();
const { activity, schools: campuses, releases, metrics, trend } = await stats(sql);
await sql.end();
const ratio = (a, b) => (b ? Math.round((100 * a) / b) / 100 : null);
console.log("Reporting installations · UTC · week capped at month start");
console.table([activity]);
console.log("Synced universities this month");
console.table(
  [...schools.values()].map(({ id, shortName }) => ({
    university: shortName,
    installs: 0,
    previous: 0,
    ...campuses.find((s) => s.school === id),
  })),
);
console.log("Platforms and versions today");
console.table(releases);
console.log("Last 30 days · missing averages mean no samples");
for (const kind of ["ai", "sync", "connector", "tool", "rpc", "runtime"]) {
  const rows = metrics
    .filter((r) => r.kind === kind)
    .map(({ dimensions, values: v }) => ({
      ...dimensions,
      ...v,
      ...(kind === "ai"
        ? {
            inputPerTurn: ratio(v.input, v.inputs),
            outputPerTurn: ratio(v.output, v.outputs),
            firstTextMs: ratio(v.firstMs, v.firstCount),
            turnMs: ratio(v.ms, v.turns),
            inputPerSession: ratio(v.input, v.sessions),
            outputPerSession: ratio(v.output, v.sessions),
            inputPerConversation: ratio(v.input, v.conversations),
            outputPerConversation: ratio(v.output, v.conversations),
            failureRate: ratio(v.failures, v.turns),
          }
        : kind === "sync"
          ? { averageMs: ratio(v.ms, v.ok + v.failed + v.reauth) }
          : kind === "runtime"
            ? {
                averageStartupMs: ratio(v.startupMs, v.samples),
                averageRssMiB: ratio(v.rssMiB, v.samples),
              }
            : {}),
    }));
  console.log(kind);
  console.table(rows);
}
console.log("Daily active installations");
console.table(trend);
