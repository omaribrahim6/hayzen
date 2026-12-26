import { readFileSync } from "node:fs";
import { z } from "zod";
import { reportsForSchools } from "./telemetry.ts";

const directory = z
  .array(
    z.strictObject({
      id: z
        .string()
        .max(64)
        .regex(/^[a-z0-9-]+$/),
      name: z.string().min(1).max(160),
      shortName: z.string().min(1).max(80),
    }),
  )
  .min(1)
  .max(2000);

export const schools = new Map();
export const AnalyticsReport = reportsForSchools(schools);

const bundled = directory.parse(
  JSON.parse(readFileSync(new URL("./schools.json", import.meta.url), "utf8")),
);
function update(latest) {
  schools.clear();
  for (const school of [...bundled, ...latest]) schools.set(school.id, school);
}
update([]);

export async function refreshSchools(get = fetch) {
  try {
    const res = await get("http://hayzen/universities.json", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok || !res.body) throw new Error();
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 1024 * 1024) throw new Error();
      chunks.push(chunk);
    }
    update(directory.parse(JSON.parse(Buffer.concat(chunks).toString())));
  } catch {
    console.error("University directory refresh failed. Keeping the last valid list.");
  }
}
