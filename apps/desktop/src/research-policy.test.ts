import { it, expect } from "vitest";
import { allowedPage, searchUrl } from "./research-policy.js";
it("isolates university pages and research destinations", () => {
  const campus = "https://campus.example.org";
  expect(allowedPage(campus + "/course", false, campus)).toBe(true);
  expect(allowedPage(campus + "/logout", false, campus)).toBe(false);
  expect(allowedPage(searchUrl("a & b", true), false, campus)).toBe(false);
  expect(allowedPage(searchUrl("a & b", true), true)).toBe(true);
  expect(new URL(searchUrl("a & b")).searchParams.get("q")).toBe("a & b");
  for (const url of ["https://youtube.com.example.org", campus, "https://localhost", "https://user@youtube.com", "http://127.0.0.1", "file:///tmp", "app://hayzen", "javascript:1"]) {
    expect(allowedPage(url, true)).toBe(false);
  }
});
