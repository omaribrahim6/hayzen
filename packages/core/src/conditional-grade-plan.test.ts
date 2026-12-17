import { describe, expect, it } from "vitest";
import { GradePlanSchema } from "@hayzen/contracts";
import { evaluateGradePlan, solveGradePlanItem } from "./grade-plan.js";

const component = (name: string, weight: number) => ({ name, weight, items: [{ title: name }] });
const components = [component("Midterm", 40), component("Final", 60)];
const replacement = {
  name: "Final replaces midterm",
  weights: [
    { component: "Midterm", weight: 0 },
    { component: "Final", weight: 100 },
  ],
};
const plan = GradePlanSchema.parse({ components, alternatives: [replacement] });
describe("conditional syllabus plans", () => {
  it("chooses the best complete scheme, not the best weight for each assessment", () => {
    expect(evaluateGradePlan(plan, [], 85, { Midterm: 100, Final: 50 })).toMatchObject({
      winningSchemes: { atLow: "Base" },
      simulation: { projectedFinal: 70 },
    });
    expect(evaluateGradePlan(plan, [], 85, { Midterm: 20, Final: 90 })).toMatchObject({
      winningSchemes: { atHigh: replacement.name },
      simulation: { projectedFinal: 90 },
    });
    expect(evaluateGradePlan(plan, [], 85, { Midterm: 80, Final: 80 }).winningSchemes.atLow).toBe(
      "Base",
    );
  });
  it("returns exact conditional bounds, keeps missing scores unknown, and credits only actual point swing", () => {
    const { projection, bounds } = solveGradePlanItem(plan, [], 85, "Final");
    expect(bounds).toEqual({
      solveFor: "Final",
      other: ["Midterm"],
      otherAtZero: { achievable: true, needed: 85 },
      otherAtFull: { achievable: true, needed: 75 },
    });
    expect(projection.simulation.projectedFinal).toBeNull();
    const known = solveGradePlanItem(plan, [], 85, "Final", { Midterm: 90 });
    expect(known.bounds.otherAtZero.needed).toBe(81.67);
    expect(known.projection.marginalPoints?.Final).toBe(64);
    expect(evaluateGradePlan(plan, [], 85, { Midterm: 90, Final: 81.66 }).attainable).toBe(false);
    expect(evaluateGradePlan(plan, [], 85, { Midterm: 90, Final: 81.67 }).attainable).toBe(true);
  });
  it("compares its hundredth-point answer against an exhaustive independent formula", () => {
    for (const midterm of [0, 37.5, 63, 100]) {
      for (const target of [0, 50, 67.25, 85, 100]) {
        let expected = 101;
        for (let bp = 0; bp <= 10000; bp++) {
          const final = bp / 100;
          if (Math.max(0.4 * midterm + 0.6 * final, final) + 1e-9 >= target) {
            expected = final;
            break;
          }
        }
        expect(
          evaluateGradePlan(plan, [], target, { Midterm: midterm }).simulation.requiredOnOpen,
        ).toBe(expected);
      }
    }
  });
  it("counts every eligible passing lab before best-of, separately from the points cap", () => {
    const p = GradePlanSchema.parse({
      components: [
        {
          name: "Labs",
          weight: 20,
          keepBest: 2,
          capPoints: 16,
          passCount: { atLeast: 2, score: 60 },
          items: [
            { title: "L1", points: 12 },
            { title: "L2", points: 12 },
            { title: "L3", points: 12 },
          ],
        },
        component("Final", 80),
      ],
    });
    expect(evaluateGradePlan(p, [], 70, { L1: 100, L2: 50, Final: 100 })).toMatchObject({
      simulation: { requiredOnOpen: 60 },
      componentPoints: { Labs: 16 },
      marginalPoints: { L3: 0 },
    });
    expect(evaluateGradePlan(p, [], 70, { L1: 100, L2: 50, L3: 59.99, Final: 100 })).toMatchObject({
      attainable: false,
      examBlocked: true,
      failedPassCountsAtBest: [{ component: "Labs", passing: 1 }],
    });
  });
  it("preserves independent base-point minimums even when an alternative assigns zero weight", () => {
    const p = GradePlanSchema.parse({
      ...plan,
      minimums: [{ components: ["Midterm"], points: 20 }],
    });
    expect(evaluateGradePlan(p, [], 50, { Midterm: 45, Final: 100 })).toMatchObject({
      simulation: { projectedFinal: 100 },
      attainable: false,
      examBlocked: true,
    });
  });
  it("charges uncovered days only, clamps at zero and rejects double spending", () => {
    const p = GradePlanSchema.parse({
      components,
      latePolicy: { components: ["Midterm", "Final"], graceDays: 2, penaltyPerDay: 10 },
    });
    const late = [
      { title: "Midterm", daysLate: 4, graceDays: 1 },
      { title: "Final", daysLate: 2, graceDays: 1 },
    ];
    const r = evaluateGradePlan(p, [], 60, { Midterm: 5 }, late);
    expect(r.simulation).toMatchObject({ maximumPossible: 54, requiredOnOpen: 101 });
    expect(() => evaluateGradePlan(p, [], 50, {}, [...late, { ...late[0]! }])).toThrow(/distinct/);
    expect(() =>
      evaluateGradePlan(p, [], 50, {}, [late[0]!, { ...late[1]!, graceDays: 2 }]),
    ).toThrow(/shared/);
    expect(() =>
      evaluateGradePlan(p, [], 50, {}, [{ title: "ghost", daysLate: 1, graceDays: 1 }]),
    ).toThrow(/unknown/);
    expect(() =>
      evaluateGradePlan(
        p,
        [{ id: "a", title: "Final", score: 80, state: "graded" } as never],
        50,
        {},
        [late[1]!],
      ),
    ).toThrow(/ungraded/);
  });

  it("matches actual finite differences of the capped best-of course under every alternative", () => {
    const p = GradePlanSchema.parse({
      components: [
        {
          name: "Labs",
          weight: 40,
          capPoints: 35,
          keepBest: 2,
          items: [
            { title: "A", points: 21 },
            { title: "B", points: 19 },
            { title: "C", points: 16 },
          ],
        },
        component("Final", 60),
      ],
      alternatives: [
        {
          name: "Replacement",
          weights: [
            { component: "Labs", weight: 0 },
            { component: "Final", weight: 100 },
          ],
        },
      ],
    });
    for (const score of [0, 25, 50, 75, 100]) {
      const r = evaluateGradePlan(p, [], 50, { A: score });
      for (const open of ["B", "C", "Final"]) {
        const assumptions = { A: score, B: 0, C: 0, Final: 0, [open]: 100 };
        const hi = evaluateGradePlan(p, [], 50, assumptions);
        expect(r.marginalPoints?.[open]).toBeCloseTo(
          hi.simulation.projectedFinal! - r.simulation.earnedMinimum,
          9,
        );
      }
    }
  });
  it("rejects incomplete or nonmonotone formulae instead of silently running a binary search", () => {
    for (const alt of [
      { ...replacement, weights: [replacement.weights[1]] },
      {
        ...replacement,
        weights: [
          { component: "Final", weight: -10 },
          { component: "Midterm", weight: 110 },
        ],
      },
      { ...replacement, when: "final is below 80" },
      { ...replacement, name: "Base" },
    ])
      expect(GradePlanSchema.safeParse({ components, alternatives: [alt] }).success).toBe(false);
    expect(() => solveGradePlanItem(plan, [], 50, "Not an assessment")).toThrow(/open plan item/);
  });
});
