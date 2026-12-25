import { runInNewContext } from "node:vm";
import { it, expect, vi } from "vitest";
import { yorkTableScript } from "./york-timetable.js";
vi.mock("electron", () => ({ BrowserWindow: class {} }));
it("only extracts the course table from York's class schedule application", () => {
  const row = (...values: string[]) => ({ cells: values.map((innerText) => ({ innerText })) });
  const header = row(
    "Course",
    "Term",
    "Dates",
    "Sec",
    "Type",
    "Days",
    "Start Time",
    "Duration",
    "Room",
  );
  const fields = [
    "SC/TEST 1 234 3.00",
    "W",
    "Jan 6, 2031 – Apr 8, 2031",
    "Z",
    "LAB 01",
    "M",
    "10:00",
    "80",
    "",
  ];
  const table = { rows: [header, row(...fields)] };
  const location = {
    origin: "https://w2prod.sis.yorku.ca",
    pathname: "/Apps/WebObjects/cdm.woa/wo/example",
  };
  const document = { querySelectorAll: () => [{ rows: [row("Unrelated details")] }, table] };
  const read = () => runInNewContext(yorkTableScript, { location, document });
  expect(read()).toBe(fields.join("\t"));
  location.origin = "https://passportyork.yorku.ca";
  expect(read()).toBeNull();
  location.origin = "https://w2prod.sis.yorku.ca";
  location.pathname = "/another-app";
  expect(read()).toBeNull();
});
