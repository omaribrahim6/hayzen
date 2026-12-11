/**
 * Hayzen has three modes, switched in the title bar: Plan (the semester at a glance), Study
 * (materials and notes on a desk) and Ask (jobs for the assistant). Every route belongs to one.
 */
export type Mode = "plan" | "ask";

export const MODES: ReadonlyArray<{ readonly id: Mode; readonly label: string; readonly to: "/" | "/ask" }> = [
  { id: "plan", label: "Plan", to: "/" },
  { id: "ask", label: "Ask", to: "/ask" },
];

export function modeOf(pathname: string): Mode {
  if (pathname === "/ask" || pathname.startsWith("/ask/")) return "ask";
  return "plan";
}
