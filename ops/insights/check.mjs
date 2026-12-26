import { stats } from "./stats.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { initialize, sql, save, universities } from "./store.mjs";
import { AnalyticsReport, schools, refreshSchools } from "./registry.mjs";
import { render } from "./page.mjs";

try {
  await initialize();
  await sql.begin(async (tx) => {
    for (const name of [
      "active",
      "campus",
      "engagement",
      "cohorts",
      "receipts",
      "totals",
      "directory",
    ]) {
      await tx`create temp table ${tx(name)} (like metrics.${tx(name)} including all) on commit drop`;
    }
    const id = randomUUID();
    const report = AnalyticsReport.parse({
      kind: "active",
      id,
      platform: "win32",
      version: "1.0.0",
      companion: false,
    });
    await save(report, tx);
    await save({ ...report, companion: true }, tx);
    const sync = AnalyticsReport.parse({
      kind: "sync",
      id: randomUUID(),
      school: "carleton",
      ok: 1,
      failed: 0,
      reauth: 0,
      ms: 20,
    });
    await save(sync, tx);
    await save(sync, tx);
    await save({ ...sync, id: randomUUID() }, tx);
    const s = await stats(tx);
    assert.equal(s.activity.today, "1");
    assert.equal(s.activity.companion, "1");
    assert.equal(s.metrics[0].values.ok, 2);
    assert.equal(s.metrics[0].values.ms, 40);
    const campus = { kind: "campus", id: randomUUID(), school: "new-school" };
    for (const school of schools.keys()) {
      assert.ok(AnalyticsReport.safeParse({ ...campus, school }).success);
      assert.ok(AnalyticsReport.safeParse({ ...sync, school }).success);
    }
    assert.ok(!AnalyticsReport.safeParse(campus).success);
    await refreshSchools(async () =>
      Response.json([{ id: campus.school, name: "New University", shortName: "New & Co" }]),
    );
    await save(AnalyticsReport.parse(campus), tx);
    await save(campus, tx);
    await save(
      AnalyticsReport.parse({
        ...sync,
        id: randomUUID(),
        version: "2.2.0",
        scope: "full",
        failed: 2,
      }),
      tx,
    );
    const connector = AnalyticsReport.parse({
      kind: "connector",
      id: randomUUID(),
      school: campus.school,
      connector: "banner_sis",
      version: "2.2.0",
      ok: 2,
      failed: 1,
      reauth: 0,
      network: 1,
      denied: 0,
      http4xx: 0,
      http5xx: 0,
      unreadable: 0,
      other: 0,
    });
    await save(connector, tx);
    await save(connector, tx);
    await save(
      AnalyticsReport.parse({
        kind: "rpc",
        id: randomUUID(),
        area: "materials",
        code: "Invalid",
        version: "2.2.0",
        errors: 4,
      }),
      tx,
    );
    await save(
      AnalyticsReport.parse({
        kind: "tool",
        id: randomUUID(),
        tool: "get_course",
        reason: "input",
        errors: 7,
      }),
      tx,
    );
    await tx`update totals set day=current_date-7 where kind='tool'`;
    assert.ok(!AnalyticsReport.safeParse({ ...connector, school: "unregistered" }).success);
    assert.ok(!AnalyticsReport.safeParse({ ...connector, error: "private" }).success);
    assert.ok(!AnalyticsReport.safeParse({ ...connector, connector: "private" }).success);
    const cohort = { kind: "cohort", id: randomUUID(), age: 0, stages: ["selected"] };
    const impact = {
      kind: "impact",
      id: randomUUID(),
      school: "waterloo",
      events: ["attempt", "failure", "signed", "portalError"],
    };
    const perf = {
      kind: "perf",
      id: randomUUID(),
      version: "2.2.0",
      platform: "linux",
      operation: "startup",
      bucket: "1000",
      ms: 10000,
      samples: 10,
      failed: 0,
    };
    for (const row of [
      cohort,
      cohort,
      impact,
      impact,
      perf,
      perf,
      { ...perf, id: randomUUID(), version: "2.3.0", ms: 15000, bucket: "1500" },
      { kind: "reach", id: randomUUID(), events: ["calendar", "notebooks", "appError"] },
      {
        kind: "coverage",
        school: "waterloo",
        id: randomUUID(),
        version: "2.2.0",
        courses: 3,
        emptyCourses: 0,
        grades: 3,
        emptyGrades: 3,
        timetable: 3,
        emptyTimetable: 1,
      },
      {
        kind: "incident",
        id: randomUUID(),
        version: "2.3.0",
        platform: "linux",
        unclean: 1,
        crashed: 1,
        oom: 1,
      },
    ])
      await save(AnalyticsReport.parse(row), tx);
    await tx`update cohorts set started=current_date-7`;
    await save(AnalyticsReport.parse({ ...cohort, age: 7, stages: ["signed", "synced"] }), tx);
    await tx`update cohorts set started=current_date-8`;
    for (const row of [
      { ...impact, events: ["private"] },
      { ...impact, school: "private" },
      { ...perf, failed: 11 },
      { ...perf, ms: 10001 },
      { ...perf, bucket: "over" },
      { ...perf, bucket: "123abc" },
      { ...cohort, age: 31 },
      { ...cohort, stages: ["private"] },
      { ...cohort, token: "private" },
      { ...cohort, stages: ["signed", "signed"] },
    ])
      assert.equal(AnalyticsReport.safeParse(row).success, false);
    const full = await stats(tx);
    assert.equal(full.cohort.started, 1);
    assert.equal(full.cohort.selected, 1);
    assert.equal(full.cohort.synced, 1);
    assert.deepEqual(
      [...full.retention].map((r) => [r.age, r.returned, r.eligible]),
      [
        [1, 0, 1],
        [7, 1, 1],
        [30, 0, 0],
      ],
    );
    assert.equal(full.engagement.find((r) => r.event === "portalError").installs, 1);
    assert.equal(full.engagement.find((r) => r.event === "signed").unsynced, 1);
    assert.equal(full.schools.find((r) => r.school === campus.school).installs, "1");
    assert.equal(full.metrics.find((r) => r.kind === "connector").week.failed, 1);
    assert.equal(full.metrics.find((r) => r.kind === "tool").week.errors, 0);
    assert.equal(full.metrics.find((r) => r.kind === "tool").values.errors, 7);
    const html = render(
      { ...full, releases: [{ platform: "win32", version: "<script>", installs: "1" }] },
      new Date(),
      [...schools.values()],
      [
        ["<script>bad</script>", 2],
        ["Carleton University", 22],
      ],
    );
    assert.match(html, /Active installs this month<\/dt><dd>1</);
    assert.match(html, /<td>Carleton<\/td>/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /New &amp; Co · Student portal/);
    assert.match(html, /<td>Waterloo<\/td>/);
    assert.match(html, /2 \(40%\)/);
    assert.ok(html.indexOf("App · materials") < html.indexOf("Tool · get_course"));
    assert.match(html, /mean time up 50%/);
    assert.match(html, /≤ 1.5 s/);
    assert.match(html, /2 renderer crashes/);
    assert.match(html, /no grades in all 3/);
    assert.match(html, /&lt;script&gt;bad/);
    assert.doesNotMatch(html, /Carleton University/);
    assert.match(html, /Invalid input/);
    assert.match(html, /Network or timeout/);
    assert.doesNotMatch(html, /<script|undefined|NaN/);
    await tx`insert into directory select date_trunc('month',current_date)-interval '1 month',school,n
      from (values ('carleton',19),('uottawa',29)) as x(school,n)`;
    assert.equal((await stats(tx)).schools.find((r) => r.school === "uottawa").previous, 29);
    const visible = await universities(tx);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].installs, 20);
    assert.equal(AnalyticsReport.safeParse({ ...report, prompt: "excluded" }).success, false);
  });
  console.log(
    "Passed isolated aggregation, duplicate delivery, privacy, publication and page checks.",
  );
} finally {
  await sql.end();
}
