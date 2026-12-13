/** Small SVG geometry helpers for the Blueprint. Pure, unit-free numbers. */

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Round to 1 decimal place so path strings stay short and stable. */
export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Pointy-top hexagon (the pod shape) as a `points` string. */
export function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    pts.push(`${r1(cx + r * Math.cos(a))},${r1(cy + r * Math.sin(a))}`);
  }
  return pts.join(" ");
}

/** A cog outline centred on (0,0), for the controller-manager. */
export function gearPath(rOuter: number, rInner: number, teeth: number): string {
  const steps = teeth * 4;
  let d = "";
  for (let i = 0; i < steps; i++) {
    const a = (Math.PI * 2 * i) / steps;
    const rr = i % 4 < 2 ? rOuter : rInner;
    d += `${i === 0 ? "M" : "L"}${r1(rr * Math.cos(a))},${r1(rr * Math.sin(a))}`;
  }
  return d + "Z";
}

/** Vertical S-curve from a to b (used for wires between rows). */
export function sCurve(a: Pt, b: Pt, pull = 0.5): string {
  const dy = (b.y - a.y) * pull;
  return `M${r1(a.x)},${r1(a.y)} C${r1(a.x)},${r1(a.y + dy)} ${r1(b.x)},${r1(b.y - dy)} ${r1(b.x)},${r1(b.y)}`;
}

/** Point at t on the cubic Bézier of an sCurve(a, b, pull). */
export function sCurvePoint(a: Pt, b: Pt, t: number, pull = 0.5): Pt {
  const dy = (b.y - a.y) * pull;
  const p1 = { x: a.x, y: a.y + dy };
  const p2 = { x: b.x, y: b.y - dy };
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * b.y,
  };
}

/** Cubic from a to b with explicit control points. */
export function cubic(a: Pt, c1: Pt, c2: Pt, b: Pt): string {
  return `M${r1(a.x)},${r1(a.y)} C${r1(c1.x)},${r1(c1.y)} ${r1(c2.x)},${r1(c2.y)} ${r1(b.x)},${r1(b.y)}`;
}

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x - 0.01 &&
  inner.y >= outer.y - 0.01 &&
  inner.x + inner.w <= outer.x + outer.w + 0.01 &&
  inner.y + inner.h <= outer.y + outer.h + 0.01;
