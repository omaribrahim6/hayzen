import { listUniversitySummaries } from "../../packages/core/src/universities.js";

const schools = listUniversitySummaries().map(({ id, name, shortName }) => ({
  id,
  name,
  shortName,
}));
process.stdout.write(JSON.stringify(schools));
