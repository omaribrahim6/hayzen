export type InkPoint = readonly [number, number];

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Ramer-Douglas-Peucker polyline simplification in normalized [0..1] page coordinates.
 * Cuts 120Hz Apple Pencil point counts by ~60-80% with zero visible loss so live WS sync
 * and SQLite annotation_ops stay tiny and fast.
 */
export function simplifyInkPoints(
  points: ReadonlyArray<InkPoint>,
  epsilon = 0.0012,
): Array<[number, number]> {
  const finitePoints = points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (finitePoints.length <= 2) {
    return finitePoints.map(([x, y]) => [round4(clamp01(x)), round4(clamp01(y))]);
  }

  // Iterative Ramer-Douglas-Peucker to avoid call-stack overflow on long monotonic strokes.
  // Coordinates are normalized [0..1], so comparing squared distances is overflow-free and avoids Math.hypot in the hot loop.
  const epsilonSq = epsilon * epsilon;
  const keepFlags = new Uint8Array(finitePoints.length);
  keepFlags[0] = 1;
  keepFlags[finitePoints.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, finitePoints.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = -1;
    let index = -1;
    const a = finitePoints[start]!;
    const b = finitePoints[end]!;
    const ax = a[0];
    const ay = a[1];
    const dx = b[0] - ax;
    const dy = b[1] - ay;
    const lenSq = dx * dx + dy * dy;
    const invLenSq = lenSq > 0 ? 1 / lenSq : 0;
    for (let i = start + 1; i < end; i++) {
      const pt = finitePoints[i]!;
      const px = pt[0] - ax;
      const py = pt[1] - ay;
      let distSq: number;
      if (lenSq === 0) {
        distSq = px * px + py * py;
      } else {
        const rawT = (px * dx + py * dy) * invLenSq;
        const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
        const rx = px - t * dx;
        const ry = py - t * dy;
        distSq = rx * rx + ry * ry;
      }
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        index = i;
      }
    }
    if (maxDistSq > epsilonSq && index !== -1) {
      keepFlags[index] = 1;
      if (index - start > 1) stack.push([start, index]);
      if (end - index > 1) stack.push([index, end]);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < finitePoints.length; i++) {
    if (keepFlags[i]) {
      const [x, y] = finitePoints[i]!;
      out.push([round4(clamp01(x)), round4(clamp01(y))]);
    }
  }
  return out;
}
