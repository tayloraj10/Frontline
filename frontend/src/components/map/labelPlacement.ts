// Screen-space placement of route name labels, so they sit beside the lines, not on them.

export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };

const SAMPLE_PX = 6; // spacing of the points that stand in for a line
const LINE_PAD = 6; // half the drawn line, plus breathing room
const GAP = 8;
const DIRECTIONS = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

export function boxAround(center: Point, width: number, height: number): Box {
  return {
    left: center.x - width / 2,
    top: center.y - height / 2,
    right: center.x + width / 2,
    bottom: center.y + height / 2,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function sampleLine(points: Point[]): Point[] {
  const samples = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / SAMPLE_PX));
    for (let s = 1; s <= steps; s++) {
      samples.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
    }
  }
  return samples;
}

function nearest(from: Point, samples: Point[]): number {
  return samples.reduce((best, p) => Math.min(best, Math.hypot(p.x - from.x, p.y - from.y)), Infinity);
}

/**
 * Picks a center for each label near its own line, avoiding every line, the other labels,
 * the `blocked` boxes and the edges of the view. `lines[i]` belongs to `sizes[i]`.
 */
export function placeLabels(
  lines: Point[][],
  sizes: { width: number; height: number }[],
  blocked: Box[],
  view: { width: number; height: number },
): Point[] {
  const samples = lines.map(sampleLine);
  const taken = [...blocked];

  return lines.map((line, i) => {
    const own = samples[i];
    const { width, height } = sizes[i];
    const xs = line.map((p) => p.x);
    const ys = line.map((p) => p.y);
    // The middle of the route's extent is empty space for a loop.
    const candidates: Point[] = [
      { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
    ];
    const stride = Math.max(1, Math.floor(own.length / 24));
    for (let s = 0; s < own.length; s += stride) {
      for (const [dx, dy] of DIRECTIONS) {
        candidates.push({ x: own[s].x + dx * (width / 2 + GAP), y: own[s].y + dy * (height / 2 + GAP) });
      }
    }

    let best = candidates[0];
    let bestScore = Infinity;
    for (const center of candidates) {
      const box = boxAround(center, width, height);
      const padded = boxAround(center, width + LINE_PAD * 2, height + LINE_PAD * 2);
      const covered = samples
        .flat()
        .filter((p) => p.x > padded.left && p.x < padded.right && p.y > padded.top && p.y < padded.bottom).length;
      const outside = box.left < 0 || box.top < 0 || box.right > view.width || box.bottom > view.height;
      const distance = nearest(center, own);
      const closerToAnother = samples.some((other, j) => j !== i && nearest(center, other) < distance);
      const score =
        taken.filter((t) => overlaps(box, t)).length * 1000 +
        (outside ? 1000 : 0) +
        covered * 10 +
        (closerToAnother ? 20 : 0) +
        distance * 0.2;
      if (score < bestScore) {
        best = center;
        bestScore = score;
      }
    }
    taken.push(boxAround(best, width, height));
    return best;
  });
}
