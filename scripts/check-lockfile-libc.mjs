import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const LIBC_FIELD = /^[ \t]+libc:/gm;
const countLibc = (text) => (text.match(LIBC_FIELD) ?? []).length;

const current = countLibc(readFileSync("pnpm-lock.yaml", "utf8"));
let base;

try {
  base = countLibc(
    execFileSync("git", ["show", "origin/main:pnpm-lock.yaml"], { encoding: "utf8" }),
  );
} catch {
  console.error("Could not read origin/main:pnpm-lock.yaml. Fetch origin main first.");
  process.exit(1);
}

if (current < base) {
  console.error(
    `pnpm-lock.yaml lost libc: fields (${current} < ${base} on origin/main); regenerate it with the pinned pnpm (corepack), not pnpm 10.15.`,
  );
  process.exit(1);
}

console.log(`pnpm-lock.yaml keeps libc: fields (${current} >= ${base} on origin/main).`);
