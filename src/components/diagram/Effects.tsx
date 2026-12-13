import type { CSSProperties, ReactNode } from "react";
import { LEG_MS, type ObjectRef, type Organ, type PathRef } from "@/lib/diagram/activity";
import { hexPoints, type Pt, type Rect } from "@/lib/diagram/geometry";
import { HEX_R, type BlueprintLayout } from "@/lib/diagram/layout";
import type { BlueprintModel } from "@/lib/diagram/model";
import { fit } from "./svgText";
import type { LiveEffect } from "./useBlueprintActivity";

/**
 * Short-lived effects drawn over the diagram: packets riding the wires,
 * organ pulses, beams, waves, draw-ins and incident chips. Every effect is
 * positioned from the CURRENT layout each render, so it follows the panel it
 * belongs to. Timing is pure CSS: each effect's root runs an invisible
 * "life" animation and is removed on its animationend, so pausing the game
 * (animation-play-state) pauses effects too, with no timers to drift.
 */

export interface Resolver {
  pod(name: string): Pt | null;
  rect(ref: ObjectRef): { box: Rect; rx: number } | null;
  organ(o: Organ): { at: Pt; r: number } | { box: Rect; rx: number };
  path(p: PathRef): string | null;
  layout: BlueprintLayout;
}

/** Where things are drawn right now (also anchors the inspect tooltips). */
export function resolver(layout: BlueprintLayout, model: BlueprintModel): Resolver {
  const uidOf = new Map<string, string>();
  for (const p of [...model.pending, ...model.workers.flatMap((n) => n.pods), ...(model.controlPlane?.pods ?? [])]) uidOf.set(p.name, p.uid);
  const organs = layout.organs;
  return {
    layout,
    pod(name) {
      const uid = uidOf.get(name);
      const pos = uid ? layout.pods[uid] : undefined;
      return pos && !pos.hidden ? { x: pos.x, y: pos.y } : null;
    },
    rect(ref) {
      switch (ref.kind) {
        case "node": {
          const n = layout.nodes.find((x) => x.name === ref.name);
          return n ? { box: n, rx: 18 } : null;
        }
        case "service": {
          const s = layout.services.find((x) => x.name === ref.name);
          return s ? { box: s, rx: s.h / 2 } : null;
        }
        case "deployment": {
          const row = layout.workloads.rows.find((r) => r.key === ref.name);
          return row ? { box: row, rx: 10 } : null;
        }
        case "configmap":
        case "secret": {
          const row = layout.configs.rows.find((r) => r.key === `${ref.kind}/${ref.name}`);
          return row ? { box: row, rx: 10 } : null;
        }
        case "pod":
          return null;
      }
    },
    organ(o) {
      switch (o) {
        case "kubectl":
          return { box: layout.kubectl, rx: 18 };
        case "registry":
          return { box: layout.registry, rx: 20 };
        case "queue":
          return { box: layout.queue, rx: 14 };
        default:
          return { at: organs[o], r: organs.r };
      }
    },
    path(p) {
      if (p.kind === "kubectl") return layout.wires.kubectl;
      if (p.kind === "etcd") return layout.wires.bus.etcd;
      return layout.nodes.find((n) => n.name === p.node)?.heartbeat ?? null;
    },
  };
}

const at = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

/** A floating label chip (e.g. "+3", "NotReady", "app=web"). */
function MarkChip({ x, y, text, anchor = "middle", delay }: { x: number; y: number; text: string; anchor?: "start" | "middle" | "end"; delay: number }) {
  const w = text.length * 6.8 + 14;
  const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  return (
    <g className="bp-fx-mark" style={at(delay)}>
      <rect x={left} y={y - 11} width={w} height={18} rx={9} />
      <text x={left + w / 2} y={y + 2} textAnchor="middle">
        {text}
      </text>
    </g>
  );
}

/** A single glyph over a pod or organ (✓ ✗ ↻ 📜 🔍). */
function Glyph({ x, y, text, delay }: { x: number; y: number; text: string; delay: number }) {
  return (
    <text x={x} y={y} textAnchor="middle" className="bp-fx-glyph" style={at(delay)}>
      {text}
    </text>
  );
}

function Outline({ box, rx, pad = 4, delay, className = "bp-fx-outline" }: { box: Rect; rx: number; pad?: number; delay: number; className?: string }) {
  return <rect x={box.x - pad} y={box.y - pad} width={box.w + pad * 2} height={box.h + pad * 2} rx={rx + pad} className={className} style={at(delay)} pathLength={1} />;
}

function Packet({ d, reverse, tone, delay }: { d: string; reverse: boolean; tone: string; delay: number }) {
  return (
    <g className={`bp-fx-leg ${reverse ? "bp-fx-leg--rev" : ""} bp-tone--${tone}`} style={{ offsetPath: `path("${d}")`, animationDelay: `${delay}ms` }}>
      <circle r={7.5} className="bp-fx-halo" />
      <circle r={3.6} className="bp-fx-dot" />
    </g>
  );
}

function body(e: LiveEffect, r: Resolver): ReactNode {
  const t0 = e.delay;
  switch (e.type) {
    case "packet":
      return e.legs.map((leg, i) => {
        const d = r.path(leg.path);
        return d ? <Packet key={i} d={d} reverse={leg.reverse} tone={leg.tone} delay={t0 + i * LEG_MS} /> : null;
      });

    case "organ": {
      const o = r.organ(e.organ);
      if ("at" in o) {
        return (
          <>
            <circle cx={o.at.x} cy={o.at.y} r={o.r + 6} className="bp-fx-ring" style={at(t0)} />
            {e.mark && (e.mark.length <= 2 ? <Glyph x={o.at.x + o.r * 0.9} y={o.at.y - o.r - 4} text={e.mark} delay={t0} /> : <MarkChip x={o.at.x} y={o.at.y - o.r - 14} text={e.mark} delay={t0} />)}
          </>
        );
      }
      return (
        <>
          <Outline box={o.box} rx={o.rx} delay={t0} />
          {e.mark && <MarkChip x={o.box.x + o.box.w - 8} y={o.box.y - 4} text={e.mark} anchor="end" delay={t0} />}
        </>
      );
    }

    case "focus": {
      if (e.target.kind === "pod") {
        const p = r.pod(e.target.name);
        if (!p) return null;
        return (
          <>
            <polygon points={hexPoints(p.x, p.y, HEX_R + 6)} className="bp-fx-ring" style={at(t0)} />
            {e.mark && <Glyph x={p.x} y={p.y - HEX_R - 8} text={e.mark} delay={t0} />}
          </>
        );
      }
      const hit = r.rect(e.target);
      if (!hit) return null;
      return (
        <>
          <Outline box={hit.box} rx={hit.rx} delay={t0} />
          {e.mark && <MarkChip x={hit.box.x + hit.box.w - 10} y={hit.box.y - 4} text={e.mark} anchor="end" delay={t0} />}
        </>
      );
    }

    case "beam": {
      // The scheduler never talks to a node: it posts a Binding to the
      // api-server, and the node's kubelet sees its new pod by watching the
      // api-server. So the beam rides scheduler → api-server (the bus, run
      // backwards), then api-server → node (the kubelet's own line, backwards).
      const node = r.layout.nodes.find((n) => n.name === e.node);
      if (!node) return null;
      const toApi = r.layout.wires.bus.scheduler;
      const toNode = node.heartbeat;
      return (
        <>
          <path d={toApi} pathLength={1} className="bp-fx-beam bp-fx-beam--rev" style={at(t0)} />
          <Packet d={toApi} reverse tone={e.tone} delay={t0} />
          <path d={toNode} pathLength={1} className="bp-fx-beam bp-fx-beam--rev" style={at(t0 + LEG_MS)} />
          <Packet d={toNode} reverse tone={e.tone} delay={t0 + LEG_MS} />
          {e.mark && <MarkChip x={node.x + node.w / 2 + 26} y={node.y - 10} text={e.mark} delay={t0 + LEG_MS * 2} />}
        </>
      );
    }

    case "wave":
      return e.pods.map((name, i) => {
        const p = r.pod(name);
        return p ? <polygon key={name} points={hexPoints(p.x, p.y, HEX_R + 5)} className="bp-fx-ring" style={at(t0 + i * 90)} /> : null;
      });

    case "draw": {
      const hit = r.rect(e.target);
      if (!hit) return null;
      return (
        <>
          <Outline box={hit.box} rx={hit.rx} pad={2} delay={t0} className="bp-fx-fill" />
          <Outline box={hit.box} rx={hit.rx} pad={2} delay={t0} className="bp-fx-draw" />
          <MarkChip x={hit.box.x + hit.box.w - 10} y={hit.box.y - 4} text={e.mark} anchor="end" delay={t0 + 500} />
        </>
      );
    }

    case "rewire":
      return r.layout.wires.selectors
        .filter((w) => w.service === e.service)
        .map((w, i) => <path key={w.id} d={w.d} pathLength={1} className="bp-fx-rewire" style={at(t0 + i * 70)} />);

    case "tag": {
      const row = r.layout.workloads.rows.find((x) => x.key === e.deployment);
      if (!row) return null;
      const width = row.w - 40;
      const flip = e.from !== e.to;
      return (
        <g className="bp-fx-tag" style={at(t0)}>
          <rect x={row.x + 32} y={row.y + 24} width={width + 4} height={17} rx={5} className="bp-fx-tag__bg" />
          {flip && (
            <text x={row.x + 36} y={row.y + 36} className="bp-fx-tag__old" style={at(t0)}>
              {fit(e.from, width, 11)}
            </text>
          )}
          <text x={row.x + 36} y={row.y + 36} className="bp-fx-tag__new" style={at(t0 + (flip ? 450 : 0))}>
            {fit(flip ? `→ ${e.to}` : `↻ restarting ${e.to}`, width, 11)}
          </text>
        </g>
      );
    }

    case "incident": {
      const hit = e.target ? (e.target.kind === "pod" ? null : r.rect(e.target)) : null;
      const lane = r.layout.servicesLane;
      const cx = hit ? hit.box.x + hit.box.w / 2 : r.layout.width / 2;
      // Above the object's own status chip (drawn at box.y - 4).
      const cy = hit ? hit.box.y - 32 : lane.y - 22;
      const w = Math.min(r.layout.width - 24, e.title.length * 7.4 + 28);
      const left = Math.max(12, Math.min(r.layout.width - 12 - w, cx - w / 2));
      return (
        <>
          {hit && <Outline box={hit.box} rx={hit.rx} pad={6} delay={t0} className="bp-fx-outline bp-fx-outline--alarm" />}
          <g className="bp-fx-incident" style={at(t0)}>
            <rect x={left} y={cy - 14} width={w} height={26} rx={13} />
            <text x={left + w / 2} y={cy + 4} textAnchor="middle">
              {fit(e.title, w - 20, 12.5, "sans")}
            </text>
          </g>
        </>
      );
    }
  }
}

function toneOf(e: LiveEffect): string {
  switch (e.type) {
    case "packet":
      return "sky";
    case "rewire":
      return "teal";
    case "tag":
      return "amber";
    case "incident":
      return "amber";
    default:
      return e.tone;
  }
}

/** The effects layer, drawn on top of the diagram. */
export function EffectsLayer({ effects, layout, model, onDone }: { effects: LiveEffect[]; layout: BlueprintLayout; model: BlueprintModel; onDone: (id: number) => void }) {
  if (effects.length === 0) return null;
  const r = resolver(layout, model);
  return (
    <g className="bp-fx-layer" aria-hidden>
      {effects.map((e) => (
        <g
          key={e.id}
          className={`bp-fx bp-tone--${toneOf(e)}`}
          style={{ "--life": `${e.life}ms`, "--delay": `${e.delay}ms` } as CSSProperties}
          onAnimationEnd={(ev) => {
            if (ev.target === ev.currentTarget) onDone(e.id);
          }}
        >
          {body(e, r)}
        </g>
      ))}
    </g>
  );
}
