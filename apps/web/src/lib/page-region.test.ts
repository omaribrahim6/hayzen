import { expect, it } from "vitest";
import { regionLayout, WHOLE_PAGE } from "./page-region";

it("scales a whole page and a tighter crop independently of visible zoom", () => {
  const page = regionLayout(WHOLE_PAGE, 612, 792)!;
  expect(page.height).toBe(1200);
  expect(page.width).toBe(927);
  expect(page.offsetX).toBe(0);
  const box = regionLayout({ x: 0.4, y: 0.2, w: 0.45, h: 0.22 }, 612, 792)!;
  expect(box.width).toBe(1200);
  expect(box.height).toBeLessThan(1200);
  expect(box.offsetX).toBeCloseTo(box.scale * 0.4 * 612);
  const sliver = regionLayout({ x: 0.4, y: 0.3, w: 0.021, h: 0.021 }, 612, 792)!;
  expect(sliver.scale * 792).toBeLessThanOrEqual(6144);
});

it("rejects out-of-page, degenerate, and nonfinite geometry", () => {
  expect(regionLayout({ x: 0.99, y: 0, w: 0.04, h: 1 }, 600, 700)).toBeNull();
  expect(regionLayout({ x: 0, y: 0, w: 0, h: 1 }, 600, 700)).toBeNull();
  expect(regionLayout(WHOLE_PAGE, Number.NaN, 700)).toBeNull();
  expect(regionLayout(WHOLE_PAGE, -1, 700)).toBeNull();
});
