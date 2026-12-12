/** Approximate glyph widths (CSS px per char) for truncating SVG text. */
export const CHAR_W = { mono: 0.6, sans: 0.56 } as const;

/** Truncate `text` with an ellipsis so it fits `width` px at `size` px. */
export function fit(text: string, width: number, size: number, family: keyof typeof CHAR_W = "mono"): string {
  const max = Math.floor(width / (size * CHAR_W[family]));
  if (max <= 1) return "";
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

/** m:ss for a tick count (one tick ≈ one second). */
export function clock(tick: number): string {
  return `${Math.floor(tick / 60)}:${(tick % 60).toString().padStart(2, "0")}`;
}

/**
 * memo() comparator for components whose props are small plain data. The
 * layout is rebuilt every tick, so boxes and view rows are new objects even
 * when nothing moved; comparing by value keeps a tick's re-render to the
 * chips that actually changed.
 */
export function sameValue<P>(a: P, b: P): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
