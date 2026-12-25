import { describe, expect, it } from "vitest";
import { simplifyInkPoints } from "./ink.js";

describe("Apple Pencil ink geometry helpers", () => {
  it("simplifies collinear 120Hz points drastically while preserving corners", () => {
    const denseLine: Array<[number, number]> = [];
    for (let i = 0; i <= 50; i++) denseLine.push([i / 100, 0.2]);
    for (let i = 1; i <= 50; i++) denseLine.push([0.5, 0.2 + i / 100]);

    const simplified = simplifyInkPoints(denseLine, 0.001);
    expect(simplified.length).toBeLessThan(8);
    expect(simplified[0]).toEqual([0, 0.2]);
    expect(simplified[simplified.length - 1]).toEqual([0.5, 0.7]);
  });
});
