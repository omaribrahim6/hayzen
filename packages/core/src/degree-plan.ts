import type {
  DegreeAuditSummary,
  DegreeRule,
  DegreeRuleGraph,
  GraduationPlan,
  TranscriptCourse,
} from "@hayzen/contracts";
import { parseAcademicTerm } from "./courses.js";

export type RuleState = "met" | "planned" | "unmet" | "unknown";
export interface DegreeRuleResult {
  readonly state: RuleState;
  readonly label: string;
  readonly detail: string;
  readonly remainingCredits?: number;
  readonly children?: readonly DegreeRuleResult[];
}
type PlannerState = RuleState | "cycle" | "already_earned";
export interface PlannedCourseResult {
  readonly code: string;
  readonly state: PlannerState;
  readonly detail: string;
  readonly evidence?: DegreeRuleResult;
}
export type DegreeFactSet = {
  readonly earned: ReadonlyMap<string, number>;
  readonly projected: ReadonlyMap<string, number | undefined>;
  readonly overall?: number | undefined;
  readonly major?: number | undefined;
};

const rounded = (value: number) => Math.round(value * 1000) / 1000;
const deficit = (minimum: number, count: number) => rounded(Math.max(0, minimum - count));
export const plannerCourseCode = (code: string) => code.trim().toUpperCase().replace(/[ -]+/g, "");
export function plannerTerm(label: string): { order: number; label: string } | null {
  const term = parseAcademicTerm(label);
  if (!term || term.season === "full_year") return null;
  const season = ["winter", "spring", "summer", "fall"].indexOf(term.season);
  return season < 0 ? null : { label: term.label, order: term.year * 4 + season };
}

/** No guesses from in-progress or failed courses; max earned credit prevents retake double counting. */
export function degreeFacts(
  transcript: readonly TranscriptCourse[],
  audit?: DegreeAuditSummary,
): DegreeFactSet {
  const earned = new Map<string, number>();
  for (const attempt of transcript) {
    const code = plannerCourseCode(attempt.courseCode);
    if (attempt.earnedCredits > 0)
      earned.set(code, Math.max(earned.get(code) ?? 0, attempt.earnedCredits));
  }
  return { earned, projected: new Map(), overall: audit?.overallGpa, major: audit?.majorGpa };
}

const unknown = (label: string, detail: string): DegreeRuleResult => ({
  state: "unknown",
  label,
  detail,
});

/** Validate the connected tree first; a malformed branch never silently becomes satisfied. */
function inspectGraph(graph: DegreeRuleGraph) {
  const nodes = new Map(graph.rules.map((rule) => [rule.id, rule]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const courses = new Set<string>();
  const leaves = new Set<string>();
  if (nodes.size !== graph.rules.length)
    return { error: "Duplicate requirement identifier.", nodes, courses };
  function walk(id: string): string | undefined {
    if (visiting.has(id)) return "A requirement path loops back to itself.";
    if (visited.has(id)) return "A requirement appears more than once; it cannot count twice.";
    const rule = nodes.get(id);
    if (!rule) return "A rule points to a missing requirement.";
    visiting.add(id);
    if (rule.kind === "all_of" || rule.kind === "n_of") {
      if (rule.kind === "n_of" && rule.count > rule.children.length)
        return "The required count is greater than the number of choices.";
      for (const child of rule.children) {
        const error = walk(child);
        if (error) return error;
      }
    } else if (rule.kind === "course") {
      const code = plannerCourseCode(rule.code);
      courses.add(code);
      if (leaves.has(code)) return "The same course is listed twice as a separate requirement.";
      leaves.add(code);
    } else if (rule.kind === "credits") {
      for (const code of rule.eligible) courses.add(plannerCourseCode(code));
    }
    visiting.delete(id);
    visited.add(id);
    return undefined;
  }
  const error = walk(graph.root);
  return {
    error:
      error ??
      (visited.size !== nodes.size ? "The graph includes disconnected requirements." : undefined),
    nodes,
    courses,
  };
}

export function evaluateDegreeRules(
  graph: DegreeRuleGraph,
  facts: DegreeFactSet,
): DegreeRuleResult {
  const { error, nodes } = inspectGraph(graph);
  if (error) return unknown("Rules need review", error);
  function evaluate(rule: DegreeRule): DegreeRuleResult {
    switch (rule.kind) {
      case "course": {
        const code = plannerCourseCode(rule.code);
        const label = rule.label ?? rule.code;
        if (facts.earned.has(code))
          return { label, state: "met", detail: "Earned credit is on the transcript." };
        if (facts.projected.has(code))
          return {
            label,
            state: "planned",
            detail: "Drafted in an earlier term, assuming successful completion.",
          };
        return {
          label,
          state: "unmet",
          detail: "No earned credit or qualified earlier draft found for this course.",
        };
      }
      case "gpa": {
        const value = facts[rule.scope];
        const label = rule.label ?? (rule.scope === "major" ? "Major GPA" : "Overall GPA");
        if (value === undefined)
          return unknown(label, "This GPA is not available in the synced degree audit.");
        return {
          label,
          state: value >= rule.minimum ? "met" : "unmet",
          detail: `${value} recorded; ${rule.minimum} minimum. No future GPA assumed.`,
        };
      }
      case "credits": {
        const codes = [...new Set(rule.eligible.map(plannerCourseCode))];
        const known = rounded(codes.reduce((sum, code) => sum + (facts.earned.get(code) ?? 0), 0));
        const additional = rounded(
          codes.reduce(
            (sum, code) => sum + (facts.earned.has(code) ? 0 : (facts.projected.get(code) ?? 0)),
            0,
          ),
        );
        const label = rule.label ?? "Eligible credits";
        const hasUnknown = codes.some(
          (code) =>
            !facts.earned.has(code) &&
            facts.projected.has(code) &&
            facts.projected.get(code) === undefined,
        );
        const missing = deficit(rule.minimum, known);
        return {
          label,
          remainingCredits: missing,
          state: !missing
            ? "met"
            : !deficit(rule.minimum, known + additional)
              ? "planned"
              : hasUnknown
                ? "unknown"
                : "unmet",
          detail: `${known} of ${rule.minimum} earned${additional ? `; up to +${additional} drafted` : ""}${hasUnknown ? "; some planned credit values are not entered" : ""}.`,
        };
      }
      case "all_of":
      case "n_of": {
        const children = rule.children.map((id) => evaluate(nodes.get(id)!));
        const required = rule.kind === "all_of" ? children.length : rule.count;
        const satisfied = children.filter((c) => c.state === "met").length;
        const drafted = children.filter((c) => c.state === "planned").length;
        const unknowns = children.filter((c) => c.state === "unknown").length;
        return {
          state:
            satisfied >= required
              ? "met"
              : satisfied + drafted >= required
                ? "planned"
                : satisfied + drafted + unknowns >= required
                  ? "unknown"
                  : "unmet",
          label:
            rule.label ??
            (rule.kind === "all_of"
              ? "All requirements"
              : `Choose ${required} of ${children.length}`),
          detail: `${satisfied} of ${required} met${drafted ? `; ${drafted} drafted` : ""}${unknowns ? `; ${unknowns} unknown` : ""}.`,
          children,
        };
      }
    }
  }
  return evaluate(nodes.get(graph.root)!);
}

/** Exact published credit gaps only; flat LMS course lists are hints, never a Boolean tree. */
export function auditCreditGaps(audit?: DegreeAuditSummary) {
  return (audit?.requirements ?? [])
    .filter((r) => r.status !== "complete")
    .map((r) => ({
      title: r.title,
      remainingCredits:
        r.requiredCredits === undefined || r.earnedCredits === undefined
          ? null
          : deficit(r.requiredCredits, r.earnedCredits),
      possibleCourses: [...new Set(r.remainingCourses)],
      ...(r.summary ? { portalSummary: r.summary } : {}),
    }));
}

export function checkGraduationPlan(
  plan: GraduationPlan,
  facts: DegreeFactSet,
  currentTerm?: string,
) {
  const issues: string[] = [];
  const terms = plan.terms.map((t) => ({ ...t, parsed: plannerTerm(t.label) }));
  const termKeys = new Set<number>();
  const current = currentTerm ? plannerTerm(currentTerm) : null;
  for (const t of terms) {
    if (!t.parsed) issues.push(`Use a dated semester for “${t.label}” (for example, Fall 2027).`);
    else if (current && t.parsed.order <= current.order)
      issues.push(`“${t.parsed.label}” must be after the current semester (${current.label}).`);
    else if (termKeys.has(t.parsed.order)) issues.push(`“${t.parsed.label}” is listed twice.`);
    else termKeys.add(t.parsed.order);
  }
  const definitions = new Map<string, DegreeRuleGraph | null>();
  for (const def of plan.prerequisites) {
    const code = plannerCourseCode(def.code);
    if (definitions.has(code)) issues.push(`Multiple prerequisite rules entered for ${code}.`);
    definitions.set(code, def.rule);
  }
  const occurrences = new Map<string, number>();
  for (const term of terms)
    for (const c of term.courses) {
      const code = plannerCourseCode(c.code);
      occurrences.set(code, (occurrences.get(code) ?? 0) + 1);
    }
  for (const [code, n] of occurrences)
    if (n > 1)
      issues.push(`${code} is drafted more than once. Remove duplicates before evaluating.`);
  if (issues.length) return { issues, terms: [], facts };
  const graphs = new Map(
    [...definitions].flatMap(([code, def]) => (def ? ([[code, inspectGraph(def)]] as const) : [])),
  );
  function cycleFrom(
    code: string,
    path: readonly string[],
    clean: Set<string>,
  ): string[] | undefined {
    if (facts.earned.has(code) || clean.has(code)) return;
    if (path.includes(code)) return [...path, code];
    const graph = graphs.get(code);
    if (!graph || graph.error) return;
    for (const dep of graph.courses) {
      const loop = cycleFrom(dep, [...path, code], clean);
      if (loop) return loop;
    }
    clean.add(code);
  }
  const projected = new Map(facts.projected);
  const planned = terms
    .sort((a, b) => a.parsed!.order - b.parsed!.order)
    .map((t) => {
      const courses = t.courses.map(({ code: display }): PlannedCourseResult => {
        const code = plannerCourseCode(display);
        if (facts.earned.has(code))
          return {
            code: display,
            state: "already_earned",
            detail: "Already earned. A duplicate attempt does not add credits in this preview.",
          };
        const rule = definitions.get(code);
        if (rule === undefined)
          return {
            code: display,
            state: "unknown",
            detail: "No prerequisite rule entered. Check the academic calendar.",
          };
        if (rule === null)
          return {
            code: display,
            state: "met",
            detail: "Marked as having no prerequisites in this draft.",
          };
        const loop = cycleFrom(code, [], new Set());
        if (loop)
          return {
            code: display,
            state: "cycle",
            detail: `Circular prerequisite data: ${loop.join(" → ")}.`,
          };
        const evidence = evaluateDegreeRules(rule, { ...facts, projected });
        return { code: display, state: evidence.state, detail: evidence.detail, evidence };
      });
      // Same-term or later courses never satisfy an earlier enrollment rule.
      for (const [i, c] of t.courses.entries())
        if (courses[i]!.state === "met" || courses[i]!.state === "planned")
          projected.set(plannerCourseCode(c.code), c.credits);
      return { label: t.parsed!.label, courses };
    });
  return { issues, terms: planned, facts: { ...facts, projected } };
}
