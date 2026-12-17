import type { ArchivedTerm, CourseMaterial, RpcOutput, SemesterView } from "@hayzen/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { useHayzen } from "~/state/store";
import { errorMessage } from "~/rpc/client";
import { evaluateCourseGrades } from "@hayzen/core";
import { pct } from "~/lib/format";

export function TermBrowser({ revision, children }: { revision: number; children: ReactNode }) {
  const { transport } = useHayzen();
  const [terms, setTerms] = useState<ArchivedTerm[]>([]);
  const [selected, select] = useState("");
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let valid = true;
    transport.call("terms.list", {}).then(
      (rows) => {
        if (valid) {
          setTerms(rows);
          setFailure("");
          if (!rows.some((t) => t.id === selected)) select("");
        }
      },
      (e) => {
        if (valid) setFailure(errorMessage(e));
      },
    );
    return () => {
      valid = false;
    };
  }, [transport, revision, selected]);
  return (
    <>
      {failure && (
        <p role="status" className="text-sm text-fg-muted">
          Could not list past terms: {failure}
        </p>
      )}
      {terms.length > 0 && (
        <label className="mb-4 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
          Viewing term
          <select
            className="rounded border border-line bg-surface p-1 text-fg"
            value={selected}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Current semester</option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} · archive
              </option>
            ))}
          </select>
        </label>
      )}
      {selected ? <ArchivedCourses key={selected} termId={selected} /> : children}
    </>
  );
}
function ArchivedCourses({ termId }: { termId: string }) {
  const { transport } = useHayzen();
  const [data, set] = useState<[SemesterView, RpcOutput<"terms.study">] | null>(null);
  const [failure, fail] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let valid = true;
    set(null);
    fail("");
    Promise.all([
      transport.call("terms.read", { termId }),
      transport.call("terms.study", { termId }),
    ]).then(
      (x) => {
        if (valid) set(x);
      },
      (e) => {
        if (valid) fail(errorMessage(e));
      },
    );
    return () => {
      valid = false;
    };
  }, [termId, transport, attempt]);
  if (failure)
    return (
      <p role="alert">
        Could not open the archive: {failure}{" "}
        <button className="btn" onClick={() => retry(attempt + 1)}>
          Retry
        </button>
      </p>
    );
  if (!data) return <p role="status">Opening archived semester…</p>;
  const [sem, study] = data;
  return (
    <section className="space-y-4">
      <header>
        <span className="eyebrow">Read-only archive</span>
        <h1 className="text-2xl font-semibold">{sem.termLabel}</h1>
        <p className="text-sm text-fg-muted">
          Browsing this term doesn't change Today, notifications or your next sync.
        </p>
      </header>
      {sem.courses.length === 0 && <p>No courses were recorded in this term.</p>}
      {sem.courses.map((course) => {
        const assessments = sem.assessments.filter((a) => a.courseId === course.id);
        const grade = evaluateCourseGrades(course, assessments).summary.currentPercent;
        return (
          <details key={course.id} className="card px-4 py-3">
            <summary className="cursor-pointer font-medium">
              {course.code} · {course.name}{" "}
              {grade !== null && <span className="text-fg-muted">({pct(grade)})</span>}
            </summary>
            <h2 className="eyebrow mt-4">Assessments</h2>
            <ul className="my-1">
              {assessments.map((a) => (
                <li
                  key={a.id}
                  className="flex justify-between gap-3 border-b border-line py-1 text-sm"
                >
                  <span>{a.title}</span>
                  <span>{a.score === null ? "Not graded" : pct(a.score)}</span>
                </li>
              ))}
            </ul>
            {course.syllabus && (
              <details className="mt-3 text-sm">
                <summary>Course outline</summary>
                <ul>
                  {course.syllabus.facts.map((f) => (
                    <li key={f.page + f.topic + f.detail}>
                      <strong>{f.topic}:</strong> {f.detail} (p. {f.page})
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <h2 className="eyebrow mt-3">Materials &amp; notes</h2>
            {study.materials
              .filter((m) => m.courseId === course.id)
              .map((m) => (
                <ArchiveMaterial key={m.id} termId={termId} material={m} />
              ))}
            <h2 className="eyebrow mt-3">Flashcards</h2>
            {study.flashcards
              .filter(
                (c) =>
                  c.courseId === course.id ||
                  study.materials.some((m) => m.id === c.materialId && m.courseId === course.id),
              )
              .map((c) => (
                <details key={c.id} className="my-1 text-sm">
                  <summary>{c.front}</summary>
                  <p>{c.back}</p>
                </details>
              ))}
          </details>
        );
      })}
      {(sem.tasks.length > 0 || sem.exams.length > 0 || sem.meetings.length > 0) && (
        <details className="card px-4 py-3">
          <summary>Archived schedule and tasks</summary>
          {sem.exams.map((e) => (
            <p key={e.id}>
              {e.date} · {e.courseCode} · {e.title}
            </p>
          ))}
          {sem.meetings.map((m) => (
            <p key={m.id}>
              {m.day} {m.startTime}–{m.endTime} ·{" "}
              {m.courseCode || sem.courses.find((c) => c.id === m.courseId)?.code || m.kind}
            </p>
          ))}
          {sem.tasks.map((t) => (
            <p key={t.id}>
              {t.done ? "Completed" : "Open at rollover"} · {t.title}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
function ArchiveMaterial({ termId, material: m }: { termId: string; material: CourseMaterial }) {
  const { transport } = useHayzen();
  const [open, setOpen] = useState(false);
  const [number, page] = useState(1);
  const [content, setContent] = useState<RpcOutput<"terms.page"> | null>(null);
  const [failure, fail] = useState("");
  useEffect(() => {
    let valid = true;
    setContent(null);
    fail("");
    if (open)
      transport.call("terms.page", { termId, materialId: m.id, pageNumber: number }).then(
        (x) => {
          if (valid) setContent(x);
        },
        (e) => {
          if (valid) fail(errorMessage(e));
        },
      );
    return () => {
      valid = false;
    };
  }, [open, m.id, number, termId, transport]);
  const href = m.sha256 ? transport.fileUrl(m.sha256) : null;
  return (
    <details className="my-2 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{m.title || m.fileName}</summary>
      {href && (
        <a download={m.fileName} href={href} referrerPolicy="no-referrer" className="underline">
          Save original file
        </a>
      )}
      <div className="my-2 flex flex-wrap items-center gap-2">
        <button className="btn" disabled={number <= 1} onClick={() => page(number - 1)}>
          Previous
        </button>
        <span>
          Page {number} of {Math.max(1, m.pageCount)}
        </span>
        <button className="btn" disabled={number >= m.pageCount} onClick={() => page(number + 1)}>
          Next
        </button>
      </div>
      {failure ? (
        <p role="alert">{failure}</p>
      ) : !content ? (
        <p role="status">Loading page…</p>
      ) : (
        <>
          <p className="max-h-64 overflow-auto whitespace-pre-wrap">
            {content.text || "No extracted page text."}
          </p>
          {content.annotations.map((a) => (
            <div key={a.id} className="mt-2 border-l-2 border-line pl-2">
              <strong>{a.tag}</strong> {a.quote} {a.comment || a.ocrText}
              {a.strokes.length > 0 && (
                <svg
                  aria-label="Archived handwriting"
                  role="img"
                  viewBox="0 0 1 1"
                  className="my-1 h-40 w-40 bg-white"
                >
                  {a.strokes.map((s, i) => (
                    <polyline
                      key={i}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={s.width}
                      points={s.points.map((p) => p[0] + "," + p[1]).join(" ")}
                    />
                  ))}
                </svg>
              )}
            </div>
          ))}
        </>
      )}
    </details>
  );
}
