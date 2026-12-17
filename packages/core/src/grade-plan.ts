import type { Assessment, AssessmentId, GradePlan, LateWorkScenario } from "@hayzen/contracts";
import type { CourseGradesResult } from "./grades.js";

export class InvalidGradeScenario extends Error {}

export function evaluateGradePlan(
  plan: GradePlan,
  assessments: readonly Assessment[],
  target: number,
  scenario: Readonly<Record<string, number | null | undefined>> = {},
  lateWork: LateWorkScenario = [],
) {
  const byId = new Map(assessments.map((a) => [a.id, a]));
  const byTitle = new Map<string, Assessment[]>();
  for (const a of assessments) {
    const key = a.title.trim().toLowerCase();
    byTitle.set(key, [...(byTitle.get(key) ?? []), a]);
  }
  const reserved = new Set(plan.components.flatMap((c) => c.items.map((i) => i.assessmentId)));
  const linked = new Set<string>();
  const effectiveWeights: Record<string, number> = {};
  const notes: string[] = [];
  // Lateness is a what-if input, never inferred from incomplete sync timestamps.
  // LMS grades already include any deductions and must not be penalized a second time.
  const penalties = new Map<string, number>();
  let graceUsed = 0;
  for (const entry of lateWork) {
    if (
      !plan.latePolicy ||
      penalties.has(entry.title) ||
      entry.graceDays > entry.daysLate ||
      !Number.isInteger(entry.daysLate) ||
      !Number.isInteger(entry.graceDays) ||
      entry.graceDays < 0 ||
      entry.daysLate < 0 ||
      entry.daysLate > 365
    )
      throw new InvalidGradeScenario(
        "Late work needs distinct plan items, whole days and an applicable grace policy.",
      );
    graceUsed += entry.graceDays;
    penalties.set(entry.title, (entry.daysLate - entry.graceDays) * plan.latePolicy.penaltyPerDay);
  }
  if (plan.latePolicy && graceUsed > plan.latePolicy.graceDays)
    throw new InvalidGradeScenario("The requested grace days exceed the shared syllabus budget.");
  const applied = new Set<string>();
  const groups = plan.components.map((c) => {
    const items = c.items
      .map((item) => {
        const matches = byTitle.get(item.title.toLowerCase());
        const a = item.assessmentId
          ? byId.get(item.assessmentId)
          : matches?.length === 1 && !reserved.has(matches[0]!.id)
            ? matches[0]
            : undefined;
        if (a) linked.add(a.id);
        const assumed =
          (a && Object.hasOwn(scenario, a.id) ? scenario[a.id] : undefined) ??
          (Object.hasOwn(scenario, item.title) ? scenario[item.title] : undefined);
        const actual = a?.score ?? (a?.state === "missed" ? 0 : null);
        const graded = a?.score ?? null;
        const penalty = penalties.get(item.title) ?? 0;
        if (penalties.has(item.title)) {
          if (
            graded !== null ||
            a?.state === "excused" ||
            !plan.latePolicy?.components.includes(c.name)
          )
            throw new InvalidGradeScenario(
              "Apply late-work scenarios only to ungraded, eligible plan items.",
            );
          applied.add(item.title);
        }
        if (graded === null && assumed != null)
          notes.push(item.title + " assumed " + assumed + "%");
        // A what-if score replaces a missed zero, like the flat and category engine; it never replaces a real grade.
        return {
          a,
          title: item.title,
          points: item.points,
          penalty,
          actual,
          value: graded ?? assumed ?? actual,
        };
      })
      .filter((i) => i.a?.state !== "excused");
    const keep = Math.min(c.keepBest ?? items.length, items.length);
    const rows = items.map((i) => {
      const weight = i.points ?? c.weight / keep;
      if (i.a) effectiveWeights[i.a.id] = weight;
      return { ...i, weight };
    });
    return {
      name: c.name,
      rows,
      keep,
      cap: c.capPoints ?? Infinity,
      passCount: c.passCount,
      weight: c.weight,
    };
  });
  if (applied.size !== penalties.size)
    throw new InvalidGradeScenario("Late work references an unknown plan item.");
  if (plan.latePolicy)
    notes.push(
      "Late-work scenarios use " +
        graceUsed +
        "/" +
        plan.latePolicy.graceDays +
        " grace days. Unspecified work has no simulated deduction.",
    );
  // All factors are nonnegative. Top-k sums, capped points, the maximum of weighted
  // schemes, and pass-count thresholds are monotone in every hypothetical score.
  const schemes = [
    { name: "Base", factors: groups.map(() => 1) },
    ...(plan.alternatives ?? []).map((scheme) => {
      const weights = new Map(scheme.weights.map((entry) => [entry.component, entry.weight]));
      return { name: scheme.name, factors: groups.map((g) => weights.get(g.name)! / g.weight) };
    }),
  ];
  if (schemes.length > 1)
    notes.push(
      "Uses the highest total among " +
        schemes.map((v) => v.name).join(", ") +
        ". Minimum course-point hurdles use the base syllabus weights.",
    );
  for (const group of groups) {
    if (group.passCount)
      notes.push(
        group.name +
          ": at least " +
          group.passCount.atLeast +
          " items at " +
          group.passCount.score +
          "% or higher",
      );
    if (Number.isFinite(group.cap))
      notes.push(group.name + ": capped at " + group.cap + " base course points");
  }
  const planInputs = groups.flatMap((g) =>
    g.rows
      .filter((i) => i.actual === null)
      .map((i) => ({
        id: i.a?.id ?? i.title,
        title: i.title,
        weight: i.weight,
      })),
  );
  for (const c of plan.components) {
    if (c.keepBest && c.keepBest < c.items.length)
      notes.push(c.name + ": best " + c.keepBest + " of " + c.items.length);
  }
  for (const rule of plan.minimums)
    notes.push(rule.components.join(" + ") + ": minimum " + rule.points + " points");
  const open = groups
    .flatMap((g) => g.rows)
    .filter((i) => i.value === null)
    .sort((x, y) => y.weight - x.weight);
  function calculate(score: number, actualOnly = false) {
    const dropped: AssessmentId[] = [];
    const points = new Map<string, number>();
    const failedCounts: { component: string; atLeast: number; score: number; passing: number }[] =
      [];
    const countedWeights: number[] = [];
    const cutoffs: number[] = [];
    const raw: number[] = [];
    for (const g of groups) {
      let passing = 0;
      const ranked = g.rows
        .map((i) => {
          const value = actualOnly ? i.actual : i.value;
          const adjusted = Math.max(0, (value ?? score) - (actualOnly ? 0 : i.penalty));
          if (g.passCount && adjusted + 1e-9 >= g.passCount.score) passing++;
          return {
            id: i.a?.id,
            resolved: value !== null,
            weight: i.weight,
            earned: (adjusted * i.weight) / 100,
          };
        })
        .sort((x, y) => y.earned - x.earned || Number(y.resolved) - Number(x.resolved));
      let earned = 0,
        counted = 0;
      for (const [index, item] of ranked.entries()) {
        if (index < g.keep) {
          earned += item.earned;
          if (item.resolved) counted += item.weight;
        } else if (item.id) dropped.push(item.id);
      }
      if (g.passCount && passing < g.passCount.atLeast)
        failedCounts.push({ component: g.name, ...g.passCount, passing });
      countedWeights.push(counted);
      raw.push(earned);
      cutoffs.push(ranked[g.keep - 1]?.earned ?? 0);
      points.set(g.name, Math.min(g.cap, earned));
    }
    const scores = schemes.map((scheme) =>
      scheme.factors.reduce((sum, factor, i) => sum + factor * points.get(groups[i]!.name)!, 0),
    );
    const best = scores.indexOf(Math.max(...scores));
    const winner = schemes[best]!;
    const failed = plan.minimums.filter(
      (rule) => rule.components.reduce((s, n) => s + (points.get(n) ?? 0), 0) + 1e-9 < rule.points,
    );
    return {
      total: Math.min(100, scores[best]!),
      counted: winner.factors.reduce((sum, f, i) => sum + f * countedWeights[i]!, 0),
      dropped,
      failed,
      failedCounts,
      winningScheme: winner.name,
      points: Object.fromEntries(points),
      scores,
      raw,
      cutoffs,
    };
  }
  const actual = calculate(0, true);
  const low = calculate(0),
    high = calculate(100);
  const meets = (x: number) => {
    const r = calculate(x);
    return !r.failed.length && !r.failedCounts.length && r.total + 1e-9 >= target;
  };
  let left = 0,
    right = 10001;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (meets(mid / 100)) right = mid;
    else left = mid + 1;
  }
  const required = open.length ? (left > 10000 ? 101 : left / 100) : null;
  for (const item of planInputs) effectiveWeights[item.id] = item.weight;
  // One open item's 0→100 swing with all other open items at 0. A promoted
  // top-k item replaces the weakest counted row. Reuse the evaluation so ROI
  // stays linear in the number of items times the bounded number of schemes.
  const marginalPoints: Record<string, number> = {};
  for (const [index, g] of groups.entries()) {
    for (const row of g.rows) {
      if (row.value !== null) continue;
      const full = (Math.max(0, 100 - row.penalty) * row.weight) / 100;
      const increment = Math.max(0, full - low.cutoffs[index]!);
      const gain = Math.min(g.cap, low.raw[index]! + increment) - low.points[g.name]!;
      const best = Math.max(
        ...schemes.map((scheme, j) => low.scores[j]! + scheme.factors[index]! * gain),
      );
      marginalPoints[row.a?.id ?? row.title] = Math.max(0, Math.min(100, best) - low.total);
    }
  }
  const openWeight = high.total - low.total;
  const result: CourseGradesResult = {
    planInputs,
    summary: {
      totalWeight: 100,
      gradedWeight: actual.counted,
      earned: actual.total,
      currentPercent: actual.counted ? (actual.total / actual.counted) * 100 : null,
      complete: true,
      remainingWeight: Math.max(0, 100 - actual.counted),
      requiredForTarget: required,
      maximumPossible: high.total,
      unweightedGradedCount: assessments.filter((a) => a.score !== null && !linked.has(a.id))
        .length,
    },
    simulation: {
      complete: true,
      target,
      earnedMinimum: low.total,
      openWeight,
      requiredOnOpen: required,
      projectedFinal: open.length ? null : low.total,
      maximumPossible: high.total,
      minimumPossible: low.total,
      heaviestOpen: open[0]?.a ?? null,
    },
    categoryMode: true,
    examBlocked: high.failed.length > 0 || high.failedCounts.length > 0,
    marginalPoints,
    effectiveWeights,
    droppedAssessmentIds: actual.dropped,
    notes,
  };
  return {
    ...result,
    openItems: open.map((i) => i.title),
    attainable: left <= 10000,
    failedMinimumsAtBest: high.failed,
    failedPassCountsAtBest: high.failedCounts,
    winningSchemes: { atLow: low.winningScheme, atHigh: high.winningScheme },
    atRequiredScore: left <= 10000 ? publicStanding(calculate(left / 100)) : null,
    componentPoints: low.points,
  };
}

// Keep cached intermediate rows and alternative totals out of the tool response.
function publicStanding<T extends { scores: number[]; raw: number[]; cutoffs: number[] }>(
  value: T,
) {
  const { scores: _scores, raw: _raw, cutoffs: _cutoffs, ...standing } = value;
  return standing;
}

/** Unknown peers are bounded at both extrema; never filled with an invented grade. */
export function solveGradePlanItem(
  plan: GradePlan,
  assessments: readonly Assessment[],
  target: number,
  solveFor: string,
  scenario: Readonly<Record<string, number | null | undefined>> = {},
  lateWork: LateWorkScenario = [],
) {
  const projection = evaluateGradePlan(plan, assessments, target, scenario, lateWork);
  if (!projection.openItems.includes(solveFor))
    throw new InvalidGradeScenario("Choose an open plan item and leave its scenario score unset.");
  const other = projection.openItems.filter((title) => title !== solveFor);
  const bound = (score: number) => {
    const peers = Object.fromEntries(other.map((title) => [title, score]));
    const run = other.length
      ? evaluateGradePlan(plan, assessments, target, { ...scenario, ...peers }, lateWork)
      : projection;
    return {
      achievable: run.attainable,
      needed: run.attainable ? run.simulation.requiredOnOpen : null,
    };
  };
  return {
    projection,
    bounds: { solveFor, other, otherAtZero: bound(0), otherAtFull: bound(100) },
  };
}
