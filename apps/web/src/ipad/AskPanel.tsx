import type { ChatContextItem, ChatEvent, ChatMessage, ThreadId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { ArrowUp, Loader2, Sparkles, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChatMarkdown, type ChatMarkdownRenderers } from "~/components/chat/ChatMarkdown";
import { cx } from "~/lib/format";
import { recordAnswer } from "~/lib/starPrompt";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { Mascot } from "~/components/Mascot";

interface Turn {
  readonly id: number;
  readonly question: string;
  readonly selection: ChatContextItem | undefined;
  answer: string;
  message?: ChatMessage;
  working: string | null;
  error: string | null;
  done: boolean;
}

const CHAT_GONE = "This chat is no longer available. Ask again to start a new one.";
/** The desktop refuses a chat it forgot in a restart; an answer that fails is about something else. */
const isGone = (outcome: ChatEvent | HayzenRpcError) =>
  "code" in outcome &&
  (outcome.code === "NotFound" ||
    (outcome instanceof HayzenRpcError && outcome.code === "Unauthorized"));

/** The chat to continue next. One the desktop deleted, or forgot in a restart, can't be continued. */
export function nextThread(
  current: ThreadId | null,
  outcome: ChatEvent | HayzenRpcError,
): ThreadId | null {
  if (isGone(outcome)) return null;
  if (outcome instanceof HayzenRpcError || outcome.threadId.startsWith("thr_unsaved_"))
    return current;
  return outcome.threadId;
}

export function draftAfterAnswer(current: string, submitted: string, outcome: "done" | "error") {
  return outcome === "done" && current === submitted ? "" : current;
}

const QUICK = ["Explain this", "Summarize this", "Quiz me on this"] as const;

/**
 * Ask about what you circled, without leaving the page. Answers come from the same Ask Hayzen as the
 * desktop (it knows your courses), and the conversation lands there too.
 */
export function AskPanel({
  full = false,
  transport,
  selection,
  onSelectionUsed,
  onOpenMaterial,
  onClose,
}: {
  /** Fill the screen, as the phone's Ask tab, instead of sliding over a page. */
  readonly full?: boolean;
  readonly transport: LiveRpcClient;
  /** The newest lasso, waiting to be asked about. */
  readonly selection: ChatContextItem | null;
  readonly onSelectionUsed: () => void;
  readonly onOpenMaterial?: ((materialId: string, page: number) => void) | undefined;
  readonly onClose: () => void;
}) {
  const [turns, setTurns] = useState<ReadonlyArray<Turn>>([]);
  const [draft, setDraft] = useState("");
  const [threadId, setThreadId] = useState<ThreadId | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const online = transport.status.kind === "open";
  const running = turns.some((t) => !t.done);

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [turns]);

  const update = (id: number, patch: (t: Turn) => Partial<Turn>) =>
    setTurns((list) => list.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

  const ask = (question: string) => {
    const prompt = question.trim();
    if (!prompt || running || transport.status.kind !== "open") return;
    const id = Date.now();
    const item = selection ?? undefined;
    setTurns((list) => [
      ...list,
      {
        id,
        question: prompt,
        selection: item,
        answer: "",
        working: null,
        error: null,
        done: false,
      },
    ]);
    onSelectionUsed();
    stopRef.current = transport.stream(
      "chat.send",
      { prompt, ...(threadId ? { threadId } : {}), ...(item ? { contextItems: [item] } : {}) },
      {
        onEvent: (e) => {
          if (e.type === "done" || e.type === "error")
            setDraft((current) => draftAfterAnswer(current, question, e.type));
          setThreadId((current) => nextThread(current, e));
          if (e.type === "text-delta")
            update(id, (t) => ({ answer: t.answer + e.delta, working: null }));
          else if (e.type === "tool-call")
            update(id, () => ({ working: "Checking your courses…" }));
          else if (e.type === "done") {
            recordAnswer();
            update(id, () => ({
              answer: e.message.content,
              message: e.message,
              working: null,
              done: true,
            }));
          } else if (e.type === "error")
            update(id, () => ({
              error: threadId && isGone(e) ? CHAT_GONE : e.message,
              working: null,
              done: true,
            }));
        },
        onError: (err) => {
          setThreadId((current) => nextThread(current, err));
          update(id, () => ({
            error: threadId && isGone(err) ? CHAT_GONE : errorMessage(err),
            working: null,
            done: true,
          }));
        },
        onEnd: () =>
          update(id, (t) => ({
            done: true,
            working: null,
            ...(t.answer || t.error ? {} : { error: "No answer came back." }),
          })),
      },
    );
  };

  const stop = () => {
    if (threadId && transport.status.kind === "open")
      void transport.call("chat.cancel", { threadId }).catch(() => undefined);
    stopRef.current?.();
    setTurns((list) => list.map((t) => (t.done ? t : { ...t, done: true, working: null })));
  };

  const renderers: ChatMarkdownRenderers = {
    cite: () => null,
    material: (materialId, page) =>
      onOpenMaterial ? (
        <button
          type="button"
          onClick={() => onOpenMaterial(materialId, page)}
          className="mx-0.5 inline-flex cursor-pointer items-center rounded bg-primary/10 px-1.5 text-[0.75rem] font-medium text-primary"
        >
          p.{page}
        </button>
      ) : (
        <span className="mx-0.5 inline-flex items-center rounded bg-primary/10 px-1.5 text-[0.75rem] font-medium text-primary">
          p.{page}
        </span>
      ),
  };

  return (
    <aside
      className={cx(
        "absolute inset-y-0 right-0 z-40 flex flex-col bg-background",
        full ? "left-0" : "hz-safe-top w-[min(27rem,94vw)] border-l border-border shadow-2xl",
      )}
    >
      <div className="flex h-12 flex-none items-center gap-2 px-3">
        <Sparkles className="size-4 text-primary" />
        <h2 className="flex-1 text-[0.95rem] font-semibold tracking-tight">Ask Hayzen</h2>
        {!full && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent"
          >
            <X className="size-4.5" />
          </button>
        )}
      </div>

      <div
        ref={scroller}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-4"
      >
        {turns.length === 0 && !selection && (
          <p className="pt-6 text-center text-sm text-muted-foreground">
            {full
              ? "Ask about your deadlines, grades or anything in your course files."
              : "Pick the lasso and circle anything, a slide or your own notes, to ask about it."}
          </p>
        )}
        {turns.map((t) => (
          <div key={t.id} className="space-y-2.5">
            <div className="ml-8 rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 text-sm">
              {t.selection && <SelectionPreview item={t.selection} compact />}
              {t.question}
            </div>
            {t.answer && (
              <ChatMarkdown
                content={t.answer}
                renderers={{
                  ...renderers,
                  lesson: t.message?.study
                    ? {
                        message: t.message,
                        ask,
                        save: async (input) => {
                          const message = await transport.call("study.record", input);
                          update(t.id, () => ({ message }));
                        },
                      }
                    : undefined,
                }}
                streaming={!t.done}
              />
            )}
            {t.working && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> {t.working}
              </p>
            )}
            {!t.done && !t.answer && !t.working && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Mascot pose="thinking" className="-my-2 size-10" /> Thinking…
              </p>
            )}
            {t.error && (
              <p className="rounded-lg bg-error-surface px-3 py-2 text-xs text-destructive-foreground">
                {t.error}
              </p>
            )}
          </div>
        ))}
        {turns.length > 0 && (
          <p className="text-center text-[0.7rem] text-muted-foreground/80">
            This conversation is also in Ask Hayzen on your computer.
          </p>
        )}
      </div>

      <div className={cx("flex-none border-t border-border/70 p-3", !full && "hz-safe-bottom")}>
        {selection && (
          <div className="mb-2">
            <SelectionPreview item={selection} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={running || !online}
                  onClick={() => ask(q)}
                  className="h-8 cursor-pointer rounded-full bg-primary/10 px-3 text-xs font-medium text-primary disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {!online && (
          <p role="status" className="mb-2 text-xs text-muted-foreground">
            Connect to your computer to ask. Your draft will stay here.
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={1}
            placeholder={
              selection
                ? "Ask about what you circled…"
                : turns.length === 0
                  ? "Ask Hayzen…"
                  : "Ask a follow-up…"
            }
            className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2.5 text-base outline-none focus:border-ring"
          />
          {running ? (
            <button
              type="button"
              onClick={stop}
              aria-label="Stop"
              className="grid size-11 flex-none cursor-pointer place-items-center rounded-xl bg-muted text-foreground"
            >
              <Square className="size-4" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Ask"
              disabled={!online || !draft.trim()}
              className="grid size-11 flex-none cursor-pointer place-items-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
            >
              <ArrowUp className="size-5" />
            </button>
          )}
        </form>
      </div>
    </aside>
  );
}

function SelectionPreview({
  item,
  compact = false,
}: {
  readonly item: ChatContextItem;
  readonly compact?: boolean;
}) {
  return (
    <div className={cx("flex gap-2.5", compact ? "mb-2" : "rounded-xl bg-muted/60 p-2")}>
      {item.image && (
        <img
          src={item.image}
          alt="What you circled"
          className={cx(
            "flex-none rounded-md bg-white object-contain ring-1 ring-black/10",
            compact ? "max-h-24 max-w-40" : "max-h-28 max-w-44",
          )}
        />
      )}
      {!compact && (
        <div className="min-w-0 text-xs">
          <p className="truncate font-medium">
            {item.label}
            {item.pageNumber ? ` · p.${item.pageNumber}` : ""}
          </p>
          {item.excerpt && (
            <p className="mt-0.5 line-clamp-3 text-muted-foreground">{item.excerpt}</p>
          )}
        </div>
      )}
    </div>
  );
}
