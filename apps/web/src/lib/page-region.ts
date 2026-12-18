import {
  VISUAL_REGION_MAX_CHARS,
  VISUAL_REGION_MAX_EDGE,
  VisualRegionSchema,
  type MaterialAnnotation,
  type NormalizedRect,
} from "@hayzen/contracts";
import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import { drawAnnotations } from "../ipad/ink";
import type { LassoPoint } from "./lasso";

export const WHOLE_PAGE = { x: 0, y: 0, w: 1, h: 1 } as const;
const MAX_VIRTUAL_PAGE_EDGE = 6144;
const MAX_INK_OPERATIONS = 30_000;
const MAX_LASSO_POINTS = 1200;
const RENDER_TIMEOUT_MS = 5500;
let captureInFlight = false;

export function regionLayout(box: NormalizedRect, pageW: number, pageH: number) {
  if (
    !VisualRegionSchema.shape.box.safeParse(box).success ||
    !Number.isFinite(pageW) ||
    !Number.isFinite(pageH) ||
    pageW <= 0 ||
    pageH <= 0
  )
    return null;
  const scale = Math.min(
    VISUAL_REGION_MAX_EDGE / Math.max(pageW * box.w, pageH * box.h),
    MAX_VIRTUAL_PAGE_EDGE / Math.max(pageW, pageH),
  );
  return {
    scale,
    width: Math.max(1, Math.round(pageW * box.w * scale)),
    height: Math.max(1, Math.round(pageH * box.h * scale)),
    offsetX: box.x * pageW * scale,
    offsetY: box.y * pageH * scale,
  };
}

/** Render directly into the bounded crop, at a resolution independent of the displayed zoom. */
export async function renderPageRegion({
  page,
  box,
  notebookAspect,
  annotations,
  polygon,
  signal,
}: {
  readonly page: PDFPageProxy | null;
  readonly box: NormalizedRect;
  readonly notebookAspect?: number | undefined;
  readonly annotations: readonly MaterialAnnotation[];
  readonly polygon?: readonly LassoPoint[] | undefined;
  readonly signal: AbortSignal;
}): Promise<string | undefined> {
  if (
    captureInFlight ||
    signal.aborted ||
    (!page && !notebookAspect) ||
    (polygon && (polygon.length < 4 || polygon.length > MAX_LASSO_POINTS))
  )
    return;
  const base = page
    ? page.getViewport({ scale: 1 })
    : { width: 800, height: 800 * notebookAspect! };
  const layout = regionLayout(box, base.width, base.height);
  if (!layout) return;
  const studentInk: MaterialAnnotation[] = [];
  let count = 0;
  for (const item of annotations) {
    if (item.layer !== "student") continue;
    // Cap all work, including paths which will be clipped out of the visible crop.
    count +=
      1 + item.rects.length + item.strokes.reduce((n, stroke) => n + stroke.points.length, 0);
    if (count > MAX_INK_OPERATIONS) return;
    studentInk.push(item);
  }
  const { width, height, scale, offsetX, offsetY } = layout;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  captureInFlight = true;
  let render: RenderTask | undefined;
  let expired = false;
  const timeout = window.setTimeout(() => {
    expired = true;
    render?.cancel();
  }, RENDER_TIMEOUT_MS);
  const cancel = () => render?.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    if (page) {
      render = page.render({
        canvas,
        viewport: page.getViewport({ scale }),
        transform: [1, 0, 0, 1, -offsetX, -offsetY],
        background: "#ffffff",
      });
      await render.promise;
    }
    if (expired || signal.aborted) return;
    const pageW = base.width * scale;
    const pageH = base.height * scale;
    ctx.save();
    ctx.translate(-offsetX, -offsetY);
    drawAnnotations(ctx, studentInk, pageW, pageH);
    ctx.restore();
    if (polygon) {
      // Mask the corners of the bounding box: a lasso does not consent to nearby text.
      ctx.globalCompositeOperation = "destination-in";
      ctx.beginPath();
      const [x, y] = polygon[0]!;
      ctx.moveTo(x * pageW - offsetX, y * pageH - offsetY);
      for (const [cx, cy] of polygon.slice(1))
        ctx.lineTo(cx * pageW - offsetX, cy * pageH - offsetY);
      ctx.closePath();
      ctx.fill();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = "source-over";
    }
    for (const quality of [0.86, 0.68, 0.5]) {
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/jpeg;base64,") && url.length <= VISUAL_REGION_MAX_CHARS)
        return url;
    }
    return;
  } catch {
    // Never fall back to a blank JPEG or expose the PDF's URL/token in an error message.
    return;
  } finally {
    captureInFlight = false;
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
    canvas.width = 0;
    canvas.height = 0;
  }
}
