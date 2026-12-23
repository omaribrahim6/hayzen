import type { CourseId, MaterialAnnotation, MaterialId } from "@hayzen/contracts";
import { CONTEXT_EXCERPT_MAX_CHARS } from "@hayzen/contracts/protocol";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isLassoSelection,
  lassoBounds,
  MAX_SELECTION_CHARS,
  pointInPolygon,
  renderLassoImage,
  selectionContextItem,
  textInLasso,
  type LassoPoint,
} from "./lasso";
import { contextItemKey, courseContextItem } from "./studyContext";

const square: LassoPoint[] = [
  [0.1, 0.1],
  [0.5, 0.1],
  [0.5, 0.5],
  [0.1, 0.5],
];

describe("course and passage handoff to Ask", () => {
  const course = { id: "course_fall" as CourseId, code: "CSC201", name: "Digital systems" };
  const material = { id: "lecture4" as MaterialId, title: "Sequential circuits" };

  it("uses the course's identity, even if another section has the same code", () => {
    const item = courseContextItem(course);
    const other = courseContextItem({ ...course, id: "course_winter" as CourseId });
    expect(item).toMatchObject({
      kind: "course",
      id: course.id,
      courseId: course.id,
      courseCode: course.code,
    });
    expect(contextItemKey(item)).not.toBe(contextItemKey(other));
  });

  it("preserves a text-only passage separately from the page already attached", () => {
    const text = "Output depends on the current state and input.";
    const item = selectionContextItem({ material, course, pageNumber: 7, text, image: undefined });
    expect(item).toMatchObject({
      kind: "selection",
      materialId: material.id,
      courseId: course.id,
      pageNumber: 7,
      excerpt: text,
    });
    expect(item).not.toHaveProperty("image");
    expect(contextItemKey(item)).not.toBe(
      contextItemKey({ kind: "material_page", id: material.id, pageNumber: 7 }),
    );
    expect(MAX_SELECTION_CHARS).toBe(CONTEXT_EXCERPT_MAX_CHARS);
  });
});

describe("lasso selection", () => {
  it("finds points inside a freehand loop", () => {
    expect(pointInPolygon([0.3, 0.3], square)).toBe(true);
    expect(pointInPolygon([0.6, 0.3], square)).toBe(false);
    expect(pointInPolygon([0.3, 0.05], square)).toBe(false);
  });

  it("picks the printed words whose middle is inside, in reading order", () => {
    const runs = [
      { text: "Mealy", x: 0.12, y: 0.2, w: 0.1, h: 0.02 },
      { text: "machines", x: 0.24, y: 0.2, w: 0.15, h: 0.02 },
      { text: "outside", x: 0.6, y: 0.2, w: 0.1, h: 0.02 },
      { text: "  output\n depends ", x: 0.12, y: 0.4, w: 0.3, h: 0.02 },
    ];
    expect(textInLasso(runs, square)).toBe("Mealy machines output depends");
  });

  it("rejects invalid crop geometry before accessing a page", async () => {
    for (const point of [
      [-0.1, 0.2],
      [0.9, 1.01],
      [NaN, 0.4],
    ] as const) {
      expect(
        await renderLassoImage({
          page: null,
          annotations: [],
          polygon: [...square, point],
          aspect: 1,
        }),
      ).toBeUndefined();
    }
    expect(
      await renderLassoImage({ page: null, annotations: [], polygon: square, aspect: NaN }),
    ).toBeUndefined();
  });

  it("pads the box and ignores taps and flicks", () => {
    const box = lassoBounds(square);
    expect(box.x).toBeCloseTo(0.094);
    expect(box.w).toBeCloseTo(0.412);
    expect(isLassoSelection(square, 1.3)).toBe(true);
    expect(
      isLassoSelection(
        [
          [0.2, 0.2],
          [0.21, 0.2],
          [0.21, 0.21],
          [0.2, 0.21],
        ],
        1.3,
      ),
    ).toBe(false);
    expect(isLassoSelection(square.slice(0, 2), 1.3)).toBe(false);
  });
});

describe("lasso picture", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the ink inside the loop and whites out everything around it", async () => {
    // The real canvas PDF.js uses in Node, so the blend modes are the browser's.
    const fromPdfjs = createRequire(createRequire(import.meta.url).resolve("pdfjs-dist"));
    const { createCanvas } = fromPdfjs("@napi-rs/canvas") as {
      createCanvas: (w: number, h: number) => HTMLCanvasElement;
    };
    const canvas = createCanvas(1, 1);
    vi.stubGlobal("document", { createElement: () => canvas });
    vi.stubGlobal("HTMLImageElement", class {});

    // A diamond, so the corners of its bounding box are outside it. The ink runs right across.
    const polygon: LassoPoint[] = [
      [0.5, 0.2],
      [0.8, 0.5],
      [0.5, 0.8],
      [0.2, 0.5],
    ];
    const line = (y: number): MaterialAnnotation["strokes"][number] => ({
      color: "#000000",
      width: 0.02,
      points: [
        [0, y],
        [1, y],
      ],
    });
    const url = await renderLassoImage({
      page: null,
      annotations: [
        { kind: "ink", rects: [], strokes: [line(0.5), line(0.25)] },
      ] as unknown as MaterialAnnotation[],
      polygon,
      aspect: 1,
    });
    expect(url).toMatch(/^data:image\/jpeg/);

    const box = lassoBounds(polygon);
    const pixel = (x: number, y: number) => [
      ...canvas
        .getContext("2d")!
        .getImageData(
          Math.floor(((x - box.x) / box.w) * canvas.width),
          Math.floor(((y - box.y) / box.h) * canvas.height),
          1,
          1,
        ).data,
    ];
    expect(pixel(0.5, 0.5), "circled ink").toEqual([0, 0, 0, 255]);
    expect(pixel(0.5, 0.4), "circled paper").toEqual([255, 255, 255, 255]);
    expect(pixel(0.22, 0.25), "ink outside the loop").toEqual([255, 255, 255, 255]);
  });
});
