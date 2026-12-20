import {
  CircleShape,
  FieldPreset,
  LawnShape,
  Point,
  PolygonShape,
  RectShape,
  SiteSummary,
  SprinklerHead,
  TreeShape,
} from '../types/planner';

export function roundTo(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function formatMeters(meters: number): string {
  const rounded = roundTo(meters, 1);
  if (Number.isInteger(rounded)) {
    return `${rounded.toFixed(0)} м`;
  }
  return `${rounded.toFixed(1)} м`;
}

export function formatArea(sqMeters: number): string {
  return `${roundTo(sqMeters, 1).toFixed(1)} м²`;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function rectToPoints(rect: RectShape): Point[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}

export function polygonSignedArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return sum / 2;
}

export function polygonArea(points: Point[]): number {
  return Math.abs(polygonSignedArea(points));
}

export function polygonPerimeter(points: Point[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    total += distance(p1, p2);
  }
  return total;
}

export function polygonCentroid(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  const signed = polygonSignedArea(points);
  if (Math.abs(signed) < 1e-6) {
    const avgX = points.reduce((acc, p) => acc + p.x, 0) / points.length;
    const avgY = points.reduce((acc, p) => acc + p.y, 0) / points.length;
    return { x: avgX, y: avgY };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const cross = p1.x * p2.y - p2.x * p1.y;
    cx += (p1.x + p2.x) * cross;
    cy += (p1.y + p2.y) * cross;
  }
  return {
    x: cx / (6 * signed),
    y: cy / (6 * signed),
  };
}

/**
 * Computes unit outward normal vector for edge (p1 -> p2) in SVG coordinate space
 * where +X is right and +Y is down.
 */
export function getOutwardNormal(
  p1: Point,
  p2: Point,
  signedArea: number
): Point {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: -1 };
  // In screen space (+Y down):
  // If signedArea > 0, vertices are clockwise visually -> outward normal is (dy, -dx)
  // Wait: test with rectangle (0,0)->(10,0)->(10,5)->(0,5):
  // signedArea = (0 - 0) + (0 - 0) + (50 - 0) + (0 - 0) = +50/2 = +25 > 0.
  // Top edge (0,0)->(10,0): dx=10, dy=0. Outward is UP (0, -1) => (dy, -dx)/len = (0, -10)/10 = (0, -1). Correct!
  // Right edge (10,0)->(10,5): dx=0, dy=5. Outward is RIGHT (1, 0) => (dy, -dx)/len = (5, 0)/5 = (1, 0). Correct!
  if (signedArea >= 0) {
    return { x: dy / len, y: -dx / len };
  }
  return { x: -dy / len, y: dx / len };
}

export function getVertexInteriorAngleDeg(
  prev: Point,
  curr: Point,
  next: Point
): number {
  const v1x = prev.x - curr.x;
  const v1y = prev.y - curr.y;
  const v2x = next.x - curr.x;
  const v2y = next.y - curr.y;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-6 || len2 < 1e-6) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

/**
 * Given an edge (p1 -> p2) and an on-curve midpoint M (at t = 0.5),
 * returns the Quadratic Bezier control point C = 2M - (p1 + p2) / 2.
 */
export function getQuadraticControlPoint(
  p1: Point,
  mid: Point,
  p2: Point
): Point {
  return {
    x: 2 * mid.x - (p1.x + p2.x) / 2,
    y: 2 * mid.y - (p1.y + p2.y) / 2,
  };
}

export function evalQuadraticBezier(
  p1: Point,
  ctrl: Point,
  p2: Point,
  t: number
): Point {
  const u = 1 - t;
  return {
    x: u * u * p1.x + 2 * u * t * ctrl.x + t * t * p2.x,
    y: u * u * p1.y + 2 * u * t * ctrl.y + t * t * p2.y,
  };
}

export function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function isEdgeCurved(
  p1: Point,
  mid: Point | null | undefined,
  p2: Point
): mid is Point {
  if (!mid) return false;
  return pointToSegmentDistance(mid, p1, p2) > 0.02;
}

export function quadraticArcLength(
  p1: Point,
  mid: Point | null | undefined,
  p2: Point,
  steps = 20
): number {
  if (!isEdgeCurved(p1, mid, p2)) return distance(p1, p2);
  const ctrl = getQuadraticControlPoint(p1, mid, p2);
  let len = 0;
  let prev = p1;
  for (let i = 1; i <= steps; i++) {
    const pt = evalQuadraticBezier(p1, ctrl, p2, i / steps);
    len += distance(prev, pt);
    prev = pt;
  }
  return len;
}

export function polygonToSampledPoints(
  shape: PolygonShape,
  segmentsPerCurve = 18
): Point[] {
  const pts = shape.points;
  const curves = shape.edgeCurves;
  if (!curves || curves.every((c) => !c)) return pts;

  const sampled: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const mid = curves[i];
    sampled.push(p1);
    if (isEdgeCurved(p1, mid, p2)) {
      const ctrl = getQuadraticControlPoint(p1, mid, p2);
      for (let s = 1; s < segmentsPerCurve; s++) {
        sampled.push(evalQuadraticBezier(p1, ctrl, p2, s / segmentsPerCurve));
      }
    }
  }
  return sampled;
}

export function polygonToSvgPath(
  points: Point[],
  edgeCurves?: (Point | null)[],
  mapPoint: (p: Point) => Point = (p) => p
): string {
  if (points.length === 0) return '';
  const start = mapPoint(points[0]);
  const cmds: string[] = [`M ${start.x} ${start.y}`];
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const mp2 = mapPoint(p2);
    const mid = edgeCurves?.[i];
    if (isEdgeCurved(p1, mid, p2)) {
      const ctrl = mapPoint(getQuadraticControlPoint(p1, mid, p2));
      cmds.push(`Q ${ctrl.x} ${ctrl.y} ${mp2.x} ${mp2.y}`);
    } else {
      cmds.push(`L ${mp2.x} ${mp2.y}`);
    }
  }
  cmds.push('Z');
  return cmds.join(' ');
}

export function isHouseObstacle(shape: LawnShape): boolean {
  if (shape.zoneType !== 'obstacle') return false;
  if (shape.obstacleKind === 'house') return true;
  if (shape.obstacleKind === 'path') return false;
  const n = shape.name.toLowerCase();
  if (n.includes('дорож')) return false;
  if (
    n.includes('дом') ||
    n.includes('террас') ||
    n.includes('парков') ||
    n.includes('площад')
  ) {
    return true;
  }
  return shape.kind === 'rect';
}

export function buildTreeCanopyPath(
  cx: number,
  cy: number,
  radius: number
): string {
  const lobes = 10;
  const verts: Point[] = [];
  for (let i = 0; i < lobes; i++) {
    const angle = (i * 2 * Math.PI) / lobes;
    const indentR = radius * (0.86 + 0.05 * Math.sin(i * 2.1));
    verts.push({
      x: roundTo(cx + Math.cos(angle) * indentR, 2),
      y: roundTo(cy + Math.sin(angle) * indentR, 2),
    });
  }
  const cmds: string[] = [`M ${verts[0].x} ${verts[0].y}`];
  for (let i = 0; i < lobes; i++) {
    const next = verts[(i + 1) % lobes];
    const midAngle = ((i + 0.5) * 2 * Math.PI) / lobes;
    const ctrlR = radius * (1.07 + 0.05 * Math.cos(i * 1.7));
    const ctrlX = roundTo(cx + Math.cos(midAngle) * ctrlR, 2);
    const ctrlY = roundTo(cy + Math.sin(midAngle) * ctrlR, 2);
    cmds.push(`Q ${ctrlX} ${ctrlY} ${next.x} ${next.y}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}

export function shapeSupportsCurves(shape: LawnShape): boolean {
  return (
    shape.zoneType === 'lawn' ||
    (shape.zoneType === 'obstacle' && !isHouseObstacle(shape))
  );
}

export function shapeArea(shape: LawnShape): number {
  if (shape.kind === 'rect') {
    return Math.abs(shape.width * shape.height);
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    return Math.PI * shape.radius * shape.radius;
  }
  return polygonArea(polygonToSampledPoints(shape));
}

export function shapePerimeter(shape: LawnShape): number {
  if (shape.kind === 'rect') {
    return 2 * (Math.abs(shape.width) + Math.abs(shape.height));
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    return 2 * Math.PI * shape.radius;
  }
  let total = 0;
  for (let i = 0; i < shape.points.length; i++) {
    const p1 = shape.points[i];
    const p2 = shape.points[(i + 1) % shape.points.length];
    total += quadraticArcLength(p1, shape.edgeCurves?.[i], p2);
  }
  return total;
}

export function shapeCenter(shape: LawnShape): Point {
  if (shape.kind === 'rect') {
    return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    return { x: shape.cx, y: shape.cy };
  }
  return polygonCentroid(polygonToSampledPoints(shape));
}

export function shapeEdges(
  shape: LawnShape
): { p1: Point; p2: Point; length: number; curved: boolean; curvePoint?: Point | null }[] {
  const pts =
    shape.kind === 'rect'
      ? rectToPoints(shape)
      : shape.kind === 'polygon'
        ? shape.points
        : [];
  if (pts.length < 2) return [];
  const edges: {
    p1: Point;
    p2: Point;
    length: number;
    curved: boolean;
    curvePoint?: Point | null;
  }[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const curvePoint =
      shape.kind === 'polygon' ? (shape.edgeCurves?.[i] ?? null) : null;
    const curved = isEdgeCurved(p1, curvePoint, p2);
    edges.push({
      p1,
      p2,
      length: curved ? quadraticArcLength(p1, curvePoint, p2) : distance(p1, p2),
      curved,
      curvePoint,
    });
  }
  return edges;
}

export function pointInPolygon(pt: Point, pts: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInShape(pt: Point, shape: LawnShape): boolean {
  if (shape.kind === 'rect') {
    return (
      pt.x >= shape.x &&
      pt.x <= shape.x + shape.width &&
      pt.y >= shape.y &&
      pt.y <= shape.y + shape.height
    );
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    return distance(pt, { x: shape.cx, y: shape.cy }) <= shape.radius;
  }
  return pointInPolygon(pt, polygonToSampledPoints(shape));
}

export function translateShape(shape: LawnShape, dx: number, dy: number): LawnShape {
  if (shape.kind === 'rect') {
    return { ...shape, x: roundTo(shape.x + dx, 2), y: roundTo(shape.y + dy, 2) };
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    return { ...shape, cx: roundTo(shape.cx + dx, 2), cy: roundTo(shape.cy + dy, 2) };
  }
  return {
    ...shape,
    points: shape.points.map((p) => ({
      x: roundTo(p.x + dx, 2),
      y: roundTo(p.y + dy, 2),
    })),
    edgeCurves: shape.edgeCurves?.map((c) =>
      c ? { x: roundTo(c.x + dx, 2), y: roundTo(c.y + dy, 2) } : null
    ),
  };
}

export function scalePolygonShape(shape: PolygonShape, factor: number): PolygonShape {
  const c = polygonCentroid(polygonToSampledPoints(shape));
  return {
    ...shape,
    points: shape.points.map((p) => ({
      x: roundTo(c.x + (p.x - c.x) * factor, 2),
      y: roundTo(c.y + (p.y - c.y) * factor, 2),
    })),
    edgeCurves: shape.edgeCurves?.map((m) =>
      m
        ? {
            x: roundTo(c.x + (m.x - c.x) * factor, 2),
            y: roundTo(c.y + (m.y - c.y) * factor, 2),
          }
        : null
    ),
  };
}

function shapeToPolygonRing(shape: LawnShape): Point[] {
  if (shape.kind === 'rect') {
    return rectToPoints(shape);
  }
  if (shape.kind === 'circle' || shape.kind === 'tree') {
    const segments = 64;
    const pts: Point[] = [];
    for (let i = 0; i < segments; i++) {
      const a = (i * 2 * Math.PI) / segments;
      pts.push({
        x: shape.cx + Math.cos(a) * shape.radius,
        y: shape.cy + Math.sin(a) * shape.radius,
      });
    }
    return pts;
  }
  return polygonToSampledPoints(shape, 24);
}

interface RingWithBounds {
  pts: Point[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function buildRingWithBounds(shape: LawnShape): RingWithBounds | null {
  const pts = shapeToPolygonRing(shape);
  if (pts.length < 3) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (maxX - minX <= 1e-7 || maxY - minY <= 1e-7) return null;
  return { pts, minX, minY, maxX, maxY };
}

function boundsOverlap(a: RingWithBounds, b: RingWithBounds): boolean {
  return (
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY
  );
}

function scanlineXIntervals(ring: RingWithBounds, y: number): [number, number][] {
  if (y <= ring.minY || y >= ring.maxY) return [];
  const pts = ring.pts;
  const xs: number[] = [];
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const p1 = pts[j];
    const p2 = pts[i];
    if ((p1.y <= y && p2.y > y) || (p2.y <= y && p1.y > y)) {
      const t = (y - p1.y) / (p2.y - p1.y);
      xs.push(p1.x + t * (p2.x - p1.x));
    }
  }
  if (xs.length < 2) return [];
  xs.sort((a, b) => a - b);
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] > xs[i]) {
      intervals.push([xs[i], xs[i + 1]]);
    }
  }
  return intervals;
}

function mergeIntervals(intervals: [number, number][]): [number, number][] {
  if (intervals.length <= 1) return intervals;
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const curr = intervals[i];
    const last = merged[merged.length - 1];
    if (curr[0] <= last[1]) {
      if (curr[1] > last[1]) last[1] = curr[1];
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function intersectIntervalsLength(
  a: [number, number][],
  b: [number, number][]
): number {
  let i = 0;
  let j = 0;
  let total = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (end > start) total += end - start;
    if (a[i][1] < b[j][1]) {
      i++;
    } else {
      j++;
    }
  }
  return total;
}

/**
 * Computes exact area of (union of targets) intersected with (union of clips)
 * via horizontal scanline slab integration with X-interval merging.
 * Handles arbitrary concave polygons, curved edges, circles, and overlapping obstacles
 * with zero double-counting.
 */
export function computeUnionOverlapArea(
  targets: LawnShape[],
  clips: LawnShape[]
): number {
  if (targets.length === 0 || clips.length === 0) return 0;

  const targetRings = targets
    .map(buildRingWithBounds)
    .filter((r): r is RingWithBounds => r !== null);
  const clipRings = clips
    .map(buildRingWithBounds)
    .filter((r): r is RingWithBounds => r !== null);
  if (targetRings.length === 0 || clipRings.length === 0) return 0;

  const activeTargets = targetRings.filter((t) =>
    clipRings.some((c) => boundsOverlap(t, c))
  );
  const activeClips = clipRings.filter((c) =>
    activeTargets.some((t) => boundsOverlap(t, c))
  );
  if (activeTargets.length === 0 || activeClips.length === 0) return 0;

  const tMinY = Math.min(...activeTargets.map((r) => r.minY));
  const tMaxY = Math.max(...activeTargets.map((r) => r.maxY));
  const cMinY = Math.min(...activeClips.map((r) => r.minY));
  const cMaxY = Math.max(...activeClips.map((r) => r.maxY));
  const ovMinY = Math.max(tMinY, cMinY);
  const ovMaxY = Math.min(tMaxY, cMaxY);
  const ovSpanY = ovMaxY - ovMinY;
  if (ovSpanY <= 1e-7) return 0;

  const rawYs: number[] = [ovMinY, ovMaxY];
  for (const r of activeTargets) {
    for (const p of r.pts) {
      if (p.y > ovMinY && p.y < ovMaxY) rawYs.push(p.y);
    }
  }
  for (const r of activeClips) {
    for (const p of r.pts) {
      if (p.y > ovMinY && p.y < ovMaxY) rawYs.push(p.y);
    }
  }
  rawYs.sort((a, b) => a - b);

  const ys: number[] = [rawYs[0]];
  for (let i = 1; i < rawYs.length; i++) {
    if (rawYs[i] - ys[ys.length - 1] > 1e-6) {
      ys.push(rawYs[i]);
    }
  }

  const maxStep = Math.max(0.02, ovSpanY / 160);
  const gaussA = 0.5 - 0.5 / Math.sqrt(3);
  const gaussB = 0.5 + 0.5 / Math.sqrt(3);

  const sliceOverlapWidth = (y: number): number => {
    const tInts: [number, number][] = [];
    for (const r of activeTargets) {
      const segs = scanlineXIntervals(r, y);
      for (const s of segs) tInts.push(s);
    }
    if (tInts.length === 0) return 0;
    const cInts: [number, number][] = [];
    for (const r of activeClips) {
      const segs = scanlineXIntervals(r, y);
      for (const s of segs) cInts.push(s);
    }
    if (cInts.length === 0) return 0;
    return intersectIntervalsLength(mergeIntervals(tInts), mergeIntervals(cInts));
  };

  let area = 0;
  for (let i = 0; i < ys.length - 1; i++) {
    const y0 = ys[i];
    const y1 = ys[i + 1];
    const h = y1 - y0;
    const subCount = Math.min(8, Math.max(1, Math.ceil(h / maxStep)));
    const dh = h / subCount;
    for (let s = 0; s < subCount; s++) {
      const sy0 = y0 + s * dh;
      const w1 = sliceOverlapWidth(sy0 + dh * gaussA);
      const w2 = sliceOverlapWidth(sy0 + dh * gaussB);
      area += 0.5 * (w1 + w2) * dh;
    }
  }

  return area;
}

export function getShapeOverlapArea(
  shape: LawnShape,
  obstacles: LawnShape[]
): number {
  if (shape.zoneType !== 'lawn' || obstacles.length === 0) return 0;
  return computeUnionOverlapArea([shape], obstacles);
}

export function getEffectiveShapeArea(
  shape: LawnShape,
  allShapes: LawnShape[]
): number {
  const gross = shapeArea(shape);
  if (shape.zoneType !== 'lawn') return gross;
  const obstacles = allShapes.filter((s) => s.zoneType === 'obstacle');
  if (obstacles.length === 0) return gross;
  return Math.max(0, gross - computeUnionOverlapArea([shape], obstacles));
}

function pointInRing(pt: Point, ring: RingWithBounds): boolean {
  if (
    pt.x < ring.minX ||
    pt.x > ring.maxX ||
    pt.y < ring.minY ||
    pt.y > ring.maxY
  ) {
    return false;
  }
  return pointInPolygon(pt, ring.pts);
}

function distanceToRingBoundary(pt: Point, ring: RingWithBounds): number {
  const pts = ring.pts;
  let minD = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const d = pointToSegmentDistance(pt, pts[j], pts[i]);
    if (d < minD) minD = d;
  }
  return minD;
}

function collectEdgeSplitParams(
  a: Point,
  b: Point,
  otherRings: RingWithBounds[]
): number[] {
  const ts: number[] = [0, 1];
  const dx1 = b.x - a.x;
  const dy1 = b.y - a.y;
  const lenSq1 = dx1 * dx1 + dy1 * dy1;
  if (lenSq1 <= 1e-12) return ts;

  const segMinX = Math.min(a.x, b.x) - 1e-5;
  const segMaxX = Math.max(a.x, b.x) + 1e-5;
  const segMinY = Math.min(a.y, b.y) - 1e-5;
  const segMaxY = Math.max(a.y, b.y) + 1e-5;

  for (const ring of otherRings) {
    if (
      segMaxX < ring.minX ||
      segMinX > ring.maxX ||
      segMaxY < ring.minY ||
      segMinY > ring.maxY
    ) {
      continue;
    }
    const pts = ring.pts;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const c = pts[j];
      const d = pts[i];
      if (
        Math.max(c.x, d.x) < segMinX ||
        Math.min(c.x, d.x) > segMaxX ||
        Math.max(c.y, d.y) < segMinY ||
        Math.min(c.y, d.y) > segMaxY
      ) {
        continue;
      }
      const dx2 = d.x - c.x;
      const dy2 = d.y - c.y;
      const denom = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(denom) > 1e-10) {
        const acx = c.x - a.x;
        const acy = c.y - a.y;
        const t = (acx * dy2 - acy * dx2) / denom;
        const u = (acx * dy1 - acy * dx1) / denom;
        if (t > 1e-6 && t < 1 - 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
          ts.push(t);
        }
      } else {
        // Collinear/parallel: project endpoints c, d onto segment a->b
        if (pointToSegmentDistance(c, a, b) < 1e-4) {
          const tc = ((c.x - a.x) * dx1 + (c.y - a.y) * dy1) / lenSq1;
          if (tc > 1e-6 && tc < 1 - 1e-6) ts.push(tc);
        }
        if (pointToSegmentDistance(d, a, b) < 1e-4) {
          const td = ((d.x - a.x) * dx1 + (d.y - a.y) * dy1) / lenSq1;
          if (td > 1e-6 && td < 1 - 1e-6) ts.push(td);
        }
      }
    }
  }

  ts.sort((x, y) => x - y);
  const unique: number[] = [ts[0]];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - unique[unique.length - 1] > 1e-6) {
      unique.push(ts[i]);
    }
  }
  return unique;
}

/**
 * Computes exact perimeter of the Boolean irrigated region:
 * (union of lawns) minus (union of obstacles).
 * Handles cutouts inside lawns, edge overlaps, split lawns, flush touching edges,
 * curved edges, circles, and overlapping lawns/obstacles with zero double-counting.
 */
export function computeRegionPerimeter(
  lawns: LawnShape[],
  obstacles: LawnShape[]
): number {
  if (lawns.length === 0) return 0;

  const lawnRings = lawns
    .map(buildRingWithBounds)
    .filter((r): r is RingWithBounds => r !== null);
  const obsRings = obstacles
    .map(buildRingWithBounds)
    .filter((r): r is RingWithBounds => r !== null);

  if (lawnRings.length === 0) return 0;

  // Fast exact path when nothing overlaps or touches any lawn
  const anyLawnOverlap =
    lawnRings.length > 1 &&
    lawnRings.some((a, i) =>
      lawnRings.some(
        (b, j) =>
          i < j &&
          a.minX <= b.maxX + 1e-4 &&
          a.maxX >= b.minX - 1e-4 &&
          a.minY <= b.maxY + 1e-4 &&
          a.maxY >= b.minY - 1e-4
      )
    );
  const anyObsNearLawn =
    obsRings.length > 0 &&
    obsRings.some((o) =>
      lawnRings.some(
        (l) =>
          o.minX <= l.maxX + 1e-4 &&
          o.maxX >= l.minX - 1e-4 &&
          o.minY <= l.maxY + 1e-4 &&
          o.maxY >= l.minY - 1e-4
      )
    );
  if (!anyLawnOverlap && !anyObsNearLawn) {
    return lawns.reduce((sum, s) => sum + shapePerimeter(s), 0);
  }

  const allRings = [...lawnRings, ...obsRings];
  const eps = 1e-3;
  const edgeTol = 5e-4;

  const isInAnyRing = (
    pt: Point,
    rings: RingWithBounds[],
    skipIdx = -1
  ): boolean => {
    for (let i = 0; i < rings.length; i++) {
      if (i === skipIdx) continue;
      if (pointInRing(pt, rings[i])) return true;
    }
    return false;
  };

  let perimeter = 0;

  // 1. Lawn boundary segments that remain exposed (not inside obstacles or other lawns)
  for (let li = 0; li < lawnRings.length; li++) {
    const ring = lawnRings[li];
    const signed = polygonSignedArea(ring.pts);
    const pts = ring.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const segLen = distance(a, b);
      if (segLen <= 1e-6) continue;
      const nOut = getOutwardNormal(a, b, signed);
      const ts = collectEdgeSplitParams(a, b, allRings);

      for (let k = 0; k < ts.length - 1; k++) {
        const tMid = (ts[k] + ts[k + 1]) / 2;
        const m: Point = {
          x: a.x + (b.x - a.x) * tMid,
          y: a.y + (b.y - a.y) * tMid,
        };
        const pIn: Point = { x: m.x - nOut.x * eps, y: m.y - nOut.y * eps };
        const pOut: Point = { x: m.x + nOut.x * eps, y: m.y + nOut.y * eps };

        // Buried inside an obstacle
        if (isInAnyRing(pIn, obsRings)) continue;
        // Interior to another lawn (and not exposed against an obstacle)
        if (isInAnyRing(pOut, lawnRings, li) && !isInAnyRing(pOut, obsRings)) {
          continue;
        }
        // Deduplicate coincident lawn edges with an earlier lawn
        let duplicate = false;
        for (let prev = 0; prev < li; prev++) {
          if (
            boundsOverlap(ring, lawnRings[prev]) ||
            (m.x >= lawnRings[prev].minX - edgeTol &&
              m.x <= lawnRings[prev].maxX + edgeTol &&
              m.y >= lawnRings[prev].minY - edgeTol &&
              m.y <= lawnRings[prev].maxY + edgeTol)
          ) {
            if (distanceToRingBoundary(m, lawnRings[prev]) < edgeTol) {
              duplicate = true;
              break;
            }
          }
        }
        if (duplicate) continue;

        perimeter += segLen * (ts[k + 1] - ts[k]);
      }
    }
  }

  // 2. Obstacle boundary segments that cut into irrigated lawn area
  for (let oi = 0; oi < obsRings.length; oi++) {
    const ring = obsRings[oi];
    const touchesAnyLawn = lawnRings.some((l) => boundsOverlap(ring, l));
    if (!touchesAnyLawn) continue;

    const signed = polygonSignedArea(ring.pts);
    const pts = ring.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const segLen = distance(a, b);
      if (segLen <= 1e-6) continue;
      const nOut = getOutwardNormal(a, b, signed);
      const ts = collectEdgeSplitParams(a, b, allRings);

      for (let k = 0; k < ts.length - 1; k++) {
        const tMid = (ts[k] + ts[k + 1]) / 2;
        const m: Point = {
          x: a.x + (b.x - a.x) * tMid,
          y: a.y + (b.y - a.y) * tMid,
        };
        const pOut: Point = { x: m.x + nOut.x * eps, y: m.y + nOut.y * eps };

        // Must face into a lawn and not be buried inside another obstacle
        if (!isInAnyRing(pOut, lawnRings)) continue;
        if (isInAnyRing(pOut, obsRings, oi)) continue;

        // Avoid double-counting a flush boundary already counted by a lawn edge
        let onLawnEdge = false;
        for (let li = 0; li < lawnRings.length; li++) {
          const lr = lawnRings[li];
          if (
            m.x >= lr.minX - edgeTol &&
            m.x <= lr.maxX + edgeTol &&
            m.y >= lr.minY - edgeTol &&
            m.y <= lr.maxY + edgeTol &&
            distanceToRingBoundary(m, lr) < edgeTol
          ) {
            onLawnEdge = true;
            break;
          }
        }
        if (onLawnEdge) continue;

        // Deduplicate coincident edges with an earlier obstacle
        let duplicate = false;
        for (let prev = 0; prev < oi; prev++) {
          const pr = obsRings[prev];
          if (
            m.x >= pr.minX - edgeTol &&
            m.x <= pr.maxX + edgeTol &&
            m.y >= pr.minY - edgeTol &&
            m.y <= pr.maxY + edgeTol &&
            distanceToRingBoundary(m, pr) < edgeTol
          ) {
            duplicate = true;
            break;
          }
        }
        if (duplicate) continue;

        perimeter += segLen * (ts[k + 1] - ts[k]);
      }
    }
  }

  return perimeter;
}

export function getEffectiveLawnPerimeter(
  shape: LawnShape,
  obstacles: LawnShape[]
): number {
  if (shape.zoneType !== 'lawn') return shapePerimeter(shape);
  if (obstacles.length === 0) return shapePerimeter(shape);
  return computeRegionPerimeter([shape], obstacles);
}

/**
 * Calculates site areas and irrigation perimeter (exact Boolean union of lawns
 * minus union of overlapping houses/paths) and generates schematic sprinkler placement.
 */
export function calculateSiteSummary(shapes: LawnShape[]): SiteSummary {
  const lawns = shapes.filter((s) => s.zoneType === 'lawn');
  const obstacles = shapes.filter((s) => s.zoneType === 'obstacle');
  const trees = shapes.filter((s): s is TreeShape => s.zoneType === 'tree');

  const grossLawnArea = lawns.reduce((sum, s) => sum + shapeArea(s), 0);
  const obstacleArea = obstacles.reduce((sum, s) => sum + shapeArea(s), 0);
  const totalPerimeter = computeRegionPerimeter(lawns, obstacles);

  const overlapArea =
    lawns.length > 0 && obstacles.length > 0
      ? computeUnionOverlapArea(lawns, obstacles)
      : 0;
  const netLawnArea = Math.max(0, grossLawnArea - overlapArea);

  // --- Head-to-head sprinkler placement & strict house avoidance ---
  const houses = obstacles.filter(isHouseObstacle);
  const sprinklers: SprinklerHead[] = [];
  let headIdx = 1;

  const isInsideObstacle = (pt: Point) =>
    obstacles.some((obs) => pointInShape(pt, obs)) ||
    trees.some(
      (t) =>
        distance(pt, { x: t.cx, y: t.cy }) < Math.min(0.65, t.radius * 0.25)
    );

  // Precompute sampled edges for each house once for exact ray-casting
  const houseGeoms = houses.map((house) => {
    if (house.kind === 'circle') {
      return { shape: house, isCircle: true as const, edges: [] as [Point, Point][] };
    }
    const pts =
      house.kind === 'rect'
        ? rectToPoints(house)
        : house.kind === 'polygon'
          ? polygonToSampledPoints(house, 10)
          : [];
    const edges: [Point, Point][] = [];
    for (let i = 0; i < pts.length; i++) {
      edges.push([pts[i], pts[(i + 1) % pts.length]]);
    }
    return { shape: house, isCircle: false as const, edges };
  });

  const RAY_START_EPS = 0.08;
  const HOUSE_HIT_EPS = 1e-4;

  // Exact ray distance to nearest house (Infinity if ray clears all houses up to maxDist)
  const rayDistanceToHouse = (
    origin: Point,
    angleRad: number,
    maxDist: number
  ): number => {
    const dx = Math.cos(angleRad);
    const dy = Math.sin(angleRad);
    let nearest = Infinity;

    for (const hg of houseGeoms) {
      if (hg.isCircle && hg.shape.kind === 'circle') {
        const fx = origin.x - hg.shape.cx;
        const fy = origin.y - hg.shape.cy;
        const r = hg.shape.radius;
        const b = 2 * (fx * dx + fy * dy);
        const c = fx * fx + fy * fy - r * r;
        const disc = b * b - 4 * c;
        if (disc >= 0) {
          const sq = Math.sqrt(disc);
          const t1 = (-b - sq) / 2;
          const t2 = (-b + sq) / 2;
          if (t1 >= RAY_START_EPS && t1 <= maxDist + HOUSE_HIT_EPS && t1 < nearest) {
            nearest = t1;
          } else if (t1 < RAY_START_EPS && t2 > RAY_START_EPS) {
            // Origin sits on/inside circle; check midpoint slightly forward
            const probe: Point = {
              x: origin.x + dx * Math.min(RAY_START_EPS + 0.05, t2 * 0.5),
              y: origin.y + dy * Math.min(RAY_START_EPS + 0.05, t2 * 0.5),
            };
            if (pointInShape(probe, hg.shape)) return RAY_START_EPS;
          }
        }
        continue;
      }

      // Check immediate forward probe in case origin sits directly on a house edge
      const probe: Point = {
        x: origin.x + dx * (RAY_START_EPS + 0.03),
        y: origin.y + dy * (RAY_START_EPS + 0.03),
      };
      if (pointInShape(probe, hg.shape)) return RAY_START_EPS;

      for (const [p1, p2] of hg.edges) {
        const sx = p2.x - p1.x;
        const sy = p2.y - p1.y;
        const denom = dx * sy - dy * sx;
        if (Math.abs(denom) < 1e-9) continue;
        const qpx = p1.x - origin.x;
        const qpy = p1.y - origin.y;
        const t = (qpx * sy - qpy * sx) / denom;
        const u = (qpx * dy - qpy * dx) / denom;
        if (
          t >= RAY_START_EPS &&
          t <= maxDist + HOUSE_HIT_EPS &&
          u >= -1e-6 &&
          u <= 1 + 1e-6 &&
          t < nearest
        ) {
          nearest = t;
        }
      }
    }
    return nearest;
  };

  // Clip a candidate sprinkler sector strictly away from all houses so no water hits a house.
  const clipSectorFromHouses = (
    origin: Point,
    desiredStart: number,
    desiredEnd: number,
    desiredRadius: number,
    lawn: LawnShape
  ): { startAngle: number; endAngle: number; radius: number } | null => {
    const rawSpan = desiredEnd - desiredStart;
    const isFull = rawSpan >= 359;
    const normStart = ((desiredStart % 360) + 360) % 360;
    const span = isFull ? 360 : Math.min(360, Math.max(0, rawSpan));
    if (span < 15) return null;

    if (houses.length === 0) {
      return {
        startAngle: desiredStart,
        endAngle: desiredEnd,
        radius: desiredRadius,
      };
    }

    const evaluateAtRadius = (r: number) => {
      const stepDeg = 2;
      const numSamples = isFull ? 180 : Math.max(2, Math.floor(span / stepDeg) + 1);
      const safe: boolean[] = new Array(numSamples);
      const hitsLawn: boolean[] = new Array(numSamples);

      let anyBlocked = false;
      for (let i = 0; i < numSamples; i++) {
        const deg = isFull
          ? i * stepDeg
          : normStart + Math.min(span, i * stepDeg);
        const rad = (deg * Math.PI) / 180;
        const dHouse = rayDistanceToHouse(origin, rad, r);
        const isSafe = dHouse > r + HOUSE_HIT_EPS;
        safe[i] = isSafe;
        if (!isSafe) anyBlocked = true;

        // Check if this direction points onto the lawn
        const probeDist = Math.min(r * 0.45, Math.max(0.35, r * 0.2));
        hitsLawn[i] = pointInShape(
          {
            x: origin.x + Math.cos(rad) * probeDist,
            y: origin.y + Math.sin(rad) * probeDist,
          },
          lawn
        );
      }

      if (!anyBlocked) {
        return {
          startAngle: desiredStart,
          endAngle: desiredEnd,
          radius: r,
          lawnScore: hitsLawn.filter(Boolean).length,
          arcSpan: span,
        };
      }

      // Extract contiguous safe runs (wrapping around 0/360 if full circle)
      const runs: { startIdx: number; endIdx: number; len: number; lawnScore: number }[] = [];
      if (isFull) {
        const firstBlocked = safe.findIndex((ok) => !ok);
        let i = firstBlocked;
        for (let visited = 0; visited < numSamples; ) {
          while (visited < numSamples && !safe[i % numSamples]) {
            i = (i + 1) % numSamples;
            visited++;
          }
          if (visited >= numSamples) break;
          const runStart = i;
          let len = 0;
          let lawnScore = 0;
          while (visited < numSamples && safe[i % numSamples]) {
            if (hitsLawn[i % numSamples]) lawnScore++;
            len++;
            i = (i + 1) % numSamples;
            visited++;
          }
          runs.push({ startIdx: runStart, endIdx: (runStart + len - 1) % numSamples, len, lawnScore });
        }
      } else {
        let i = 0;
        while (i < numSamples) {
          if (!safe[i]) {
            i++;
            continue;
          }
          const runStart = i;
          let len = 0;
          let lawnScore = 0;
          while (i < numSamples && safe[i]) {
            if (hitsLawn[i]) lawnScore++;
            len++;
            i++;
          }
          runs.push({ startIdx: runStart, endIdx: runStart + len - 1, len, lawnScore });
        }
      }

      if (runs.length === 0) return null;

      // Prefer the contiguous safe run that waters the most lawn area, tie-break by wider arc
      runs.sort((a, b) => {
        if (b.lawnScore !== a.lawnScore) return b.lawnScore - a.lawnScore;
        return b.len - a.len;
      });
      const best = runs[0];
      // Trim 1 sample margin only on blocked boundaries so spray never grazes a house wall
      const startBlocked =
        isFull || best.startIdx > 0;
      const endBlocked =
        isFull || best.endIdx < numSamples - 1;
      const trimStart = startBlocked ? stepDeg : 0;
      const trimEnd = endBlocked ? stepDeg : 0;

      const rawStartDeg = isFull
        ? best.startIdx * stepDeg
        : normStart + best.startIdx * stepDeg;
      const rawRunSpan = isFull
        ? (best.len - 1) * stepDeg
        : Math.min(span, (best.endIdx - best.startIdx) * stepDeg);

      const finalSpan = rawRunSpan - trimStart - trimEnd;
      if (finalSpan < 20) return null;

      return {
        startAngle: roundTo(rawStartDeg + trimStart, 1),
        endAngle: roundTo(rawStartDeg + trimStart + finalSpan, 1),
        radius: r,
        lawnScore: best.lawnScore,
        arcSpan: finalSpan,
      };
    };

    // First try full throw radius; if too narrow/blocked (e.g. tight strip by a house), reduce radius
    const fullAttempt = evaluateAtRadius(desiredRadius);
    if (fullAttempt && fullAttempt.arcSpan >= 45) {
      return {
        startAngle: fullAttempt.startAngle,
        endAngle: fullAttempt.endAngle,
        radius: fullAttempt.radius,
      };
    }

    const factors = [0.75, 0.55, 0.4];
    for (const f of factors) {
      const rTry = Math.max(1.5, roundTo(desiredRadius * f, 1));
      if (rTry >= desiredRadius - 0.1) continue;
      const attempt = evaluateAtRadius(rTry);
      if (attempt && attempt.arcSpan >= 45) {
        return {
          startAngle: attempt.startAngle,
          endAngle: attempt.endAngle,
          radius: attempt.radius,
        };
      }
    }

    if (fullAttempt) {
      return {
        startAngle: fullAttempt.startAngle,
        endAngle: fullAttempt.endAngle,
        radius: fullAttempt.radius,
      };
    }
    return null;
  };

  interface CandidateHead {
    x: number;
    y: number;
    radius: number;
    startAngle: number;
    endAngle: number;
    kind: 'spray' | 'rotary';
    lawn: LawnShape;
    priority: number; // higher kept when deduplicating close heads
  }

  const pushUniqueHead = (list: CandidateHead[], cand: CandidateHead, minSpacing: number) => {
    for (let i = 0; i < list.length; i++) {
      if (distance(list[i], cand) < minSpacing) {
        if (cand.priority > list[i].priority) {
          list[i] = cand;
        }
        return;
      }
    }
    list.push(cand);
  };

  // Helper to place boundary heads along any house edge that sits inside or borders a lawn
  const addHouseEdgeHeadsForLawn = (
    lawn: LawnShape,
    radius: number,
    kind: 'spray' | 'rotary',
    candidates: CandidateHead[]
  ) => {
    for (const hg of houseGeoms) {
      if (hg.isCircle && hg.shape.kind === 'circle') {
        const cr = hg.shape.radius;
        const circum = 2 * Math.PI * cr;
        const count = Math.max(4, Math.min(16, Math.ceil(circum / Math.max(2.5, radius))));
        for (let i = 0; i < count; i++) {
          const ang = (i * 2 * Math.PI) / count;
          const ox = hg.shape.cx + Math.cos(ang) * (cr + 0.12);
          const oy = hg.shape.cy + Math.sin(ang) * (cr + 0.12);
          const pt = { x: ox, y: oy };
          if (!pointInShape(pt, lawn) || isInsideObstacle(pt)) continue;
          const deg = (ang * 180) / Math.PI;
          pushUniqueHead(
            candidates,
            {
              x: roundTo(ox, 2),
              y: roundTo(oy, 2),
              radius,
              startAngle: deg - 90,
              endAngle: deg + 90,
              kind,
              lawn,
              priority: 2,
            },
            Math.max(0.9, radius * 0.35)
          );
        }
        continue;
      }

      const pts =
        hg.shape.kind === 'rect'
          ? rectToPoints(hg.shape)
          : hg.shape.kind === 'polygon'
            ? hg.shape.points
            : [];
      if (pts.length < 3) continue;
      const signedH = polygonSignedArea(pts);

      for (let i = 0; i < pts.length; i++) {
        const prev = pts[(i - 1 + pts.length) % pts.length];
        const curr = pts[i];
        const next = pts[(i + 1) % pts.length];

        // Outer corner offset into lawn along bisector of outward normals
        const n1 = getOutwardNormal(prev, curr, signedH);
        const n2 = getOutwardNormal(curr, next, signedH);
        const bx = n1.x + n2.x;
        const by = n1.y + n2.y;
        const blen = Math.hypot(bx, by) || 1;
        const cornerPt = {
          x: curr.x + (bx / blen) * 0.14,
          y: curr.y + (by / blen) * 0.14,
        };
        if (pointInShape(cornerPt, lawn) && !isInsideObstacle(cornerPt)) {
          pushUniqueHead(
            candidates,
            {
              x: roundTo(cornerPt.x, 2),
              y: roundTo(cornerPt.y, 2),
              radius,
              startAngle: 0,
              endAngle: 360,
              kind,
              lawn,
              priority: 2,
            },
            Math.max(0.9, radius * 0.35)
          );
        }

        // Subdivide house edges that touch/traverse the lawn
        const edgeLen = distance(curr, next);
        if (edgeLen > radius * 0.9) {
          const steps = Math.min(14, Math.ceil(edgeLen / radius));
          const out = getOutwardNormal(curr, next, signedH);
          const outDeg = (Math.atan2(out.y, out.x) * 180) / Math.PI;
          for (let k = 1; k < steps; k++) {
            const t = k / steps;
            const mx = curr.x + (next.x - curr.x) * t + out.x * 0.12;
            const my = curr.y + (next.y - curr.y) * t + out.y * 0.12;
            const mpt = { x: mx, y: my };
            if (!pointInShape(mpt, lawn) || isInsideObstacle(mpt)) continue;
            pushUniqueHead(
              candidates,
              {
                x: roundTo(mx, 2),
                y: roundTo(my, 2),
                radius,
                startAngle: outDeg - 90,
                endAngle: outDeg + 90,
                kind,
                lawn,
                priority: 2,
              },
              Math.max(0.9, radius * 0.35)
            );
          }
        }
      }
    }
  };

  for (const lawn of lawns) {
    const area = shapeArea(lawn);
    if (area < 2) continue;
    const candidates: CandidateHead[] = [];

    if (lawn.kind === 'rect') {
      const w = lawn.width;
      const h = lawn.height;
      const minSide = Math.min(w, h);
      const isCommercial = minSide >= 25 || area >= 900;
      const isLarge = minSide >= 7.5;
      const radius = isCommercial
        ? 15.0
        : isLarge
          ? 8.0
          : Math.min(5.0, Math.max(3.0, minSide * 0.75));
      const kind = isLarge ? 'rotary' : 'spray';

      // Ensure strict head-to-head spacing <= radius across both width and height (including middle!)
      const cols = Math.min(18, Math.max(2, Math.ceil(w / radius) + 1));
      const rows = Math.min(18, Math.max(2, Math.ceil(h / radius) + 1));

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = lawn.x + (c / (cols - 1)) * w;
          const y = lawn.y + (r / (rows - 1)) * h;
          if (isInsideObstacle({ x, y })) continue;

          const onTop = r === 0;
          const onBottom = r === rows - 1;
          const onLeft = c === 0;
          const onRight = c === cols - 1;

          let startAngle = 0;
          let endAngle = 360;

          if (onTop && onLeft) {
            startAngle = 0;
            endAngle = 90;
          } else if (onTop && onRight) {
            startAngle = 90;
            endAngle = 180;
          } else if (onBottom && onRight) {
            startAngle = 180;
            endAngle = 270;
          } else if (onBottom && onLeft) {
            startAngle = 270;
            endAngle = 360;
          } else if (onTop) {
            startAngle = 0;
            endAngle = 180;
          } else if (onRight) {
            startAngle = 90;
            endAngle = 270;
          } else if (onBottom) {
            startAngle = 180;
            endAngle = 360;
          } else if (onLeft) {
            startAngle = 270;
            endAngle = 450;
          }

          candidates.push({
            x: roundTo(x, 2),
            y: roundTo(y, 2),
            radius: roundTo(radius, 1),
            startAngle,
            endAngle,
            kind,
            lawn,
            priority: onTop || onBottom || onLeft || onRight ? 3 : 1,
          });
        }
      }

      addHouseEdgeHeadsForLawn(lawn, roundTo(radius, 1), kind, candidates);
    } else if (lawn.kind === 'circle') {
      const r = lawn.radius;
      const headRadius = Math.min(14.0, Math.max(3.0, r));
      const kind = r > 5 ? 'rotary' : 'spray';

      if (!isInsideObstacle({ x: lawn.cx, y: lawn.cy })) {
        candidates.push({
          x: lawn.cx,
          y: lawn.cy,
          radius: roundTo(headRadius, 1),
          startAngle: 0,
          endAngle: 360,
          kind,
          lawn,
          priority: 3,
        });
      }

      // Add concentric interior rings for large circles so radii overlap head-to-head
      if (r > headRadius * 0.95) {
        const rings = Math.max(1, Math.ceil(r / headRadius));
        for (let ring = 1; ring <= rings; ring++) {
          const ringDist = (ring / rings) * r;
          const isRim = ring === rings;
          const circum = 2 * Math.PI * ringDist;
          const count = Math.max(6, Math.min(20, Math.ceil(circum / headRadius)));
          for (let i = 0; i < count; i++) {
            const angle = (i * 2 * Math.PI) / count;
            const hx = lawn.cx + Math.cos(angle) * ringDist;
            const hy = lawn.cy + Math.sin(angle) * ringDist;
            if (isInsideObstacle({ x: hx, y: hy })) continue;
            const deg = (angle * 180) / Math.PI;
            candidates.push({
              x: roundTo(hx, 2),
              y: roundTo(hy, 2),
              radius: roundTo(headRadius, 1),
              startAngle: isRim ? deg + 90 : 0,
              endAngle: isRim ? deg + 270 : 360,
              kind,
              lawn,
              priority: isRim ? 3 : 1,
            });
          }
        }
      }

      addHouseEdgeHeadsForLawn(lawn, roundTo(headRadius, 1), kind, candidates);
    } else if (lawn.kind === 'polygon' && lawn.points.length >= 3) {
      const sampled = polygonToSampledPoints(lawn, 10);
      const signed = polygonSignedArea(sampled);
      const pts = lawn.points;
      const radius = area >= 900 ? 14.0 : area > 120 ? 7.5 : 4.5;
      const kind = area > 120 ? 'rotary' : 'spray';

      // 1) Perimeter heads at vertices and subdivided straight/curved edges (spacing <= radius)
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[(i - 1 + pts.length) % pts.length];
        const curr = pts[i];
        const next = pts[(i + 1) % pts.length];

        if (!isInsideObstacle(curr)) {
          const a1 = (Math.atan2(next.y - curr.y, next.x - curr.x) * 180) / Math.PI;
          const a2 = (Math.atan2(prev.y - curr.y, prev.x - curr.x) * 180) / Math.PI;
          let start = a1;
          let end = a2;
          if (signed < 0) {
            start = a2;
            end = a1;
          }
          if (end <= start) end += 360;

          candidates.push({
            x: curr.x,
            y: curr.y,
            radius,
            startAngle: start,
            endAngle: end,
            kind,
            lawn,
            priority: 3,
          });
        }

        const curveMid = lawn.edgeCurves?.[i];
        const curved = isEdgeCurved(curr, curveMid, next);
        const edgeLen = curved
          ? quadraticArcLength(curr, curveMid, next)
          : distance(curr, next);

        if (edgeLen > radius * 1.05) {
          const steps = Math.min(18, Math.ceil(edgeLen / radius));
          const ctrl = curved ? getQuadraticControlPoint(curr, curveMid, next) : null;
          for (let k = 1; k < steps; k++) {
            const t = k / steps;
            let mx: number;
            let my: number;
            let tangentStart: Point;
            let tangentEnd: Point;
            if (ctrl) {
              const pOn = evalQuadraticBezier(curr, ctrl, next, t);
              mx = pOn.x;
              my = pOn.y;
              tangentStart = evalQuadraticBezier(curr, ctrl, next, Math.max(0, t - 0.02));
              tangentEnd = evalQuadraticBezier(curr, ctrl, next, Math.min(1, t + 0.02));
            } else {
              mx = curr.x + (next.x - curr.x) * t;
              my = curr.y + (next.y - curr.y) * t;
              tangentStart = curr;
              tangentEnd = next;
            }
            const out = getOutwardNormal(tangentStart, tangentEnd, signed);
            const inAngle = (Math.atan2(-out.y, -out.x) * 180) / Math.PI;
            if (!isInsideObstacle({ x: mx, y: my })) {
              candidates.push({
                x: roundTo(mx, 2),
                y: roundTo(my, 2),
                radius,
                startAngle: inAngle - 90,
                endAngle: inAngle + 90,
                kind,
                lawn,
                priority: 3,
              });
            }
          }
        }
      }

      // 2) Interior grid heads in the middle of the polygon for full head-to-head overlap
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of sampled) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const bboxW = maxX - minX;
      const bboxH = maxY - minY;
      if (bboxW > radius * 1.15 && bboxH > radius * 1.15) {
        const cols = Math.min(18, Math.max(2, Math.ceil(bboxW / radius)));
        const rows = Math.min(18, Math.max(2, Math.ceil(bboxH / radius)));
        const stepX = bboxW / cols;
        const stepY = bboxH / rows;
        const minClearFromEdgeHead = radius * 0.42;

        for (let r = 1; r < rows; r++) {
          for (let c = 1; c < cols; c++) {
            const gx = minX + c * stepX;
            const gy = minY + r * stepY;
            const pt = { x: gx, y: gy };
            if (!pointInShape(pt, lawn) || isInsideObstacle(pt)) continue;
            // Skip if another head (perimeter or vertex) already covers this exact spot
            if (candidates.some((h) => distance(h, pt) < minClearFromEdgeHead)) {
              continue;
            }
            candidates.push({
              x: roundTo(gx, 2),
              y: roundTo(gy, 2),
              radius,
              startAngle: 0,
              endAngle: 360,
              kind,
              lawn,
              priority: 1,
            });
          }
        }
      }

      // 3) Heads along any house walls bordering or cutting through this polygon lawn
      addHouseEdgeHeadsForLawn(lawn, radius, kind, candidates);
    }

    // Clip every candidate head's sector strictly away from houses and push final heads
    for (const cand of candidates) {
      // Deduplicate against already placed heads on earlier overlapping lawns
      if (sprinklers.some((existing) => distance(existing, cand) < 0.45)) {
        continue;
      }
      const clipped = clipSectorFromHouses(
        { x: cand.x, y: cand.y },
        cand.startAngle,
        cand.endAngle,
        cand.radius,
        cand.lawn
      );
      if (!clipped) continue;
      sprinklers.push({
        id: `sp-${headIdx++}`,
        x: cand.x,
        y: cand.y,
        radius: clipped.radius,
        startAngle: clipped.startAngle,
        endAngle: clipped.endAngle,
        kind: cand.kind,
      });
    }
  }

  // Approximate hydraulic zones (roughly 1 zone per ~1.8 m³/h or 6-8 heads)
  const flowRateM3h = roundTo(
    sprinklers.reduce((sum, s) => sum + (s.kind === 'rotary' ? 0.34 : 0.18), 0),
    2
  );
  const zonesCount =
    netLawnArea <= 0 ? 0 : Math.max(1, Math.ceil(flowRateM3h / 1.9));

  return {
    grossLawnArea: roundTo(grossLawnArea, 1),
    obstacleArea: roundTo(obstacleArea, 1),
    netLawnArea: roundTo(netLawnArea, 1),
    totalPerimeter: roundTo(totalPerimeter, 1),
    sprinklers,
    zonesCount,
    flowRateM3h,
  };
}

export const FIELD_PRESETS: FieldPreset[] = [
  {
    id: 'l-shape',
    label: 'Г-образный у дома',
    fieldWidth: 24,
    fieldHeight: 16,
    shapes: [
      {
        id: 'preset-lawn-1',
        kind: 'polygon',
        zoneType: 'lawn',
        name: 'Основной газон',
        points: [
          { x: 2, y: 2 },
          { x: 21, y: 2 },
          { x: 21, y: 14 },
          { x: 11, y: 14 },
          { x: 11, y: 9 },
          { x: 2, y: 9 },
        ],
      },
      {
        id: 'preset-house-1',
        kind: 'rect',
        zoneType: 'obstacle',
        obstacleKind: 'house',
        name: 'Дом / Терраса',
        x: 2,
        y: 9.5,
        width: 8.5,
        height: 4.5,
      },
    ],
  },
  {
    id: 'rectangle',
    label: 'Прямоугольный 14×9 м',
    fieldWidth: 24,
    fieldHeight: 16,
    shapes: [
      {
        id: 'preset-rect-1',
        kind: 'rect',
        zoneType: 'lawn',
        name: 'Ровный газон',
        x: 5,
        y: 3.5,
        width: 14,
        height: 9,
      },
    ],
  },
  {
    id: 'complex',
    label: 'Участок с клумбой',
    fieldWidth: 28,
    fieldHeight: 18,
    shapes: [
      {
        id: 'preset-main-2',
        kind: 'rect',
        zoneType: 'lawn',
        name: 'Южный газон',
        x: 2.5,
        y: 2.5,
        width: 15,
        height: 12.5,
      },
      {
        id: 'preset-circle-2',
        kind: 'circle',
        zoneType: 'lawn',
        name: 'Круглый партер',
        cx: 22.5,
        cy: 9,
        radius: 3.5,
      },
      {
        id: 'preset-patio-2',
        kind: 'rect',
        zoneType: 'obstacle',
        obstacleKind: 'house',
        name: 'Мощёная площадка',
        x: 6.5,
        y: 6.5,
        width: 5,
        height: 4,
      },
    ],
  },
  {
    id: 'large-estate',
    label: 'Большой 80×60 м',
    fieldWidth: 100,
    fieldHeight: 80,
    shapes: [
      {
        id: 'preset-large-lawn',
        kind: 'polygon',
        zoneType: 'lawn',
        name: 'Основное поле',
        points: [
          { x: 10, y: 8 },
          { x: 90, y: 8 },
          { x: 90, y: 68 },
          { x: 45, y: 68 },
          { x: 45, y: 42 },
          { x: 10, y: 42 },
        ],
      },
      {
        id: 'preset-large-house',
        kind: 'rect',
        zoneType: 'obstacle',
        obstacleKind: 'house',
        name: 'Дом и парковка',
        x: 10,
        y: 45,
        width: 32,
        height: 23,
      },
    ],
  },
];
