import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AnnotationId,
  MaterialAnnotation,
  MaterialId,
  OfflineStroke,
} from "@hayzen/contracts";
import { Button } from "~/components/ui/button";
import { errorMessage, type RpcTransport } from "~/rpc/client";
import { NotebookDocument, PdfDocument, type WritingProps } from "./MaterialDocument";
import {
  editPin,
  randomSuffix,
  readPdf,
  readPin,
  unpin,
  type Pin,
  type Scope,
} from "./offline-notebook-vault";
import { syncPin } from "./offline-pins";

function downloadDraft(v: Pin) {
  const data = JSON.stringify({ version: 1, title: v.notebook.title, draft: v.draft }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const el = document.createElement("a");
  el.download = "hayzen-offline-ink.json";
  el.href = url;
  document.body.append(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function OfflineNotebookDesk({
  scope,
  id,
  transport,
  online,
  onClose,
}: {
  scope: Scope;
  id: MaterialId;
  transport: RpcTransport;
  online: boolean;
  onClose: () => void;
}) {
  const [pin, setPin] = useState<Pin>();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const work = useRef(Promise.resolve());
  const run = useCallback((action: () => Promise<void>) => {
    work.current = work.current.then(action).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    let live = true;
    let link = "";
    run(async () => {
      const current = await readPin(scope, id);
      if (current.pdfBytes) {
        const blob = await readPdf(scope, id);
        if (!live) return;
        link = URL.createObjectURL(blob);
        setUrl(link);
      }
      if (live) setPin(current);
    });
    return () => {
      live = false;
      if (link) URL.revokeObjectURL(link);
    };
  }, [id, scope, run]);
  const sync = useCallback(() => {
    run(async () => {
      setPin(await syncPin(scope, id, transport));
      setError("");
    });
  }, [scope, id, transport, run]);
  useEffect(() => {
    if (!online || !(pin?.create || pin?.draft.length)) return;
    const timer = setTimeout(sync, 750);
    return () => clearTimeout(timer);
  }, [online, pin, sync]);

  const annotations: MaterialAnnotation[] = pin
    ? [
        ...pin.notebook.ink,
        ...pin.draft.map((d) => ({
          page: d.page,
          color: "purple" as const,
          rects: [],
          strokes: [d.stroke],
        })),
      ].map((a, i) => ({
        id: ("preview_" + i) as AnnotationId,
        materialId: id,
        pageNumber: a.page,
        kind: "ink",
        layer: "student",
        tag: "note",
        color: a.color,
        rects: a.rects,
        strokes: a.strokes,
        createdAt: "2000-01-01T00:00:00Z",
        updatedAt: "2000-01-01T00:00:00Z",
      }))
    : [];
  const writing: WritingProps = {
    annotations,
    tool: { kind: "pen", color: "#1d4ed8", width: 0.003 },
    fingerDraws: true,
    onErase: () => undefined,
    onPosition: () => undefined,
    onVisiblePage: () => undefined,
    handleRef: () => undefined,
    onStroke: (page, s) => {
      if (!pin || s.tool.kind !== "pen") return;
      const stroke: OfflineStroke = {
        page,
        pageKey: pin.pdfBytes ? "pdf_" + page : pin.notebook.pages[page - 1]!.key,
        id: ("off_" + randomSuffix()) as AnnotationId,
        stroke: { points: s.points, width: s.tool.width, color: s.tool.color },
      };
      run(async () => {
        const current = await readPin(scope, id);
        setPin(await editPin(scope, current, (v) => ({ ...v, draft: [...v.draft, stroke] })));
      });
    },
  };
  return (
    <section className="absolute inset-0 z-50 flex flex-col bg-background text-foreground">
      <header className="hz-safe-top flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-sm">
        <h2 className="grow truncate font-semibold">{pin?.notebook.title}</h2>
        {pin && (
          <>
            <span>
              {pin.draft.length
                ? pin.draft.length + " waiting to sync"
                : pin.create
                  ? "Notebook waiting to sync"
                  : "Saved here"}
            </span>
            {!!pin.draft.length && (
              <>
                <Button
                  variant="ghost"
                  size="compact"
                  onClick={() =>
                    run(async () => {
                      setPin(
                        await editPin(scope, pin, (v) => ({ ...v, draft: v.draft.slice(0, -1) })),
                      );
                    })
                  }
                >
                  Undo
                </Button>
                <Button variant="ghost" size="compact" onClick={() => downloadDraft(pin)}>
                  Save recovery copy
                </Button>
              </>
            )}
            {online && (
              <Button variant="outline" size="compact" onClick={sync}>
                Sync
              </Button>
            )}
            <Button variant="ghost" size="compact" onClick={() => setConfirm(!confirm)}>
              Remove copy
            </Button>
          </>
        )}
        <Button variant="outline" size="compact" onClick={() => run(async () => onClose())}>
          Done
        </Button>
      </header>
      {confirm && (
        <button
          className="p-3"
          onClick={() =>
            run(async () => {
              await unpin(scope, id, true);
              onClose();
            })
          }
        >
          Delete local copy and any unsynced ink
        </button>
      )}
      {error && (
        <p className="p-2 text-sm" role="alert">
          {error}
        </p>
      )}
      {pin &&
        (pin.pdfBytes ? (
          url && <PdfDocument fileUrl={url} {...writing} />
        ) : (
          <NotebookDocument pages={pin.notebook.pages} {...writing} />
        ))}
    </section>
  );
}
