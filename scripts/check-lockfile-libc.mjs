import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Package name without its version -> true when every locked version has a libc field. */
function libcByPackage(lockfile) {
  const packages = lockfile
    .replaceAll("\r\n", "\n")
    .split("\npackages:\n")[1]
    .split("\nsnapshots:\n")[0];
  const result = new Map();
  for (const [, name, fields] of packages.matchAll(/^ {2}'?(@?[^@\n]+)@.*:\n((?: {4}.*\n)+)/gm)) {
    result.set(name, (result.get(name) ?? true) && /^ {4}libc:/m.test(fields));
  }
  return result;
}

const current = libcByPackage(readFileSync("pnpm-lock.yaml", "utf8"));
const base = libcByPackage(
  execFileSync("git", ["show", "origin/main:pnpm-lock.yaml"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
);

const lost = [...base].filter(([name, libc]) => libc && current.get(name) === false);
if (lost.length > 0) {
  console.error(
    `pnpm-lock.yaml lost the libc field of ${lost.length} packages (${lost.map(([name]) => name).join(", ")}). Restore it from main, then run "corepack pnpm install" to use the pinned pnpm.`,
  );
  process.exit(1);
}

const kept = [...current.values()].filter(Boolean).length;
console.log(`pnpm-lock.yaml keeps its libc fields (${kept} packages).`);
