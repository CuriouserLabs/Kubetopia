import type { TraceHop } from "@/lib/diagram/activity";

/** Approximate glyph widths (CSS px per char) for truncating SVG text. */
export const CHAR_W = { mono: 0.6, sans: 0.56 } as const;

/** Truncate `text` with an ellipsis so it fits `width` px at `size` px. */
export function fit(text: string, width: number, size: number, family: keyof typeof CHAR_W = "mono"): string {
  const max = Math.floor(width / (size * CHAR_W[family]));
  if (max <= 1) return "";
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

/** One run of trace text on the kubectl card: a whole hop, or one wrapped part of a long one. */
export interface PackedHop {
  hop: TraceHop;
  text: string;
  /** Column (in characters) the text starts at. */
  col: number;
  /** 0 for a hop's first run; 1, 2… for the lines a long hop wraps onto. */
  part: number;
}

/**
 * Where a hop label may wrap: between words, and before the "@node" of a
 * word too long for a line on its own (`kubelet@worker-2` on a narrow card).
 */
function wrapPieces(text: string, perLine: number, lead: string): { piece: string; glue: string }[] {
  return text.split(" ").flatMap((word, i) => {
    const parts = (i === 0 ? lead : "").length + word.length > perLine ? word.split(/(?=@)/) : [word];
    return parts.map((piece, j) => ({ piece, glue: j > 0 || i === 0 ? "" : " " }));
  });
}

/**
 * Pack trace hops into at most `maxLines` lines of `perLine` characters,
 * dropping the oldest hops (behind a "…") when they don't all fit. A hop that
 * fits on a line is never split; one longer than a line wraps at its spaces
 * (see wrapPieces) instead of being cut, so the node a failure names stays
 * readable on the narrowest card.
 */
export function packHops(hops: TraceHop[], perLine: number, maxLines: number): PackedHop[][] {
  for (let from = 0; from < hops.length; from++) {
    const lines: PackedHop[][] = [[]];
    let col = 0;
    const place = (hop: TraceHop, text: string, part: number) => {
      lines[lines.length - 1].push({ hop, text, col, part });
      col += text.length + 1;
    };
    const newLine = () => {
      lines.push([]);
      col = 0;
    };
    hops.slice(from).forEach((hop, i) => {
      const lead = i === 0 && from > 0 ? "… " : i > 0 ? "› " : "";
      const whole = lead + hop.label;
      if (whole.length <= perLine) {
        if (col > 0 && col + whole.length > perLine) newLine();
        place(hop, whole, 0);
        return;
      }
      let run = "";
      let part = 0;
      for (const [k, { piece, glue }] of wrapPieces(hop.label, perLine, lead).entries()) {
        const next = k === 0 ? lead + piece : run + glue + piece;
        if (col + next.length <= perLine) {
          run = next;
          continue;
        }
        if (run) place(hop, run, part++);
        if (col > 0) newLine();
        const start = k === 0 ? lead + piece : piece;
        run = fit(start, perLine * 10 * CHAR_W.mono, 10);
      }
      if (run) place(hop, run, part);
    });
    if (lines.length <= maxLines) return lines;
  }
  return [];
}

/** The kubectl card's trace text: where it starts, and its packed lines. */
export function kubectlTraceText(box: { w: number; h: number; y: number }, hops: TraceHop[]) {
  const narrow = box.w < 250;
  const charW = 10 * CHAR_W.mono;
  const perLine = Math.max(8, Math.floor((box.w - 28) / charW));
  const firstHopY = box.y + (narrow ? 58 : 44);
  const lineH = 14.5;
  const maxLines = Math.max(1, Math.floor((box.y + box.h - 6 - firstHopY) / lineH) + 1);
  return { narrow, charW, perLine, maxLines, firstHopY, lineH, lines: packHops(hops, perLine, maxLines) };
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
