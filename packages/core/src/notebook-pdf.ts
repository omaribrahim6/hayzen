import type { CourseMaterial, MaterialAnnotation, NotebookPaper } from "@hayzen/contracts";
import { visibleNotebookAnnotations } from "./notebook-pages.js";

const W = 612;
const H = 792;
const POINT_BUDGET = 750_000;
const OBJECT_BUDGET = 20_000;
const tones = {
  yellow: "#facc15",
  green: "#4ade80",
  blue: "#60a5fa",
  red: "#f472b6",
  purple: "#7e22ce",
  gray: "#6b7280",
};
const n = (v: number) => (Number.isFinite(v) ? (+v.toFixed(3)).toString() : "0");
const pt = (x: number, y: number) =>
  n(Math.max(0, Math.min(1, x)) * W) + " " + n(H - Math.max(0, Math.min(1, y)) * H);
const safeNote = (s: string) =>
  "<FEFF" +
  Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join(
    "",
  ) +
  ">";

function color(css: string) {
  const h = css.match(/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i)?.[1];
  if (h) {
    const hex =
      h.length <= 4
        ? h
            .split("")
            .map((c) => c + c)
            .join("")
        : h;
    const channels = [0, 2, 4]
      .map((offset) => n(parseInt(hex.slice(offset, offset + 2), 16) / 255))
      .join(" ");
    return { rgb: channels, opacity: hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1 };
  }
  const m = css.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/,
  );
  if (m)
    return {
      rgb: m
        .slice(1, 4)
        .map((v) => n(Math.min(255, Number(v)) / 255))
        .join(" "),
      opacity: Number(m[4] ?? 1),
    };
  const named: Record<string, string> = {
    black: "0 0 0",
    white: "1 1 1",
    red: "1 0 0",
    blue: "0 0 1",
    green: "0 .5 0",
    yellow: "1 1 0",
    purple: ".5 0 .5",
    gray: ".5 .5 .5",
  };
  return { rgb: named[css.toLowerCase()] ?? "0.12 0.14 0.16", opacity: 1 };
}

function paper(p: NotebookPaper) {
  if (p === "blank") return "";
  const cmds = ["q 0.83 0.86 0.90 RG 0.65 w"];
  if (p === "dotted") {
    cmds.push("0.77 0.80 0.86 rg");
    for (let y = 24; y < H - 20; y += 18)
      for (let x = 24; x < W - 20; x += 18) cmds.push(`${x} ${y} 0.8 0.8 re f`);
  } else {
    for (let y = 24; y < H - 20; y += 18) cmds.push(`24 ${y} m ${W - 24} ${y} l S`);
    if (p === "grid")
      for (let x = 24; x < W - 20; x += 18) cmds.push(`${x} 24 m ${x} ${H - 24} l S`);
  }
  return cmds.join("\n") + "\nQ";
}

/** Build a native PDF for local notebook export. Nothing is rasterized or sent elsewhere. */
export function notebookPdf(
  material: CourseMaterial,
  annotations: readonly MaterialAnnotation[],
): Uint8Array<ArrayBuffer> {
  if (material.sourceKind !== "notebook" || !material.notebook)
    throw new Error("Only handwritten notebooks can be exported here.");
  const live = visibleNotebookAnnotations(
    material,
    annotations.filter((a) => a.materialId === material.id),
  );
  let points = 0;
  for (const a of live) {
    points += a.rects.length * 4;
    for (const s of a.strokes) points += s.points.length;
    if (points > POINT_BUDGET)
      throw new Error("This notebook has too much ink for a single PDF export.");
  }
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const add = (body: string) => {
    if (objects.length >= OBJECT_BUDGET)
      throw new Error("This notebook has too many notes for a single PDF export.");
    objects.push(body);
    return objects.length;
  };
  const opacity = new Map<number, number>();
  const alpha = (opacityValue: number) => {
    const k = Math.round(Math.max(0, Math.min(1, opacityValue)) * 255);
    if (!opacity.has(k))
      opacity.set(k, add(`<< /Type /ExtGState /CA ${n(k / 255)} /ca ${n(k / 255)} >>`));
    return `/a${k} gs`;
  };
  const streams: { id: number; content: number; notes: number[] }[] = [];
  for (const [i, p] of material.notebook.pages.entries()) {
    const onPage = live.filter((a) => a.pageNumber === i + 1);
    const commands = ["q", "0 0 " + W + " " + H + " re W n", paper(p.paper)];
    const notes: number[] = [];
    for (const a of onPage) {
      const shade = color(tones[a.color as keyof typeof tones] ?? tones.yellow).rgb;
      if (a.rects.length) {
        commands.push(`q ${alpha(0.35)} ${shade} rg`);
        for (const r of a.rects)
          commands.push(`${pt(r.x, r.y + r.h)} ${n(r.w * W)} ${n(r.h * H)} re f`);
        commands.push("Q");
      }
      for (const stroke of a.strokes) {
        const [first, ...rest] = stroke.points;
        if (!first) continue;
        const t = color(stroke.color);
        commands.push(
          `q ${alpha(t.opacity)} ${t.rgb} RG 1 J 1 j ${n(stroke.width * W)} w`,
          `${pt(...first)} m`,
        );
        for (const point of rest) commands.push(`${pt(...point)} l`);
        if (rest.length === 0) commands.push(`${pt(first[0] + 0.0001, first[1])} l`);
        commands.push("S Q");
      }
      if (a.comment || a.quote || a.ocrText) {
        const at = a.rects[0] ?? { x: 0.94, y: Math.min(0.9, 0.04 + notes.length * 0.027) };
        const x = Math.min(W - 18, at.x * W),
          y = Math.max(0, H - at.y * H - 16);
        const text = [a.comment, a.quote, a.ocrText].filter(Boolean).join("\n");
        notes.push(
          add(
            `<< /Type /Annot /Subtype /Text /Name /Note /Rect [${n(x)} ${n(y)} ${n(x + 16)} ${n(y + 16)}] /Contents ${safeNote(text)} >>`,
          ),
        );
      }
    }
    commands.push("Q");
    const stream = commands.join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    streams.push({ id: add(""), content, notes });
  }
  const resource = add(
    `<< /ExtGState << ${[...opacity].map(([k, id]) => `/a${k} ${id} 0 R`).join(" ")} >> >>`,
  );
  for (const { id, content, notes } of streams) {
    objects[id - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources ${resource} 0 R /Contents ${content} 0 R ${notes.length ? `/Annots [${notes.map((n) => `${n} 0 R`).join(" ")}]` : ""} >>`;
  }
  objects[1] = `<< /Type /Pages /Count ${streams.length} /Kids [${streams.map((s) => `${s.id} 0 R`).join(" ")}] >>`;
  const info = add(`<< /Title ${safeNote(material.title)} >>`);
  // All object content is ASCII, including UTF-16BE hex note contents, so offsets equal character counts.
  let file = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, obj] of objects.entries()) {
    offsets.push(file.length);
    file += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += String(offset).padStart(10, "0") + " 00000 n \n";
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(file);
}
