import type { ChatContextItem, Course, CourseId, CourseMaterial, DeskView, MaterialAnnotation, MaterialId, NoteFolder, NotebookPaper, SemesterView } from "@hayzen/contracts";
import { buildDayTimeline, clockToMinutes, getLocalParts, selectToday, type DayEntry } from "@hayzen/core";
import { BookOpen, Columns2, LassoSelect, MonitorDown, PanelLeft, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COURSE_COLOR, cx } from "~/lib/format";
import { isLassoSelection, lassoBounds, renderLassoImage, selectionContextItem, textInLasso, type LassoPoint } from "~/lib/lasso";
import { acquirePdf, pageTextRuns } from "~/pdf/pdfjs";
import { errorMessage, type LiveRpcClient, type TransportStatus } from "~/rpc/client";
import { AnnotationSync, useAnnotations, usePendingCount } from "./annotations";
import { AskPanel } from "./AskPanel";
import { classBar, classMaterials, clockOf, todaysNotebookTitle, useClock, type ClassBar } from "./classMode";
import { useInkActions } from "./inkActions";
import { useSystemUndo } from "./systemUndo";
import { DEFAULT_TOOL, type Tool } from "./InkSurface";
import { PEN_COLORS, PEN_WIDTHS } from "./ink";
import { isWritable, Library, needsDownload } from "./Library";
import { MaterialDocument, NotebookDocument, Notice, type WritingProps } from "./MaterialDocument";
import { NoteSheet, type NoteDraft } from "./NoteSheet";
import type { PageStackHandle } from "./PageStack";
import { pen } from "./palm";
import { clampRatio, closePane, EmptyPane, PaneBar, PaneFrame, SplitDivider, toggleSplit, type Side } from "./Panes";
import { TodayMenu } from "./TodayMenu";
import { Toolbar, ToolButton } from "./Toolbar";

const OPEN_KEY = "hayzen.ipad.open";
const RIGHT_KEY = "hayzen.ipad.openRight";
const SPLIT_KEY = "hayzen.ipad.split";
const RATIO_KEY = "hayzen.ipad.splitRatio";
const FINGER_KEY = "hayzen.ipad.fingerDraws";
const PENCIL_KEY = "hayzen.ipad.pencilSeen";
/** The desktop drops a view it hasn't heard about for a while, so re-announce while idle. */
const HEARTBEAT_MS = 60_000;
const ANNOUNCE_MS = 120;

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function useStatus(transport: LiveRpcClient): TransportStatus {
  const [status, setStatus] = useState(transport.status);
  useEffect(() => transport.onStatus(setStatus), [transport]);
  return status;
}

const SIDES: ReadonlyArray<Side> = ["left", "right"];

export function Workspace({ transport }: { readonly transport: LiveRpcClient }) {
  const status = useStatus(transport);
  const statusRef = useRef(status);
  statusRef.current = status;
  const sync = useMemo(() => new AnnotationSync(transport), [transport]);
  const pending = usePendingCount(sync);

  // ── Semester + files ──
  const [semester, setSemester] = useState<SemesterView | null>(null);
  const courses: ReadonlyArray<Course> = semester?.courses ?? [];
  const [materials, setMaterials] = useState<ReadonlyArray<CourseMaterial>>([]);
  const [folders, setFolders] = useState<ReadonlyArray<NoteFolder>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [semester, list, folderList] = await Promise.all([
        transport.call("semester.get"),
        transport.call("materials.list", {}),
        transport.call("folders.list", {}),
      ]);
      setSemester(semester);
      setMaterials(list);
      setFolders(folderList);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [transport]);
  useEffect(() => {
    void reload();
    return transport.subscribe("semester.subscribe", {}, () => void reload());
  }, [transport, reload]);
  const replaceMaterial = (fresh: CourseMaterial) =>
    setMaterials((list) => (list.some((x) => x.id === fresh.id) ? list.map((x) => (x.id === fresh.id ? fresh : x)) : [fresh, ...list]));

  // ── What's open: one document, or a lecture and your notes side by side ──
  const [ids, setIds] = useState<Readonly<Record<Side, string | null>>>(() => ({ left: readPref(OPEN_KEY), right: readPref(RIGHT_KEY) }));
  const [split, setSplitState] = useState(() => readPref(SPLIT_KEY) === "1");
  const [focus, setFocus] = useState<Side>("left");
  const [ratio, setRatioState] = useState(() => clampRatio(Number(readPref(RATIO_KEY)) || 0.5));
  const [pages, setPages] = useState<Readonly<Record<Side, number>>>({ left: 1, right: 1 });
  const [libraryOpen, setLibraryOpen] = useState(() => !readPref(OPEN_KEY));
  const [downloading, setDownloading] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const splitRef = useRef<HTMLDivElement>(null);

  const docs: Readonly<Record<Side, CourseMaterial | null>> = {
    left: materials.find((m) => m.id === ids.left) ?? null,
    right: split ? (materials.find((m) => m.id === ids.right) ?? null) : null,
  };
  const annotations: Readonly<Record<Side, ReadonlyArray<MaterialAnnotation>>> = {
    left: useAnnotations(sync, docs.left?.id ?? null),
    right: useAnnotations(sync, docs.right?.id ?? null),
  };
  const activeSide: Side = split ? focus : "left";
  const courseOf = (m: CourseMaterial | null) => courses.find((c) => c.id === m?.courseId);

  const stacks = useRef<Record<Side, PageStackHandle | null>>({ left: null, right: null });
  const positions = useRef<Record<Side, { page: number; offset: number }>>({ left: { page: 1, offset: 0 }, right: { page: 1, offset: 0 } });

  const show = (side: Side, id: string | null, page = 1) => {
    setIds((prev) => ({ ...prev, [side]: id }));
    writePref(side === "left" ? OPEN_KEY : RIGHT_KEY, id);
    positions.current[side] = { page, offset: 0 };
    setPages((prev) => ({ ...prev, [side]: page }));
  };

  const open = async (m: CourseMaterial, page = 1, side: Side = activeSide) => {
    setActionError(null);
    if (needsDownload(m)) {
      setDownloading((s) => new Set(s).add(m.id));
      try {
        replaceMaterial(await transport.call("materials.download", { id: m.id }));
      } catch (err) {
        setActionError(`${m.title}: ${errorMessage(err)}`);
        return;
      } finally {
        setDownloading((s) => {
          const next = new Set(s);
          next.delete(m.id);
          return next;
        });
      }
    }
    setLibraryOpen(false);
    if (docs[side]?.id === m.id) stacks.current[side]?.scrollToPage(page);
    else show(side, m.id, page);
  };

  const applyPanes = (next: ReturnType<typeof closePane>, leftPage?: number) => {
    if (next.left !== ids.left) show("left", next.left, leftPage ?? 1);
    if (next.right !== ids.right) show("right", next.right);
    setSplitState(next.split);
    writePref(SPLIT_KEY, next.split ? "1" : "0");
    setFocus(next.focus);
  };
  const setSplit = (on: boolean) => applyPanes(toggleSplit({ left: ids.left, right: ids.right, split, focus }, on));
  const closeSide = (side: Side) =>
    applyPanes(closePane({ left: ids.left, right: ids.right, split, focus }, side), side === "left" ? positions.current.right.page : undefined);
  const setRatio = (r: number) => {
    setRatioState(r);
    writePref(RATIO_KEY, r.toFixed(3));
  };

  // ── Desk link: tell the computer what's open, live ──
  const openRef = useRef<Record<Side, string | null>>({ left: null, right: null });
  openRef.current = { left: docs.left?.id ?? null, right: docs.right?.id ?? null };
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announce = useCallback(() => {
    if (announceTimer.current) return;
    announceTimer.current = setTimeout(() => {
      announceTimer.current = null;
      if (statusRef.current.kind !== "open") return;
      const panes = SIDES.flatMap((side) => {
        const id = openRef.current[side];
        const at = positions.current[side];
        return id ? [{ materialId: id as MaterialId, pageNumber: at.page, offset: Math.round(at.offset * 1000) / 1000 }] : [];
      });
      if (panes.length > 0) void transport.call("desk.update", { panes }).catch(() => undefined);
    }, ANNOUNCE_MS);
  }, [transport]);
  useEffect(() => {
    announce();
    const beat = setInterval(announce, HEARTBEAT_MS);
    return () => clearInterval(beat);
  }, [announce, docs.left?.id, docs.right?.id, status.kind]);
  useEffect(() => () => clearTimeout(announceTimer.current ?? undefined), []);

  const track = useMemo(() => {
    const make = (side: Side) => ({
      onVisiblePage: (page: number) => setPages((prev) => (prev[side] === page ? prev : { ...prev, [side]: page })),
      onPosition: (page: number, offset: number) => {
        positions.current[side] = { page, offset };
        announce();
      },
      handleRef: (h: PageStackHandle | null) => {
        stacks.current[side] = h;
      },
    });
    return { left: make("left"), right: make("right") };
  }, [announce]);

  // …and hear what the computer has open, for "Open from computer".
  const [desk, setDesk] = useState<DeskView | null>(null);
  useEffect(() => transport.subscribe("desk.subscribe", {}, (view) => view.deviceId === "desktop" && setDesk(view)), [transport]);
  const deskPane = desk?.panes[0];
  const deskDoc = deskPane ? materials.find((m) => m.id === deskPane.materialId && isWritable(m)) : undefined;
  // Already on screen on either side? Then there's nothing to bring over.
  const deskIsHere = Boolean(deskDoc && deskPane && (split ? SIDES : (["left"] as const)).some((side) => docs[side]?.id === deskDoc.id && pages[side] === deskPane.pageNumber));

  // ── Notebooks and folders ──
  const [sheet, setSheet] = useState<NoteDraft | null>(null);
  // `undefined` is a real choice here: the library's "No class" section.
  const newNotebook = (courseId: CourseId | undefined, folderId?: NoteFolder["id"]) =>
    setSheet({ kind: "notebook", title: `${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })} notes`, courseId, folderId, paper: "lined" });
  const saveDraft = async (d: NoteDraft) => {
    if (d.kind === "folder") {
      const saved = await transport.call("folders.save", { ...(d.id ? { id: d.id } : {}), name: d.name, ...(d.courseId ? { courseId: d.courseId } : {}) });
      setFolders((list) => [saved, ...list.filter((f) => f.id !== saved.id)]);
      return;
    }
    if (d.id) {
      replaceMaterial(await transport.call("notebooks.update", { id: d.id, title: d.title, courseId: d.courseId ?? null, folderId: d.folderId ?? null }));
      return;
    }
    const created = await transport.call("notebooks.create", {
      title: d.title,
      paper: d.paper,
      ...(d.courseId ? { courseId: d.courseId } : {}),
      ...(d.folderId ? { folderId: d.folderId } : {}),
    });
    replaceMaterial(created);
    void open(created);
  };
  const deleteDraft = async (d: NoteDraft) => {
    if (!d.id) return;
    if (d.kind === "folder") {
      await transport.call("folders.delete", { id: d.id });
      setFolders((list) => list.filter((f) => f.id !== d.id));
      await reload();
      return;
    }
    await transport.call("notebooks.delete", { id: d.id });
    setMaterials((list) => list.filter((m) => m.id !== d.id));
    for (const side of SIDES) if (ids[side] === d.id) show(side, null);
  };
  const addPage = async (side: Side, notebook: CourseMaterial, paper: NotebookPaper) => {
    setActionError(null);
    const notebookPages = [...(notebook.notebook?.pages ?? []), { paper }];
    try {
      replaceMaterial(await transport.call("notebooks.update", { id: notebook.id, pages: notebookPages }));
      requestAnimationFrame(() => stacks.current[side]?.scrollToPage(notebookPages.length));
    } catch (err) {
      setActionError(`Couldn't add a page: ${errorMessage(err)}`);
    }
  };

  // ── Class mode: the class on now, and its lecture beside today's notes in one tap ──
  const now = useClock();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const bar = useMemo(() => (semester ? classBar(selectToday(semester, now, tz).nextClass, getLocalParts(now, tz).minutesOfDay) : null), [semester, now, tz]);
  const local = getLocalParts(now, tz);
  const today = useMemo(() => (semester ? buildDayTimeline(semester, local.date, now, tz) : []), [semester, local.date, now, tz]);
  const barCourse = bar?.class.course;
  const barPair = barCourse ? classMaterials(materials, barCourse.id, todaysNotebookTitle(now)) : null;
  const barOpen = Boolean(
    barPair?.notebook &&
      (barPair.lecture ? ids.left === barPair.lecture.id && split && ids.right === barPair.notebook.id : ids.left === barPair.notebook.id),
  );
  const openClass = async () => {
    if (!barCourse || !barPair) return;
    setActionError(null);
    try {
      let notebook = barPair.notebook;
      if (!notebook) {
        notebook = await transport.call("notebooks.create", { title: todaysNotebookTitle(now), paper: "lined", courseId: barCourse.id });
        replaceMaterial(notebook);
      }
      if (!barPair.lecture) {
        applyPanes({ left: notebook.id, right: null, split: false, focus: "left" });
        return;
      }
      await open(barPair.lecture, 1, "left");
      applyPanes({ left: barPair.lecture.id, right: notebook.id, split: true, focus: "right" });
    } catch (err) {
      setActionError(`Couldn't open ${barCourse.code}: ${errorMessage(err)}`);
    }
  };

  // ── Tools ──
  const [tool, setTool] = useState<Tool>(DEFAULT_TOOL);
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0]);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
  const [highlighter, setHighlighter] = useState(0);
  const [fingerDraws, setFingerDraws] = useState(() => readPref(FINGER_KEY) === "1");
  // The first time a Pencil ever writes, fingers go back to scrolling, so a resting hand can't draw.
  // Turning finger writing back on after that is the student's call.
  useEffect(
    () =>
      pen.subscribe(() => {
        if (!pen.isDown || readPref(PENCIL_KEY)) return;
        writePref(PENCIL_KEY, "1");
        setFingerDraws(false);
        writePref(FINGER_KEY, "0");
      }),
    [],
  );
  // The ink's undo is mirrored into iPadOS's, so the system gestures and the Pencil palette work.
  const systemUndo = useRef<{ record: () => void } | null>(null);
  const ink = useInkActions(sync, () => systemUndo.current?.record());
  systemUndo.current = useSystemUndo(ink.undo, ink.redo);

  // ── Lasso → Ask Hayzen ──
  const [askOpen, setAskOpen] = useState(false);
  const [selection, setSelection] = useState<ChatContextItem | null>(null);
  const lasso = async (side: Side, m: CourseMaterial, page: number, points: ReadonlyArray<LassoPoint>) => {
    const scope = split ? document.querySelector(`[data-pane="${side}"]`) : document;
    const pageEl = scope?.querySelector<HTMLElement>(`[data-stack-page="${page}"]`);
    const aspect = pageEl ? pageEl.offsetHeight / Math.max(1, pageEl.offsetWidth) : 11 / 8.5;
    if (!isLassoSelection(points, aspect)) return;
    const box = lassoBounds(points);
    const source = pageEl?.querySelector<HTMLCanvasElement>("canvas[data-pdf-canvas]") ?? pageEl?.querySelector("img") ?? null;
    const image = renderLassoImage({ source, annotations: annotations[side].filter((a) => a.pageNumber === page), box, aspect });
    let text = "";
    if (m.mimeType === "application/pdf" && m.sha256) {
      const pdf = acquirePdf(transport.fileUrl(m.sha256) ?? "");
      try {
        text = textInLasso(await pageTextRuns(await (await pdf.promise).getPage(page)), points);
      } catch {
        // The picture still carries it.
      } finally {
        pdf.release();
      }
    }
    setSelection(selectionContextItem({ material: m, course: courseOf(m), pageNumber: page, text, image }));
    setAskOpen(true);
  };

  const renderDoc = (side: Side): ReactNode => {
    const m = docs[side];
    if (!m) return null;
    const writing: WritingProps = {
      annotations: annotations[side],
      tool,
      fingerDraws,
      onStroke: (n, s) => (s.tool.kind === "lasso" ? void lasso(side, m, n, s.points) : ink.stroke(m, n, s)),
      onErase: ink.erase,
      ...track[side],
      // Read once on mount, so a pane that remounts (split toggled) comes back where you were.
      initialPage: positions.current[side].page,
    };
    if (m.sourceKind === "notebook" && m.notebook) {
      return <NotebookDocument key={m.id} pages={m.notebook.pages} onAddPage={(paper) => void addPage(side, m, paper)} {...writing} />;
    }
    const fileUrl = m.sha256 ? transport.fileUrl(m.sha256) : null;
    if (!isWritable(m) || !fileUrl) return <Notice>{needsDownload(m) ? "This file isn't downloaded yet." : "Open this file on your computer."}</Notice>;
    return <MaterialDocument key={m.id} material={m} fileUrl={fileUrl} {...writing} />;
  };

  let body: ReactNode;
  if (split) {
    const rightCourse = courseOf(docs.left);
    body = (
      <div ref={splitRef} className="relative flex min-h-0 flex-1">
        <PaneFrame side="left" onFocus={() => setFocus("left")} style={{ width: `${ratio * 100}%` }} className="flex-none">
          <PaneBar material={docs.left} course={courseOf(docs.left)} page={pages.left} focused={focus === "left"} onClose={() => closeSide("left")} />
          {docs.left ? (
            renderDoc("left")
          ) : (
            <EmptyPane
              course={undefined}
              heading="Open on this side"
              notebooks={[]}
              onOpen={(m) => void open(m, 1, "left")}
              onNew={() => {
                setFocus("left");
                newNotebook(docs.right?.courseId);
              }}
              onLibrary={() => {
                setFocus("left");
                setLibraryOpen(true);
              }}
            />
          )}
        </PaneFrame>
        <SplitDivider container={splitRef} ratio={ratio} onRatio={setRatio} />
        <PaneFrame side="right" onFocus={() => setFocus("right")} className="flex-1">
          <PaneBar material={docs.right} course={courseOf(docs.right)} page={pages.right} focused={focus === "right"} onClose={() => closeSide("right")} />
          {docs.right ? (
            renderDoc("right")
          ) : (
            <EmptyPane
              course={rightCourse}
              heading={docs.left?.sourceKind === "notebook" ? "Open on this side" : undefined}
              notebooks={materials
                .filter((m) => m.sourceKind === "notebook" && m.courseId === docs.left?.courseId && m.id !== docs.left?.id)
                .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))}
              onOpen={(m) => void open(m, 1, "right")}
              onNew={() => {
                setFocus("right");
                newNotebook(docs.left?.courseId);
              }}
              onLibrary={() => {
                setFocus("right");
                setLibraryOpen(true);
              }}
            />
          )}
        </PaneFrame>
      </div>
    );
  } else if (docs.left) {
    body = renderDoc("left");
  } else {
    body = (
      <Notice>
        <span className="flex flex-col items-center gap-3 text-center">
          <BookOpen className="size-6" />
          {loadError ?? "Open a lecture or notebook from the library."}
        </span>
      </Notice>
    );
  }

  const single = split ? null : docs.left;
  const singleCourse = courseOf(single);
  const color = singleCourse ? COURSE_COLOR[singleCourse.color] : null;

  return (
    <div className="relative flex h-full flex-col bg-background text-foreground">
      <header className="hz-safe-top relative z-30 flex-none border-b border-border/70 bg-background/95 backdrop-blur">
        {bar?.kind === "now" && <span aria-hidden className={cx("absolute inset-y-0 left-0 w-1", bar.class.course && COURSE_COLOR[bar.class.course.color].bar)} />}
        <div className={cx("flex items-center gap-1.5 px-2", bar ? "h-16" : "h-14")}>
          <ToolButton icon={PanelLeft} label="Library" onClick={() => setLibraryOpen(true)} />
          <div className="min-w-0 flex-1 pl-1">
            {single && (
              <>
                <p className="flex min-w-0 items-center gap-2 text-[0.95rem] leading-tight">
                  {singleCourse && <span className={cx("flex-none rounded px-1.5 py-0.5 font-mono text-xs font-semibold", color?.chip)}>{singleCourse.code}</span>}
                  <span className="truncate font-semibold">{single.title}</span>
                </p>
              </>
            )}
            {!single && bar?.class.course && (
              <p className="flex min-w-0 items-center gap-2 text-[0.95rem] leading-tight">
                <span className={cx("flex-none rounded px-1.5 py-0.5 font-mono text-xs font-semibold", COURSE_COLOR[bar.class.course.color].chip)}>{bar.class.course.code}</span>
                <span className="truncate font-semibold">
                  {bar.class.course.name} {bar.class.meeting.kind.toLowerCase()}
                </span>
              </p>
            )}
            {bar && <ClassLine bar={bar} opened={barOpen} hasLecture={Boolean(barPair?.lecture)} onOpen={() => void openClass()} />}
          </div>
          <NextUp today={today} nowMin={local.minutesOfDay} current={bar?.class.meeting.id} />
          {deskDoc && deskPane && !deskIsHere && (
            <button
              type="button"
              onClick={() => void open(deskDoc, deskPane.pageNumber)}
              title={`Open ${deskDoc.title}, page ${deskPane.pageNumber}, from your computer`}
              className="flex h-9 max-w-56 flex-none cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-muted-foreground ring-1 ring-border hover:bg-accent hover:text-foreground"
            >
              <MonitorDown className="size-4 flex-none" />
              <span className="truncate max-lg:hidden">{deskDoc.title}</span>
              <span className="lg:hidden">From computer</span>
            </button>
          )}
          {semester && (
            <TodayMenu transport={transport} semester={semester} today={today} nowMin={local.minutesOfDay} changes={semester.changes.filter((c) => c.status === "pending")} />
          )}
          <button
            type="button"
            onClick={() => setAskOpen(!askOpen)}
            aria-pressed={askOpen}
            className={cx("flex h-9 flex-none cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent", askOpen && "bg-accent")}
          >
            <Sparkles className="size-4" /> Ask
          </button>
          <ToolButton icon={Columns2} label={split ? "Show one side" : "Lecture and notes side by side"} active={split} onClick={() => setSplit(!split)} />
          <ConnectionDot status={status} pending={pending} />
        </div>
        {actionError && (
          <p className="border-t border-border/70 bg-error-surface px-4 py-1.5 text-xs text-destructive-foreground" role="alert">
            {actionError}
          </p>
        )}
      </header>

      {body}

      {(docs.left || docs.right) && (
        <div className="hz-safe-bottom pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-4">
          <div className="pointer-events-auto max-w-full overflow-x-auto rounded-2xl border border-border bg-background/95 px-1.5 py-1 shadow-lg backdrop-blur [scrollbar-width:none]">
                <Toolbar
                  tool={tool}
                  onTool={setTool}
                  penColor={penColor}
                  penWidth={penWidth}
                  highlighter={highlighter}
                  onPen={(c, w) => {
                    setPenColor(c);
                    setPenWidth(w);
                    setTool({ kind: "pen", color: c, width: w });
                  }}
                  onHighlighter={(i) => {
                    setHighlighter(i);
                    setTool({ kind: "highlighter", index: i });
                  }}
                  fingerDraws={fingerDraws}
                  onFingerDraws={(on) => {
                    setFingerDraws(on);
                    writePref(FINGER_KEY, on ? "1" : "0");
                  }}
                  canUndo={ink.canUndo}
                  canRedo={ink.canRedo}
                  onUndo={ink.undo}
                  onRedo={ink.redo}
                  extraTools={<ToolButton icon={LassoSelect} label="Lasso: circle anything to ask about it" active={tool.kind === "lasso"} onClick={() => setTool({ kind: "lasso" })} />}
                />
          </div>
        </div>
      )}
      {single && (
        <span className="pointer-events-none absolute bottom-5 left-4 z-30 rounded-full border border-border bg-background/95 px-3 py-1 text-xs tabular-nums text-muted-foreground shadow-sm">
          {pages.left} / {single.notebook?.pages.length ?? (single.pageCount || "?")}
        </span>
      )}

      {libraryOpen && (
        <div className="absolute inset-0 z-40 flex">
          <Library
            courses={courses}
            materials={materials}
            folders={folders}
            activeId={docs[activeSide]?.id ?? null}
            downloading={downloading}
            onOpen={(m) => void open(m)}
            onClose={() => setLibraryOpen(false)}
            onNewNotebook={(courseId, folderId) => newNotebook(courseId, folderId)}
            onNewFolder={(courseId) => setSheet({ kind: "folder", name: "", courseId })}
            onEditNotebook={(m) => setSheet({ kind: "notebook", id: m.id, title: m.title, courseId: m.courseId, folderId: m.folderId, paper: "lined" })}
            onEditFolder={(f) => setSheet({ kind: "folder", id: f.id, name: f.name, courseId: f.courseId })}
          />
          <button type="button" aria-label="Close library" className="flex-1 cursor-default bg-black/25" onClick={() => setLibraryOpen(false)} />
        </div>
      )}

      {askOpen && (
        <AskPanel
          transport={transport}
          selection={selection}
          onSelectionUsed={() => setSelection(null)}
          onOpenMaterial={(id, page) => {
            const m = materials.find((x) => x.id === id);
            if (m && isWritable(m)) void open(m, page);
          }}
          onClose={() => {
            setAskOpen(false);
            setSelection(null);
          }}
        />
      )}

      {sheet && <NoteSheet draft={sheet} courses={courses} folders={folders} onSave={saveDraft} onDelete={deleteDraft} onClose={() => setSheet(null)} />}
    </div>
  );
}

/** Under the title while a class is on: where, when it ends, and the one tap that opens its lecture and notes. */
function ClassLine({ bar, opened, hasLecture, onOpen }: { readonly bar: ClassBar; readonly opened: boolean; readonly hasLecture: boolean; readonly onOpen: () => void }) {
  const { meeting, course } = bar.class;
  return (
    <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span className={cx("flex flex-none items-center gap-1 rounded-full px-1.5 py-px font-medium", bar.kind === "now" ? "bg-success/12 text-success-foreground" : "bg-muted")}>
        <span className={cx("size-1.5 rounded-full", bar.kind === "now" ? "bg-success" : "bg-muted-foreground")} />
        {bar.kind === "now" ? "In class" : bar.startsIn <= 0 ? "Starting" : `In ${bar.startsIn} min`}
      </span>
      <span className="min-w-0 truncate tabular-nums">
        {course && bar.kind === "soon" ? `${course.code} · ` : ""}
        {meeting.location ? `${meeting.location} · ` : ""}
        ends {clockOf(clockToMinutes(meeting.endTime))}
        {bar.kind === "now" ? ` · ${bar.minutesLeft} min left` : ""}
      </span>
      {!opened && (
        <button type="button" onClick={onOpen} className="flex-none cursor-pointer font-medium text-foreground underline-offset-2 hover:underline">
          {hasLecture ? `Open ${course?.code ?? "class"} lecture and notes` : "Open today's notes"}
        </button>
      )}
    </p>
  );
}

/** What follows: the next class today, and work due later today. */
function NextUp({ today, nowMin, current }: { readonly today: ReadonlyArray<DayEntry>; readonly nowMin: number; readonly current: string | undefined }) {
  const next = today.find((e): e is DayEntry & { kind: "class" } => e.kind === "class" && e.status === "upcoming" && e.meeting.id !== current);
  const due = today.find((e): e is DayEntry & { kind: "due" } => e.kind === "due" && (e.atMin === null || e.atMin >= nowMin));
  if (!next && !due) return null;
  return (
    <div className="max-w-72 min-w-0 flex-none pr-1 text-right text-xs leading-snug max-lg:hidden [&>p]:truncate">
      {next && (
        <p className="text-muted-foreground">
          Next: <span className="font-medium text-foreground">{next.course?.code} {next.meeting.kind}</span> {clockOf(next.startMin)}
          {next.meeting.location ? `, ${next.meeting.location}` : ""}
        </p>
      )}
      {due && (
        <p className="font-medium text-destructive-foreground">
          {due.course?.code} {due.assessment.title} due {due.atMin === null ? "today" : due.atMin >= 17 * 60 ? "tonight" : `at ${clockOf(due.atMin)}`}
        </p>
      )}
    </div>
  );
}

function ConnectionDot({ status, pending }: { readonly status: TransportStatus; readonly pending: number }) {
  const online = status.kind === "open";
  const label = online
    ? pending > 0
      ? `Syncing ${pending}…`
      : "Synced with your computer"
    : `Not connected to your computer${pending > 0 ? ` · ${pending} waiting` : ""}`;
  return (
    <span className="flex flex-none items-center gap-1.5 px-2 text-xs text-muted-foreground" title={label} role="status" aria-label={label}>
      <span className={cx("size-2 rounded-full", online ? (pending > 0 ? "bg-amber-400" : "bg-emerald-500") : "bg-red-500")} />
      {!online && <span className="hidden sm:inline">{pending > 0 ? `Offline · ${pending}` : "Offline"}</span>}
    </span>
  );
}
