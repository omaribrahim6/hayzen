import type { CourseId, MaterialId, Quiz } from "@hayzen/contracts";
import { gradeQuiz, naturalCompare, quizMissToFlashcard, type QuizResult } from "@hayzen/core";
import { AlertCircle, ArrowUpRight, Check, ListChecks, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CourseTag } from "~/components/bits";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { cx, formatDay } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useStudy, type SideTab } from "~/state/store";

const COUNTS = [5, 10, 15] as const;
const MAX_FILES = 12;

type Phase =
  | { readonly kind: "setup" }
  | { readonly kind: "writing" }
  | { readonly kind: "taking"; readonly quiz: Quiz }
  | { readonly kind: "graded"; readonly quiz: Quiz; readonly result: QuizResult };

/**
 * Practice quiz from the student's own course files. The AI writes the questions through
 * `quiz.generate`; grading and the flashcards made from misses are plain code.
 */
export function QuizTab({ tab }: { readonly tab: SideTab }) {
  const { transport, semester } = useHayzen();
  const { materials, openMaterialTab, openFlashcardsTab } = useStudy();
  const [courseId, setCourseId] = useState<CourseId | null>(tab.courseId ?? null);
  const [picked, setPicked] = useState<ReadonlySet<MaterialId>>(new Set());
  const [count, setCount] = useState<number>(10);
  const [phase, setPhase] = useState<Phase>({ kind: "setup" });
  const [answers, setAnswers] = useState<Readonly<Record<string, number>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ readonly count: number } | { readonly error: string } | null>(null);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const exam = tab.examId ? semester?.exams?.find((e) => e.id === tab.examId) : undefined;
  const readable = useMemo(() => materials.filter((m) => m.downloadState === "indexed" && m.pageCount > 0), [materials]);
  const courses = useMemo(
    () => (semester?.courses ?? []).filter((c) => readable.some((m) => m.courseId === c.id)),
    [semester, readable],
  );
  const files = useMemo(
    () => readable.filter((m) => !courseId || m.courseId === courseId).sort((a, b) => naturalCompare(`${a.modulePath} ${a.title}`, `${b.modulePath} ${b.title}`)),
    [readable, courseId],
  );
  const course = courseId ? semester?.courses.find((c) => c.id === courseId) : undefined;

  const toggle = (id: MaterialId) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_FILES) next.add(id);
      return next;
    });

  const write = async () => {
    setError(null);
    setPhase({ kind: "writing" });
    try {
      const quiz = await transport.call("quiz.generate", {
        materialIds: [...picked],
        questionCount: count,
        ...(courseId ? { courseId } : {}),
        ...(tab.examId ? { examId: tab.examId } : {}),
      });
      if (!aliveRef.current) return;
      setAnswers({});
      setSaved(null);
      setPhase({ kind: "taking", quiz });
    } catch (err) {
      if (!aliveRef.current) return;
      setError(errorMessage(err));
      setPhase({ kind: "setup" });
    }
  };

  const check = async (quiz: Quiz) => {
    const result = gradeQuiz(quiz.questions, answers);
    setPhase({ kind: "graded", quiz, result });
    if (result.missed.length === 0) return;
    const fileCourse = (id: MaterialId) => materials.find((m) => m.id === id)?.courseId;
    try {
      const cards = await transport.call("flashcards.create", {
        cards: result.missed.map((q) => quizMissToFlashcard(q, quiz.courseId ?? fileCourse(q.materialId))),
      });
      if (aliveRef.current) setSaved({ count: cards.length });
    } catch (err) {
      if (aliveRef.current) setSaved({ error: errorMessage(err) });
    }
  };

  const titleOf = (id: MaterialId) => materials.find((m) => m.id === id)?.title ?? "Source";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-10 flex-none flex-wrap items-center gap-1.5 border-b border-border/70 px-3 py-1.5">
        <ListChecks className="size-3.5 text-muted-foreground" />
        <span className="text-[0.8125rem] font-medium">Practice quiz</span>
        {exam && (
          <span className="text-xs text-muted-foreground">
            for {exam.courseCode} {exam.examType} · {formatDay(exam.date)}
          </span>
        )}
      </div>

      {error && (
        <p className="flex flex-none items-center gap-1.5 border-b border-border/70 bg-error-surface px-3 py-1.5 text-xs text-destructive-foreground">
          <AlertCircle className="size-3.5 shrink-0" /> {error}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
        {phase.kind === "setup" && (
          <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
            {!tab.courseId && courses.length > 1 && (
              <div role="radiogroup" aria-label="Course" className="flex flex-wrap items-center gap-1">
                {[null, ...courses].map((c) => (
                  <button
                    key={c?.id ?? "all"}
                    type="button"
                    role="radio"
                    aria-checked={courseId === (c?.id ?? null)}
                    onClick={() => {
                      setCourseId(c?.id ?? null);
                      setPicked(new Set());
                    }}
                    className={cx(
                      "h-6 cursor-pointer rounded-md px-2 text-xs transition-colors",
                      c && "font-mono",
                      courseId === (c?.id ?? null) ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {c?.code ?? "All"}
                  </button>
                ))}
              </div>
            )}

            {files.length === 0 ? (
              <div className="m-auto max-w-xs py-10 text-center">
                <ListChecks className="mx-auto mb-2 size-5 text-muted-foreground" />
                <p className="text-sm font-medium">No readable files{course ? ` for ${course.code}` : ""} yet</p>
                <p className="mt-1 text-xs text-muted-foreground">Open a lecture's slides in Side View to download them, or import your notes. Questions only come from files with text.</p>
              </div>
            ) : (
              <>
                <div>
                  <p className="pb-1.5 text-xs text-muted-foreground">
                    What does the exam cover? Pick up to {MAX_FILES} files.
                  </p>
                  <ul className="flex flex-col rounded-lg border border-border">
                    {files.map((m) => (
                      <li key={m.id} className="border-b border-border/70 last:border-b-0">
                        <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-accent/50">
                          <Checkbox checked={picked.has(m.id)} onCheckedChange={() => toggle(m.id)} disabled={!picked.has(m.id) && picked.size >= MAX_FILES} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[0.8125rem]">{m.title}</span>
                            {m.modulePath && <span className="block truncate text-[0.7rem] text-muted-foreground">{m.modulePath}</span>}
                          </span>
                          <span className="text-[0.7rem] tabular-nums text-muted-foreground">{m.pageCount}p</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div role="radiogroup" aria-label="Questions" className="flex items-center gap-1">
                    {COUNTS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={count === n}
                        onClick={() => setCount(n)}
                        className={cx("h-7 cursor-pointer rounded-md px-2 text-xs tabular-nums transition-colors", count === n ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
                      >
                        {n} questions
                      </button>
                    ))}
                  </div>
                  <Button className="ml-auto" size="sm" disabled={picked.size === 0} onClick={() => void write()}>
                    Write quiz
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">Your AI provider writes the questions from the pages of these files. Missed questions become flashcards.</p>
              </>
            )}
          </div>
        )}

        {phase.kind === "writing" && (
          <div className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Writing questions from {picked.size} file{picked.size === 1 ? "" : "s"}…
          </div>
        )}

        {(phase.kind === "taking" || phase.kind === "graded") && (
          <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
            {phase.kind === "graded" && (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-3">
                <span className="text-lg font-semibold tabular-nums">
                  {phase.result.correct} / {phase.result.total}
                </span>
                <span className="text-sm tabular-nums text-muted-foreground">{phase.result.percent}%</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {phase.result.missed.length === 0 ? (
                    "Nothing missed"
                  ) : saved === null ? (
                    "Saving misses to flashcards…"
                  ) : "error" in saved ? (
                    <span className="text-destructive-foreground">Couldn't save flashcards: {saved.error}</span>
                  ) : (
                    <button type="button" onClick={() => openFlashcardsTab(phase.quiz.courseId)} className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground">
                      {saved.count} missed added to Flashcards <ArrowUpRight className="size-3" />
                    </button>
                  )}
                </span>
              </div>
            )}

            <ol className="flex flex-col gap-3">
              {phase.quiz.questions.map((q, i) => {
                const pick = answers[q.id];
                const graded = phase.kind === "graded";
                return (
                  <li key={q.id} className="rounded-lg border border-border bg-card p-4">
                    <p className="text-[0.9rem] font-medium leading-relaxed">
                      <span className="mr-1.5 tabular-nums text-muted-foreground">{i + 1}.</span>
                      {q.prompt}
                    </p>
                    <div role="radiogroup" aria-label={`Question ${i + 1}`} className="mt-3 flex flex-col gap-1.5">
                      {q.choices.map((choice, c) => {
                        const right = graded && c === q.answerIndex;
                        const wrong = graded && c === pick && c !== q.answerIndex;
                        return (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={pick === c}
                            disabled={graded}
                            onClick={() => setAnswers((a) => ({ ...a, [q.id]: c }))}
                            className={cx(
                              "flex items-start gap-2 rounded-md border px-3 py-2 text-left text-[0.8125rem] leading-relaxed transition-colors",
                              !graded && "cursor-pointer hover:bg-accent/50",
                              right
                                ? "border-success/60 bg-success/8"
                                : wrong
                                  ? "border-destructive/50 bg-error-surface"
                                  : pick === c
                                    ? "border-primary bg-accent"
                                    : "border-border",
                            )}
                          >
                            <span className="mt-0.5 w-4 shrink-0 text-muted-foreground">
                              {right ? <Check className="size-3.5 text-success-foreground" aria-label="Correct answer" /> : wrong ? <X className="size-3.5 text-destructive-foreground" aria-label="Your answer" /> : String.fromCharCode(65 + c)}
                            </span>
                            <span>{choice}</span>
                          </button>
                        );
                      })}
                    </div>
                    {graded && (
                      <div className="mt-3 text-xs leading-relaxed text-muted-foreground">
                        {pick === undefined && <p className="pb-1 font-medium text-destructive-foreground">Not answered</p>}
                        <p>{q.explanation}</p>
                        <button
                          type="button"
                          onClick={() => openMaterialTab(q.materialId, q.pageNumber)}
                          className="mt-1.5 inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground"
                        >
                          {titleOf(q.materialId)}, page {q.pageNumber} <ArrowUpRight className="size-3" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>

            <div className="flex flex-wrap items-center gap-2 pb-2">
              {phase.quiz.courseId && <CourseTag course={semester?.courses.find((c) => c.id === phase.quiz.courseId)} />}
              <span className="text-xs text-muted-foreground">
                Written by {phase.quiz.model}
                {phase.quiz.droppedCount > 0 ? ` · ${phase.quiz.droppedCount} question${phase.quiz.droppedCount === 1 ? "" : "s"} dropped for not matching your pages` : ""}
              </span>
              {phase.kind === "taking" ? (
                <Button className="ml-auto" size="sm" onClick={() => void check(phase.quiz)}>
                  Check answers · {Object.keys(answers).length}/{phase.quiz.questions.length}
                </Button>
              ) : (
                <Button className="ml-auto" size="sm" variant="outline" onClick={() => setPhase({ kind: "setup" })}>
                  New quiz
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
