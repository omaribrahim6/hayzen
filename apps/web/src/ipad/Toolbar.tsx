import { Eraser, Hand, Highlighter, PenLine, Redo2, Undo2, type LucideIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { cx } from "~/lib/format";
import { HIGHLIGHTERS, PEN_COLORS, PEN_WIDTHS } from "./ink";
import type { Tool } from "./InkSurface";

/**
 * Tools for the page in front of you: pen, highlighter, eraser, then the options of the pen or
 * highlighter, always in the same spot. Undo and redo stay one tap away.
 */
export function Toolbar({
  tool,
  onTool,
  penColor,
  penWidth,
  highlighter,
  onPen,
  onHighlighter,
  fingerDraws,
  onFingerDraws,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  extraTools,
}: {
  readonly tool: Tool;
  readonly onTool: (tool: Tool) => void;
  readonly penColor: string;
  readonly penWidth: number;
  readonly highlighter: number;
  readonly onPen: (color: string, width: number) => void;
  readonly onHighlighter: (index: number) => void;
  readonly fingerDraws: boolean;
  readonly onFingerDraws: (on: boolean) => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly extraTools?: ReactNode;
}) {
  // The pen or highlighter whose options show: the one in hand, else the last one used.
  const lastInk = useRef<"pen" | "highlighter">("pen");
  if (tool.kind === "pen" || tool.kind === "highlighter") lastInk.current = tool.kind;
  const inkKind = lastInk.current;
  const writing = tool.kind === inkKind;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5 rounded-[13px] border-[1.5px] border-border bg-muted p-0.5">
        <ToolButton icon={PenLine} label="Pen" active={tool.kind === "pen"} onClick={() => onTool({ kind: "pen", color: penColor, width: penWidth })} />
        <ToolButton icon={Highlighter} label="Highlighter" active={tool.kind === "highlighter"} onClick={() => onTool({ kind: "highlighter", index: highlighter })} />
        <ToolButton icon={Eraser} label="Eraser" active={tool.kind === "eraser"} onClick={() => onTool({ kind: "eraser" })} />
        {extraTools}
      </div>

      {/* Both option sets share one grid cell, so the slot is always as wide as the widest and
          nothing after it moves when you change tools. The eraser and lasso keep showing the last
          pen or highlighter's options, dimmed: one tap picks it back up. */}
      <div className={cx("grid pl-1 transition-opacity", !writing && "opacity-45")}>
        <div className={cx("flex items-center gap-0.5 [grid-area:1/1]", inkKind !== "pen" && "invisible")} inert={inkKind !== "pen"}>
          {PEN_COLORS.map((c) => (
            <Swatch key={c} color={c} active={penColor === c} label="Pen colour" onClick={() => onPen(c, penWidth)} />
          ))}
          <span aria-hidden className="mx-1 h-6 w-[1.5px] bg-border" />
          {PEN_WIDTHS.map((w, i) => (
            <button
              key={w}
              type="button"
              aria-label={["Fine", "Medium", "Bold"][i]}
              aria-pressed={penWidth === w}
              onClick={() => onPen(penColor, w)}
              className={cx("grid size-9 cursor-pointer place-items-center rounded-[9px]", penWidth === w ? "bg-(--surface-raised) ring-[1.5px] ring-input ring-inset" : "hover:bg-accent/60")}
            >
              <span className="rounded-full bg-foreground/80" style={{ width: 4 + i * 3, height: 4 + i * 3 }} />
            </button>
          ))}
        </div>
        <div className={cx("flex items-center gap-0.5 [grid-area:1/1]", inkKind !== "highlighter" && "invisible")} inert={inkKind !== "highlighter"}>
          {HIGHLIGHTERS.map((h, i) => (
            <Swatch key={h.color} color={h.ink} active={highlighter === i} label={`${h.label} highlighter`} title={h.label} onClick={() => onHighlighter(i)} />
          ))}
        </div>
      </div>

      <span aria-hidden className="mx-1 h-6 w-[1.5px] bg-border" />
      <ToolButton icon={Undo2} label="Undo" disabled={!canUndo} onClick={onUndo} />
      <ToolButton icon={Redo2} label="Redo" disabled={!canRedo} onClick={onRedo} />
      <ToolButton icon={Hand} label={fingerDraws ? "Finger writes (tap to scroll with finger)" : "Finger scrolls (tap to write with finger)"} active={fingerDraws} onClick={() => onFingerDraws(!fingerDraws)} />
    </div>
  );
}

export function ToolButton({
  icon: Icon,
  label,
  active = false,
  disabled = false,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "grid size-9 cursor-pointer place-items-center rounded-[10px] border-[1.5px] transition-colors disabled:cursor-default disabled:opacity-35",
        active ? "border-input bg-(--surface-raised) text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-[18px]" />
    </button>
  );
}

function Swatch({ color, active, label, title, onClick }: { readonly color: string; readonly active: boolean; readonly label: string; readonly title?: string; readonly onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={title} aria-pressed={active} onClick={onClick} className="grid size-9 cursor-pointer place-items-center rounded-lg">
      <span
        className={cx("size-5 rounded-full", active ? "ring-[1.5px] ring-foreground/75 ring-offset-2 ring-offset-card" : "ring-[1.5px] ring-input")}
        style={{ background: color }}
      />
    </button>
  );
}
