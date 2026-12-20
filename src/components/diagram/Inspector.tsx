"use client";

import { useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { inspect, parseInspectKey, type InspectTone } from "@/lib/diagram/inspect";
import { HEX_R, type BlueprintLayout } from "@/lib/diagram/layout";
import type { BlueprintModel } from "@/lib/diagram/model";
import type { Rect } from "@/lib/diagram/geometry";
import type { Cluster } from "@curiouserlabs/kube-engine";
import { resolver } from "./Effects";

/** An inspected object, and the on-screen room around it when it was picked. */
export interface InspectTarget {
  key: string;
  /** Visible px between the scroll area's top / bottom edge and the object. */
  above: number;
  below: number;
}

/** The element under the pointer / in focus that carries a `data-inspect` key. */
function targetOf(t: EventTarget | null): InspectTarget | null {
  const el = t instanceof Element ? t.closest("[data-inspect]") : null;
  const key = el?.getAttribute("data-inspect");
  if (!el || !key) return null;
  // Measured here, in the event, because the scene scrolls: the card opens on
  // the side with room in the viewport, not in the diagram.
  const r = el.getBoundingClientRect();
  const area = el.closest(".bp")?.getBoundingClientRect();
  return { key, above: r.top - (area?.top ?? 0), below: (area?.bottom ?? window.innerHeight) - r.bottom };
}

/**
 * Which object the player is inspecting: the one under the pointer, else the
 * one with keyboard focus (a tap focuses it too, so touch works). Escape hides
 * the card until the target changes. One set of handlers on the SVG root, so
 * the memoised chips only carry a `data-inspect` attribute.
 */
export function useInspectTarget() {
  const [hover, setHover] = useState<InspectTarget | null>(null);
  const [focus, setFocus] = useState<InspectTarget | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  const active = hover ?? focus;
  const handlers = {
    onPointerOver: (e: PointerEvent<SVGSVGElement>) => {
      const t = targetOf(e.target);
      if (t?.key !== hover?.key) {
        setHover(t);
        setHidden(null);
      }
    },
    onPointerLeave: () => setHover(null),
    onFocus: (e: FocusEvent<SVGSVGElement>) => {
      setFocus(targetOf(e.target));
      setHidden(null);
    },
    onBlur: () => setFocus(null),
    onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
      if (e.key === "Escape" && active) setHidden(active.key);
    },
  };
  return { active: active && active.key !== hidden ? active : null, handlers };
}

const TIP_W = 320;
const GAP = 10;

/** A rough height, so the card can open on the side with room without measuring. */
const estimateHeight = (rows: number, notes: number) => 62 + rows * 19 + notes * 36;

/**
 * The inspect card: what `kubectl describe` would say about the object,
 * live (it re-renders every tick), anchored to where the object is drawn.
 */
export function InspectTip({
  target,
  cluster,
  model,
  layout,
  scale,
  topInset,
}: {
  target: InspectTarget | null;
  cluster: Cluster;
  model: BlueprintModel;
  layout: BlueprintLayout;
  scale: number;
  topInset: number;
}) {
  const ref = parseInspectKey(target?.key);
  if (!ref) return null;
  const info = inspect(cluster, model, ref);
  if (!info) return null;
  const r = resolver(layout, model);
  let box: Rect | null;
  if (ref.kind === "pod") {
    const at = r.pod(ref.name);
    box = at ? { x: at.x - HEX_R, y: at.y - HEX_R, w: HEX_R * 2, h: HEX_R * 2 } : null;
  } else {
    box = r.rect(ref)?.box ?? null;
  }
  if (!box) return null;

  const stageW = layout.width * scale;
  const w = Math.min(TIP_W, stageW - 16);
  const anchorX = (box.x + box.w / 2) * scale;
  const left = Math.max(8, Math.min(stageW - w - 8, anchorX - w / 2));
  // Open above when it fits under the HUD, else below. In a scene too short
  // for either (a phone), pin it to the top of the visible area, under the HUD.
  const need = estimateHeight(info.rows.length, info.notes.length) + GAP;
  const roomAbove = (target?.above ?? box.y * scale) - topInset;
  const roomBelow = target?.below ?? Infinity;
  const place = roomAbove >= need ? "above" : roomBelow >= need || !target ? "below" : "pinned";
  const top =
    place === "above"
      ? box.y * scale - GAP
      : place === "below"
        ? (box.y + box.h) * scale + GAP
        : box.y * scale - (target?.above ?? 0) + topInset + GAP;
  const style: React.CSSProperties & Record<"--caret-x", string> = {
    left,
    width: w,
    top,
    "--caret-x": `${Math.max(14, Math.min(w - 14, anchorX - left))}px`,
  };
  const tone = (t: InspectTone | undefined) => (t ? `bp-tip--${t}` : "");
  return (
    <div id="bp-tip" role="tooltip" className={`bp-tip bp-tip--${place}`} style={style}>
      <div className="bp-tip__head">
        <span className="bp-tip__kind">{ref.kind}</span>
        <span className="bp-tip__name">{ref.name}</span>
        <span className={`bp-tip__status ${tone(info.status.tone)}`}>{info.status.text}</span>
      </div>
      <dl className="bp-tip__rows">
        {info.rows.map((row, i) => (
          <div key={`${row.label}${i}`} className="bp-tip__row">
            <dt>{row.label}</dt>
            <dd className={tone(row.tone)}>{row.value}</dd>
          </div>
        ))}
      </dl>
      {info.notes.length > 0 && (
        <ul className="bp-tip__notes">
          {info.notes.map((n, i) => (
            <li key={i} className={n.severity === "error" ? "bp-tip--bad" : "bp-tip--warn"}>
              {n.text}
            </li>
          ))}
        </ul>
      )}
      <div className="bp-tip__cmd">
        <span aria-hidden>$ </span>
        {info.command}
      </div>
    </div>
  );
}
