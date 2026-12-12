import { memo } from "react";
import type { ServiceBox } from "@/lib/diagram/layout";
import type { ServiceView } from "@/lib/diagram/model";
import type { Rect } from "@/lib/diagram/geometry";
import { MonoBadge } from "./Panels";
import { fit, sameValue } from "./svgText";

function tone(s: ServiceView): "ok" | "warn" | "bad" {
  if (s.serving.length === 0) return "bad";
  return s.problem ? "warn" : s.health < 1 ? "warn" : "ok";
}

/** A Service as a pill: selector, ports and endpoint count at a glance. */
export const ServicePill = memo(function ServicePill({ box, s, lit }: { box: ServiceBox; s: ServiceView; lit: boolean }) {
  const t = tone(s);
  const noMatch = s.selected.length === 0;
  const portBad = s.listenPort !== null;
  const badgeW = Math.min(3, s.backends.length) * 22;
  const eps = s.endpoints.length;
  // Line 2 budget: the ports always show in full; the selector gets the rest.
  const portsW = `:${s.port}→${s.targetPort}`.length * 11 * 0.6 + 8;
  const selectorW = Math.max(40, box.w - 44 - badgeW - portsW);
  return (
    <g
      className={`bp-svc bp-inspectable bp-svc--${t} ${lit ? "bp-lit" : ""}`}
      data-inspect={`service/${s.name}`}
      tabIndex={0}
      role="img"
      aria-label={`service ${s.name}: selector app=${s.selectorApp}, port ${s.port} to ${s.targetPort}, ${eps} endpoint${eps === 1 ? "" : "s"}${
        s.problem ? `. ${s.problem.text}` : ""
      }`}
      aria-describedby="bp-tip"
    >
      <rect x={box.x} y={box.y + 4} width={box.w} height={box.h} rx={box.h / 2} className="bp-panel__shadow" />
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={box.h / 2} className="bp-svc__body" />
      <text x={box.x + 22} y={box.y + 23} className="bp-t-name">
        {fit(s.name, box.w - 44 - badgeW - 40, 13)}
      </text>
      <text x={box.x + box.w - 20 - badgeW} y={box.y + 23} textAnchor="end" className={`bp-t-count bp-t-${t === "ok" ? "ok" : t === "warn" ? "warn" : "bad"}`}>
        {eps} ep
      </text>
      <text x={box.x + 22} y={box.y + 41} className="bp-t-small">
        <tspan className={noMatch ? "bp-t-bad" : "bp-t-teal"}>{fit(`app=${s.selectorApp}`, selectorW, 11)}</tspan>
        <tspan dx={8}>:{s.port}→</tspan>
        <tspan className={portBad ? "bp-t-bad" : ""}>{s.targetPort}</tspan>
      </text>
      {s.backends.slice(0, 3).map((b, i) => (
        <MonoBadge key={b.monogram} x={box.x + box.w - 22 - i * 22} y={box.y + box.h / 2} r={11} monogram={b.monogram} hue={b.hue} />
      ))}
    </g>
  );
}, sameValue);

export function NoServices({ lane }: { lane: Rect }) {
  const x = lane.x + 140;
  const w = Math.min(420, lane.w - 140);
  return (
    <g className="bp-svc bp-svc--empty">
      <rect x={x} y={lane.y} width={w} height={58} rx={29} className="bp-svc__empty" />
      <text x={x + w / 2} y={lane.y + 34} textAnchor="middle" className="bp-t-empty">
        {fit("No Services yet. Traffic has nowhere to go", w - 30, 12, "sans")}
      </text>
    </g>
  );
}
