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

export function render({ activity, schools: campuses, releases, metrics, trend }, now, directory) {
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
