const providers = {
  chatgpt_oauth: "ChatGPT sign-in",
  claude_cli: "Claude CLI",
  agy_cli: "Antigravity CLI",
  codex_cli: "Codex CLI",
  ollama: "Ollama",
  openai_compat: "OpenAI-compatible",
  anthropic: "Anthropic API",
  gemini: "Gemini API",
};
const platforms = { win32: "Windows", darwin: "macOS", linux: "Linux", other: "Other" };
const scopes = { full: "Full sync", lms: "Coursework", background: "Background refresh" };
const toolReasons = {
  input: "Invalid input",
  result: "Error result",
  execution: "Execution failed",
};
const failureReasons = {
  network: "Network or timeout",
  denied: "Access denied",
  http4xx: "HTTP 4xx",
  http5xx: "HTTP 5xx",
  unreadable: "Could not read page",
  other: "Other failure",
};
const connectors = {
  brightspace: "Coursework",
  banner_sis: "Student portal",
  uachieve_audit: "Degree audit",
  western_exams: "Exam schedule",
};
const dayMs = 86400000;

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const text = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);
const number = (n) =>
  Number(n).toLocaleString("en-CA", {
    notation: n >= 10000 ? "compact" : "standard",
    maximumFractionDigits: n >= 10000 ? 1 : 0,
  });
const average = (sum, samples, show) => (samples ? show(sum / samples) : "–");
const time = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const dayLabel = (date) =>
  date.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });

const count = (n) => (Number(n) ? number(n) : `<span class="quiet">0</span>`);
const bad = (n, of) =>
  Number(n)
    ? `<span class="bad">${number(n)}${of ? ` (${Math.round((100 * n) / of)}%)` : ""}</span>`
    : count(0);

function table(heads, rows, empty) {
  if (!rows.length) return `<p class="quiet">${empty}</p>`;
  const cell = (tag, value, i) => `<${tag}${i ? ' class="n"' : ""}>${value}</${tag}>`;
  return `<div class="scroll"><table><thead><tr>${heads.map((h, i) => cell("th", h, i)).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((v, i) => cell("td", v, i)).join("")}</tr>`).join("\n")}</tbody></table></div>`;
}

function chart(trend, now) {
  if (!trend.length) return `<p class="quiet">No reports yet.</p>`;
  const active = new Map(trend.map((r) => [r.day, Number(r.active)]));
  const today = Date.parse(now.toISOString().slice(0, 10));
  const first = Math.max(Date.parse(trend.at(-1).day), today - 29 * dayMs);
  const days = [];
  for (let at = first; at <= today; at += dayMs) {
    const date = new Date(at);
    days.push({
      label: dayLabel(date),
      n: active.get(date.toISOString().slice(0, 10)) ?? 0,
      tick: ((today - at) / dayMs) % 7 === 0,
    });
  }
  const peak = Math.max(1, ...days.map((d) => d.n));
  const unit = 10 ** Math.floor(Math.log10(peak));
  const top = [1, 2, 5, 10].map((m) => m * unit).find((n) => n >= peak);
  const columns = days
    .map(
      (d) => `<div class="day"><i style="height:${(100 * d.n) / top}%"></i>
<span class="tip">${d.label}: ${number(d.n)} active</span>${d.tick ? `<span class="tick">${d.label}</span>` : ""}</div>`,
    )
    .join("");
  return `<div class="chart" aria-hidden="true"><div class="axis"><span>${number(top)}</span><span>0</span></div><div class="plot">${columns}</div></div>
<details class="daily"><summary>Daily numbers</summary>${table(
    ["Day", "Active"],
    days.toReversed().map((d) => [d.label, count(d.n)]),
  )}</details>`;
}

function issues(metrics, name) {
  const rows = [];
  for (const { kind, dimensions: d, values: v, week, last_issue } of metrics) {
    const add = (label, detail, field, total) => {
      if (!v[field]) return;
      rows.push({
        recent: week?.[field],
        n: v[field],
        cells: [
          text(label),
          text(detail),
          week ? bad(week[field] ?? 0) : "–",
          bad(v[field], total),
          text(last_issue?.[field] ?? "–"),
        ],
      });
    };
    const version = d.version ?? "Unknown version";
    if (kind === "connector" || kind === "sync") {
      const component =
        kind === "connector" ? connectors[d.connector] : (scopes[d.scope] ?? "Sync");
      const total = v.ok + v.failed + v.reauth;
      const label = name(d.school) + " · " + component;
      if (kind === "connector") {
        for (const [field, reason] of Object.entries(failureReasons))
          add(label, version + " · " + reason, field, total);
      } else add(label, version + " · Failed", "failed", total);
      add(label, version + " · Sign-in needed", "reauth", total);
    } else if (kind === "rpc") {
      add("App · " + d.area, version + " · " + d.code, "errors");
    } else if (kind === "tool") {
      add("Tool · " + d.tool, toolReasons[d.reason], "errors");
    } else if (kind === "ai") {
      const label =
        (providers[d.provider] ?? d.provider) +
        " · " +
        (d.model === "custom" ? "Unlisted" : d.model) +
        (d.effort === "default" ? "" : " · " + d.effort);
      add(label, "Failed turns", "failures", v.turns);
      add(label, "Tool errors", "toolErrors", v.tools);
    }
  }
  rows.sort((a, b) => (b.recent ?? 0) - (a.recent ?? 0) || b.n - a.n);
  return table(
    ["Where", "Problem", "7 days", "30 days", "Last seen"],
    rows.map((r) => r.cells),
    "No failures or sign-in requests reported.",
  );
}

const rate = (n, total) =>
  Number(total) ? `${number(n)} / ${number(total)} (${Math.round((n * 100) / total)}%)` : "–";
const operations = { startup: "Startup", sync: "Sync", turn: "AI turn", firstText: "First text" };
const features = {
  today: "Today",
  calendar: "Calendar",
  simulator: "Grade simulator",
  flashcards: "Flashcards",
  notebooks: "Notebooks",
  ai: "AI",
  companion: "Companion",
};

function performanceRows(metrics, flag) {
  const groups = new Map();
  for (const { kind, dimensions: d, values: v } of metrics) {
    if (kind !== "perf" && kind !== "incident") continue;
    const operation = d.operation ?? "startup";
    const key = [d.platform, operation, d.version].join("/");
    const row = groups.get(key) ?? {
      operation,
      version: d.version,
      platform: d.platform,
      samples: 0,
      ms: 0,
      failed: 0,
      buckets: [],
      unclean: 0,
      crashed: 0,
      oom: 0,
    };
    if (kind === "perf") {
      row.samples += v.samples;
      row.ms += v.ms;
      row.failed += v.failed;
      row.buckets.push([d.bucket === "over" ? Infinity : Number(d.bucket), v.samples]);
    } else {
      row.crashed += v.crashed;
      row.oom += v.oom;
      row.unclean += v.unclean;
    }
    groups.set(key, row);
  }
  const rows = [...groups.values()].sort(
    (a, b) =>
      a.platform.localeCompare(b.platform) ||
      a.operation.localeCompare(b.operation) ||
      a.version.localeCompare(b.version, "en", { numeric: true }),
  );
  const latest = new Map();
  const perf = [],
    incidents = [];
  for (const row of rows) {
    const { version, operation, platform, samples, ms, failed, buckets, unclean, crashed, oom } =
      row;
    const label = `${platforms[platform]} · ${version}`;
    const group = [platform, operation, version.split("-")[1]?.split(".")[0] ?? "stable"].join("/");
    const previous = latest.get(group);
    const changes = [];
    if (samples >= 10) {
      if (previous) {
        const base = previous.ms / previous.samples;
        const change = base ? Math.round((ms / samples / base - 1) * 100) : 0;
        const points = Math.round((failed / samples - previous.failed / previous.samples) * 100);
        if (change >= 25) changes.push(`mean time up ${change}%`);
        if (points >= 10) changes.push(`failure rate up ${points} points`);
        if (changes.length)
          flag(
            samples,
            `${operations[operation]} on ${label} vs ${previous.version}, ${changes.join(", ")}.`,
          );
      }
      latest.set(group, row);
    }
    if (operation === "startup") {
      incidents.push([text(label), count(samples), bad(crashed), bad(oom), bad(unclean)]);
      if (crashed + oom)
        flag(
          crashed + oom,
          `${label} reported ${crashed + oom} renderer crashes, including ${oom} out of memory.`,
        );
    }
    if (!samples) continue;
    buckets.sort((a, b) => a[0] - b[0]);
    function percentile(p) {
      let rest = Math.ceil(samples * p);
      for (const [limit, n] of buckets) {
        rest -= n;
        if (rest <= 0) return Number.isFinite(limit) ? "≤ " + time(limit) : "&gt; 120 s";
      }
      return "–";
    }
    perf.push([
      text(label),
      operations[operation],
      count(samples),
      average(ms, samples, time),
      percentile(0.5),
      percentile(0.95),
      percentile(0.99),
      operation === "sync" || operation === "turn" ? bad(failed, samples) : "–",
      previous && samples >= 10
        ? text((changes.join(", ") || "Below thresholds") + " vs " + previous.version)
        : "–",
    ]);
  }
  return `<h2>Release health <small>last 30 days</small></h2>
  <p>Compare builds on the same OS and release channel with at least 10 observations each. Flags start at a 25% slower mean or a 10 percentage point rise in failures. Percentiles show bucket ceilings. Small samples and different workloads can skew comparisons.</p>
  ${table(["OS and version", "Operation", "Samples", "Mean", "p50", "p95", "p99", "Failed", "Change"], perf.reverse(), "No timing distributions reported.")}
  <h2>Crashes and exits <small>last 30 days</small></h2>
  <p>Unclean exits are detected on the next launch and can include a forced quit or loss of power. They are not confirmed crashes.</p>
  ${table(["OS and version", "Launches", "Other renderer crashes", "Out of memory", "Unclean exits"], incidents.reverse(), "No launch diagnostics reported.")}`;
}

function adoption(engagement, cohort, retention, activity) {
  const reach = new Map(engagement.filter((r) => !r.school).map((r) => [r.event, r.installs]));
  return `<h2>Setup milestones <small>first opted in within 30 days</small></h2>
  <p>Each column counts installs that reached that step since opting in. A student can use AI before connecting a school. Existing users can skip setup steps.</p>
  ${table(["Opted in", "Selected a school", "Signed in", "Successful sync", "AI answer"], cohort?.started ? [[count(cohort.started), ...["selected", "signed", "synced", "answered"].map((k) => rate(cohort[k], cohort.started))]] : [], "No new participating installs.")}
  <h2>Return visits</h2><p>Activity on the exact UTC day after opt-in. Only return dates in the last 30 completed days are eligible.</p>
  ${table(
    ["After opt-in", "Eligible installs", "Returned"],
    retention.map((r) => ["Day " + number(r.age), count(r.eligible), rate(r.returned, r.eligible)]),
    "No eligible cohorts.",
  )}
  <h2>Feature use <small>this month</small></h2>
  <p>Page visits, simulator changes, AI turns, companion activity, flashcard creation or review, and notebook creation or edits. Older releases only reported companion activity.</p>
  ${table(
    ["Feature", "Reporting installs", "Share of active installs"],
    Object.entries(features).map(([key, label]) => {
      const n = key === "companion" ? activity.companion : (reach.get(key) ?? 0);
      return [label, count(n), rate(n, activity.month)];
    }),
    "No feature reports.",
  )}
  <h2>Installs affected <small>this month</small></h2>
  <p>Only builds with expanded reporting count affected installs. A zero can mean no reports yet.</p>
  ${table(["App requests", "AI turns", "Tools", "Renderer crashes"], [[count(reach.get("appError") ?? 0), count(reach.get("aiError") ?? 0), count(reach.get("toolError") ?? 0), count(reach.get("rendererCrash") ?? 0)]])}`;
}

function diagnostics(engagement, metrics, name, flag) {
  const campuses = new Map();
  for (const r of engagement) {
    if (!r.school) continue;
    if (!campuses.has(r.school)) campuses.set(r.school, new Map());
    campuses.get(r.school).set(r.event, r);
  }
  const impact = [];
  for (const [id, events] of campuses) {
    const n = (key) => events.get(key)?.installs ?? 0;
    const stalled = events.get("signed")?.unsynced ?? 0;
    if (stalled)
      flag(
        stalled,
        `${name(id)} had ${stalled} sign-ins without a successful sync reported this month, counted by install.`,
      );
    for (const [key, label] of [
      ["lmsError", "coursework"],
      ["portalError", "student portal"],
      ["auditError", "degree audit"],
      ["examError", "exam schedule"],
    ]) {
      if (n(key))
        flag(
          n(key),
          `${name(id)} ${label} errors affected ${n(key)} of ${n("attempt")} installs that attempted sync this month.`,
        );
    }
    impact.push([
      text(name(id)),
      count(n("attempt")),
      count(n("signed")),
      bad(stalled),
      bad(n("failure")),
      count(n("reauth")),
      ...["lmsError", "portalError", "auditError", "examError"].map((key) => bad(n(key))),
    ]);
  }
  const coverage = [];
  for (const { kind, dimensions: d, values: v, week } of metrics) {
    if (kind === "coverage") {
      const label = name(d.school) + " · " + d.version;
      const cells = [text(label)];
      for (const [key, field] of [
        ["courses", "emptyCourses"],
        ["timetable", "emptyTimetable"],
        ["grades", "emptyGrades"],
      ]) {
        cells.push(rate(v[field], v[key]));
        if (v[key] >= 3 && v[field] === v[key])
          flag(v[key], `${label} returned no ${key} in all ${v[key]} checked syncs over 30 days.`);
      }
      coverage.push(cells);
    }
    if (kind === "ai" && week?.turns >= 2 && week.failures === week.turns)
      flag(
        week.failures,
        `${providers[d.provider]} · ${d.model} failed on all ${week.turns} turns at ${d.effort} effort in the last week.`,
      );
    if (
      kind === "sync" &&
      week?.failed >= 2 &&
      week.failed >= (week.ok + week.failed + week.reauth) / 4
    )
      flag(
        week.failed,
        `${name(d.school)} · ${scopes[d.scope] ?? "Sync"} · ${d.version ?? "Unknown version"} failed on ${week.failed} of ${week.ok + week.failed + week.reauth} attempts in the last week.`,
      );
  }
  return `<h2>Sync impact <small>distinct reporting installs this month</small></h2>
  <p>Repeated errors count once per install in each column. Sign-ins without a reported successful sync may include incomplete setup or a dropped report.</p>
  ${table(["University", "Attempted", "Signed in", "Signed in, no sync", "Failed", "Reauth", "Coursework", "Portal", "Audit", "Exams"], impact, "No installation-level sync reports.")}
  <h2>Empty results <small>last 30 days</small></h2>
  <p>Empty results out of successful checks for supported connectors. An empty term or unreleased grades can be normal.</p>
  ${table(["University and version", "No courses", "No timetable", "No official grade records"], coverage, "No completeness checks reported.")}`;
}

export function render(
  {
    activity,
    schools: campuses,
    releases,
    metrics,
    trend,
    engagement = [],
    cohort,
    retention = [],
  },
  now,
  directory,
  demand = null,
) {
  const of = (kind) => metrics.filter((m) => m.kind === kind);
  const ai = of("ai").toSorted((a, b) => b.values.turns - a.values.turns);
  const runtime = of("runtime")[0]?.values;
  const names = new Map(directory.map((u) => [u.id, u.shortName]));
  const name = (id) => names.get(id) ?? id;
  const synced = new Map(campuses.map((c) => [c.school, c]));
  const syncs = new Map();
  for (const {
    dimensions: { school },
    values: v,
  } of of("sync")) {
    const row = syncs.get(school) ?? { ok: 0, failed: 0, reauth: 0, ms: 0 };
    for (const key of Object.keys(row)) row[key] += v[key];
    syncs.set(school, row);
  }
  const ids = [...new Set([...names.keys(), ...synced.keys(), ...syncs.keys()])];
  const installs = (id) => Number(synced.get(id)?.installs ?? 0);
  ids.sort(
    (a, b) =>
      installs(b) - installs(a) ||
      (syncs.get(b)?.failed ?? 0) - (syncs.get(a)?.failed ?? 0) ||
      name(a).localeCompare(name(b)),
  );
  const breakdown = [...of("connector"), ...of("sync")].sort(
    (a, b) =>
      name(a.dimensions.school).localeCompare(name(b.dimensions.school)) ||
      b.values.failed - a.values.failed,
  );
  const notices = [];
  const flag = (count, message) => notices.push({ count, message });
  const diagnosticsHtml = diagnostics(engagement, metrics, name, flag);
  const performanceHtml = performanceRows(metrics, flag);
  for (const c of campuses) {
    if (Number(c.previous) > 0 && Number(c.installs) > Number(c.previous))
      flag(
        c.installs - c.previous,
        `${name(c.school)} has ${c.installs - c.previous} more reporting installs than last month’s total.`,
      );
  }
  notices.sort((a, b) => b.count - a.count);
  const supported = new Set(
    directory.flatMap((u) => [u.id, u.name, u.shortName].map((v) => v.toLowerCase())),
  );
  const requests = (demand ?? []).filter(([label]) => !supported.has(label.toLowerCase()));
  const figures = [
    ["Today", activity.today],
    ["Last 7 days", activity.week],
    ["Came back another day", activity.returning],
    ["Paired an iPad or phone", activity.companion],
  ];

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hayzen usage</title>
<style>
:root{color-scheme:light dark;--page:#fff;--ink:#111;--quiet:#666;--line:#e2e2e2;--base:#c2c2c2;--bad:#dc3c3d}
@media(prefers-color-scheme:dark){:root{--page:#0c0c0c;--ink:#f2f2f2;--quiet:#9a9a9a;--line:#2a2a2a;--base:#474747}}
*{box-sizing:border-box}
body{background:var(--page);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:72rem;margin:0 auto;padding:3rem 1.5rem 5rem}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:.25rem 1rem}
h1{font-size:1.25rem;margin:0}
h2{font-size:1rem;margin:3rem 0 .75rem}
h2 small{font-size:.875rem;font-weight:400;color:var(--quiet);margin-left:.4rem}
p{margin:.5rem 0;max-width:55rem}
.quiet{color:var(--quiet)}
.figures{display:flex;flex-wrap:wrap;align-items:flex-end;gap:1.25rem 2.5rem;margin:2rem 0 0}
.figures div{display:flex;flex-direction:column-reverse}
dt{color:var(--quiet);font-size:.875rem}
dd{margin:0;font-size:1.5rem;font-weight:600;line-height:1.25}
.figures div:first-child dd{font-size:3.5rem;line-height:1}
.chart{display:flex;gap:.6rem;height:10rem;margin:1rem 0 2.25rem}
.axis{display:flex;flex-direction:column;justify-content:space-between;color:var(--quiet);font-size:.8rem;line-height:1;text-align:right;font-variant-numeric:tabular-nums}
.plot{flex:1;display:flex;border-top:1px solid var(--line);border-bottom:1px solid var(--base)}
.day{position:relative;flex:1;display:flex;align-items:flex-end;justify-content:center;padding:0 1px}
.day i{width:100%;max-width:24px;background:var(--ink);border-radius:4px 4px 0 0}
.day:hover i{opacity:.7}
.tick{position:absolute;top:calc(100% + .4rem);color:var(--quiet);font-size:.8rem;white-space:nowrap}
.tip{display:none;position:absolute;z-index:1;bottom:calc(100% + .3rem);background:var(--ink);color:var(--page);font-size:.8rem;padding:.2rem .5rem;border-radius:4px;white-space:nowrap}
.day:hover .tip{display:block}
.day:last-child .tip{right:0}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th{font-size:.8rem;font-weight:400;color:var(--quiet);text-align:left;vertical-align:bottom}
th,td{padding:.55rem 1.25rem .55rem 0;border-bottom:1px solid var(--line)}
th:last-child,td:last-child{padding-right:0}
.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td small{display:block;color:var(--quiet);font-size:.8rem}
.bad{font-weight:600}
.bad::before{content:"";display:inline-block;width:.5rem;height:.5rem;margin-right:.4rem;border-radius:50%;background:var(--bad)}
summary{cursor:pointer;color:var(--quiet);font-size:.875rem}
details{margin-top:1rem}
details[open] summary{margin-bottom:.6rem}
details.daily table{max-width:16rem}
td:first-child{min-width:9rem}
td{font-size:.9rem}
.issues{max-height:21rem;overflow:auto}
.issues th{position:sticky;top:0;background:var(--page);z-index:1}
.issues .scroll{overflow:visible}
.issues td:nth-child(2),.issues th:nth-child(2){text-align:left}
h2+p,.note{font-size:.875rem;color:var(--quiet);margin-bottom:1rem}
strong{font-weight:600}
</style>
<header><h1>Hayzen usage</h1><span class="quiet">${now.toISOString().slice(0, 16).replace("T", " ")} UTC</span></header>
<dl class="figures">
<div><dt>Active installs this month</dt><dd>${number(activity.month)}</dd></div>
${figures.map(([label, n]) => `<div><dt>${label}</dt><dd>${number(n)}</dd></div>`).join("\n")}
</dl>

<p class="note">Only installations sharing usage are counted. The weekly install count resets at the start of each UTC month.</p>

<h2>Needs attention</h2>
<p class="note">Ordered by the number of installs, events or timing samples behind each finding. Counts can overlap.</p>
${
  notices.length
    ? `<ul>${notices
        .slice(0, 8)
        .map((n) => "<li>" + text(n.message) + "</li>")
        .join("")}</ul>`
    : '<p class="quiet">No patterns crossed the alert thresholds in the reports received.</p>'
}
${
  notices.length > 8
    ? `<details><summary>${notices.length - 8} more findings</summary><ul>${notices
        .slice(8)
        .map((n) => "<li>" + text(n.message) + "</li>")
        .join("")}</ul></details>`
    : ""
}
<h2>Reported problems <small>most frequent in the last 7 days</small></h2>
<p>One sync can appear under the university, a connector and an app error. Tool errors also appear under the model. Counts overlap.</p>
<div class="issues">${issues(metrics, name)}</div>

<h2>Universities <small>${ids.filter((id) => installs(id) > 0).length} with reporting installs this month</small></h2>
<p>Each install counts once per university after a successful real sync. A student can use more than one device. Zero means no reports received. Sync attempts cover the last 30 days.</p>
${table(
  [
    "University",
    "This month",
    "Last month",
    "Attempts",
    "Synced",
    "Failed",
    "Sign-in needed",
    "Avg. time",
  ],
  ids.map((id) => {
    const v = syncs.get(id) ?? { ok: 0, failed: 0, reauth: 0, ms: 0 };
    const tries = v.ok + v.failed + v.reauth;
    return [
      text(name(id)),
      "<strong>" + count(installs(id)) + "</strong>",
      count(synced.get(id)?.previous ?? 0),
      count(tries),
      count(v.ok),
      bad(v.failed, tries),
      count(v.reauth),
      average(v.ms, tries, time),
    ];
  }),
  "No universities registered.",
)}
<details><summary>Sync results by version and connector</summary>
<p class="note">Each sync can update several connectors. Older releases only reported the combined result.</p>
${table(
  ["University", "Version", "Sync or connector", "Attempts", "Synced", "Failed", "Sign-in needed"],
  breakdown.map(({ kind, dimensions: d, values: v }) => {
    const tries = v.ok + v.failed + v.reauth;
    return [
      text(name(d.school)),
      text(d.version ?? "Unknown"),
      text(kind === "sync" ? (scopes[d.scope] ?? "Sync") : connectors[d.connector]),
      count(tries),
      count(v.ok),
      bad(v.failed, tries),
      count(v.reauth),
    ];
  }),
  "No syncs reported.",
)}
</details>
${diagnosticsHtml}
<h2>University requests <small>last 30 days</small></h2>
<p>Optional website submissions grouped by the school name entered. Exact matches for supported schools are excluded. Aliases and repeated requests can affect totals.</p>
${table(
  ["Requested school", "Requests"],
  requests.map(([label, n]) => [text(label), count(n)]),
  demand ? "No eligible requests." : "The feedback relay did not supply request totals.",
)}
${adoption(engagement, cohort, retention, activity)}
<h2>Active installs per day</h2>
${chart(trend, now)}

<h2>AI <small>last 30 days</small></h2>
${table(
  [
    "Model",
    "Turns",
    "Failed",
    "Stopped",
    "Tool calls",
    "Tool errors",
    "First text",
    "Whole turn",
    "Tokens in / turn",
    "Tokens out / turn",
  ],
  ai.map(({ dimensions: d, values: v }) => [
    `${d.model === "custom" ? "Unlisted model" : text(d.model)}<small>${text(providers[d.provider] ?? d.provider)}${d.effort === "default" ? "" : `, ${text(d.effort)} effort`}</small>`,
    count(v.turns),
    bad(v.failures, v.turns),
    count(v.stopped),
    count(v.tools),
    bad(v.toolErrors, v.tools),
    average(v.firstMs, v.firstCount, time),
    average(v.ms, v.turns, time),
    average(v.input, v.inputs, number),
    average(v.output, v.outputs, number),
  ]),
  "No AI turns reported.",
)}
${ai.some((m) => m.dimensions.model === "custom") ? `<p class="quiet">Custom and unrecognized model names stay on the device.</p>` : ""}

<details${ai.some((m) => m.values.failures) ? " open" : ""}><summary>AI failure reasons and usage</summary>
${table(
  [
    "Model",
    "Rate limited",
    "Access denied",
    "Provider 5xx",
    "No answer",
    "Other / unknown",
    "Sessions",
    "Conversations",
  ],
  ai.map(({ dimensions: d, values: v }) => [
    `${text(d.model === "custom" ? "Unlisted model" : d.model)}<small>${text(providers[d.provider] ?? d.provider)} · ${text(d.effort)}</small>`,
    bad(v.limits),
    bad(v.auth),
    bad(v.upstream),
    bad(v.empty),
    bad(Math.max(0, v.failures - v.limits - (v.auth ?? 0) - (v.upstream ?? 0) - (v.empty ?? 0))),
    count(v.sessions),
    count(v.conversations),
  ]),
  "No AI turns reported.",
)}
</details>

${performanceHtml}
<h2>Versions in use today</h2>
${table(
  ["Version", "Platform", "Installs"],
  releases.map((r) => [
    text(r.version),
    text(platforms[r.platform] ?? r.platform),
    count(r.installs),
  ]),
  "Nobody has opened Hayzen today.",
)}

<h2>App health <small>last 30 days</small></h2>
${
  runtime
    ? table(
        ["Launches", "Average startup", "Average memory", "Failed app requests"],
        [
          [
            count(runtime.samples ?? 0),
            average(runtime.startupMs, runtime.samples, time),
            average(runtime.rssMiB, runtime.samples, (n) => `${Math.round(n)} MiB`),
            bad(runtime.errors),
          ],
        ],
      )
    : `<p class="quiet">No launches reported.</p>`
}
</html>
`;
}
