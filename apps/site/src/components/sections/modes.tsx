import { useState } from "react";
import ask from "@/assets/shots/ask.webp";
import plan from "@/assets/shots/plan.webp";
import study from "@/assets/shots/study.webp";
import { cn } from "@/lib/utils";

const MODES = [
  {
    id: "plan",
    label: "Plan",
    title: "Your whole day, before class starts.",
    body: "Next class in one sentence, deadlines and exams on one timeline, and every AI suggestion held in your Inbox until you approve it.",
    points: [
      "Live Brightspace submission status",
      "DST-safe timetable and exam rooms",
      "Approve, dismiss, or undo Inbox edits",
    ],
    shot: plan,
    alt: "Hayzen Plan mode: Today view showing next class, weekly timeline, and Inbox changes.",
  },
  {
    id: "study",
    label: "Study",
    title: "Lectures, notes, and cards on one desk.",
    body: "Open synced lecture PDFs side by side with handwritten notes, review FSRS spaced-repetition flashcards, and circle any diagram to ask about it.",
    points: [
      "Synced course PDFs and handouts",
      "Built-in FSRS spaced-repetition queue",
      "Lasso any slide or note to ask",
    ],
    shot: study,
    alt: "Hayzen Study mode: lecture PDF alongside notes and spaced-repetition flashcards.",
  },
  {
    id: "ask",
    label: "Ask",
    title: "Answers grounded in your real semester.",
    body: "Every question runs deterministic tools against your local SQLite database. Numbers come from tested code and every claim links straight to its source.",
    points: [
      "Grade, GPA, and schedule math in tested code",
      "Server-verified [S:id] source citations",
      "Bring Claude, Codex, ChatGPT, or Ollama",
    ],
    shot: ask,
    alt: "Hayzen Ask mode: chat conversation with deterministic grade calculations and verified citations.",
  },
] as const;

export function Modes() {
  const [activeId, setActiveId] = useState<(typeof MODES)[number]["id"]>("plan");
  const mode = MODES.find((m) => m.id === activeId) ?? MODES[0];

  return (
    <section id="modes" className="section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="eyebrow">Three modes, one workspace</p>
            <h2 className="poster mt-3 text-[clamp(2.25rem,1.4rem+3.2vw,4.2rem)]">
              Plan, study, and ask without juggling ten tabs.
            </h2>
          </div>

          <div
            className="flex flex-wrap gap-2 lg:col-span-5 lg:justify-end"
            role="tablist"
            aria-label="Workspace modes"
          >
            {MODES.map((m) => {
              const selected = m.id === mode.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveId(m.id)}
                  className={cn(
                    "h-11 rounded-xl border-[1.5px] px-5 font-display text-[17px] font-bold tracking-[-0.02em] transition-colors",
                    selected
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground",
                  )}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-8">
            <img
              key={mode.id}
              src={mode.shot}
              width={1440}
              height={900}
              alt={mode.alt}
              className="shot"
            />
          </div>

          <div className="card flex flex-col justify-between p-7 lg:col-span-4 lg:p-8">
            <div>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                Mode · {mode.label}
              </span>
              <h3 className="poster mt-3 text-[clamp(1.65rem,1.3rem+1.1vw,2.2rem)]">
                {mode.title}
              </h3>
              <p className="mt-4 text-[15.5px] leading-relaxed text-muted-foreground">
                {mode.body}
              </p>
            </div>

            <ul className="mt-8 space-y-3 border-t border-border pt-6">
              {mode.points.map((point) => (
                <li key={point} className="flex items-start gap-3 text-[14.5px] text-foreground/90">
                  <span className="mt-2 size-1.5 flex-none rounded-full bg-foreground" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
