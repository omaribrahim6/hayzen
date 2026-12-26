import { readFileSync, renameSync, writeFileSync } from "node:fs";

const file = "/app/counts/requests.json";
const day = 86400000;

function recent(path, now) {
  try {
    const first = new Date(now - 29 * day).toISOString().slice(0, 10);
    return JSON.parse(readFileSync(path, "utf8")).filter((r) => r.day >= first);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

export function updateDemand(school, path = file, now = Date.now()) {
  const rows = recent(path, now);
  const date = new Date(now).toISOString().slice(0, 10);
  const name = school?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
  if (name && /^[\p{L}\p{M} &'’.-]{2,100}$/u.test(name) && !/\.\p{L}{2,}/u.test(name)) {
    const row = rows.find((r) => r.day === date && r.name === name);
    if (row) row.requests++;
    else if (rows.length < 4000) rows.push({ day: date, name, requests: 1 });
  }
  writeFileSync(path + ".new", JSON.stringify(rows), { mode: 0o600 });
  renameSync(path + ".new", path);
}

export function demand(path = file, now = Date.now()) {
  const counts = new Map();
  for (const { name, requests } of recent(path, now))
    counts.set(name, (counts.get(name) ?? 0) + requests);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(JSON.stringify(demand()));
