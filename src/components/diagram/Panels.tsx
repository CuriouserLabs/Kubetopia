import { memo, type ReactNode } from "react";
import type { Rect } from "@/lib/diagram/geometry";
import { hexPoints } from "@/lib/diagram/geometry";
import type { BlueprintLayout, RowBox } from "@/lib/diagram/layout";
import type { TraceHop, Trace } from "@/lib/diagram/activity";
import type { BlueprintModel, ConfigView, DeploymentView, EventView } from "@/lib/diagram/model";
import { BP } from "@/lib/diagram/palette";
import { CHAR_W, clock, fit, sameValue } from "./svgText";

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

/** Chunky rounded panel with the house's offset "toy" shadow. */
export function Panel({
  box,
  title,
  subtitle,
  accent = BP.panelBorder,
  radius = 16,
  className = "",
  dashed = false,
  children,
}: {
  box: Rect;
  title?: string;
  subtitle?: string;
  accent?: string;
  radius?: number;
  className?: string;
  dashed?: boolean;
  children?: ReactNode;
}) {
  return (
    <g className={`bp-panel ${className}`}>
      <rect x={box.x} y={box.y + 4} width={box.w} height={box.h} rx={radius} className="bp-panel__shadow" />
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        rx={radius}
        className="bp-panel__body"
        stroke={accent}
        strokeDasharray={dashed ? "6 5" : undefined}
      />
      {title && (
        <text x={box.x + 14} y={box.y + 22} className="bp-t-title">
          {title}
          {subtitle && (
            <tspan className="bp-t-subtitle" dx={8}>
              {subtitle}
            </tspan>
          )}
        </text>
      )}
      {children}
    </g>
  );
}

/** Small hexagon badge carrying a Deployment monogram. */
export function MonoBadge({ x, y, r = 11, monogram, hue, broken = false }: { x: number; y: number; r?: number; monogram: string; hue: string; broken?: boolean }) {
  return (
    <g className="bp-mono">
      <polygon points={hexPoints(x, y, r)} fill="#0b1630" stroke={broken ? BP.red : hue} strokeWidth={2} strokeLinejoin="round" />
      <text x={x} y={y + r * 0.36} textAnchor="middle" className="bp-t-mono-badge" fill={broken ? BP.redText : hue} fontSize={r * 0.82}>
        {monogram}
      </text>
    </g>
  );
}

function Pips({ x, y, d }: { x: number; y: number; d: DeploymentView }) {
  const shown = Math.min(d.replicas, 8);
  const pips = Array.from({ length: shown }, (_, i) => {
    if (i < d.ready) return "ready";
    if (i < d.ready + d.failing) return "failing";
    if (i < d.ready + d.failing + d.notReady) return "waiting";
    return "missing";
  });
  return (
    <g>
      {pips.map((state, i) => (
        <circle key={i} cx={x - (shown - 1 - i) * 11} cy={y} r={4.2} className={`bp-pip bp-pip--${state}`} />
      ))}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Chips: registry, kubectl, town traffic                              */
/* ------------------------------------------------------------------ */

export const RegistryChip = memo(function RegistryChip({ box, images, pulling, failing }: { box: Rect; images: number; pulling: number; failing: number }) {
  const status = failing > 0 ? `${failing} pull${failing === 1 ? "" : "s"} failing` : pulling > 0 ? `pulling ${pulling}…` : `${images} image${images === 1 ? "" : "s"}`;
  return (
    <Panel box={box} radius={20} accent={failing > 0 ? BP.violet : "#3b3170"} className="bp-chip">
      <title>Container registry: where kubelets pull pod images from</title>
      <text x={box.x + 14} y={box.y + 25} className="bp-t-chip">
        📦 registry
      </text>
      <text x={box.x + box.w - 14} y={box.y + 25} textAnchor="end" className={`bp-t-small ${failing > 0 ? "bp-t-bad" : pulling > 0 ? "bp-t-sky" : ""}`}>
        {fit(status, box.w - 120, 11)}
      </text>
    </Panel>
  );
}, sameValue);

/** Pack trace hops into at most `maxLines` lines of `perLine` characters,
 *  dropping the oldest hops (behind a "…") when they don't all fit. */
function packHops(hops: TraceHop[], perLine: number, maxLines: number) {
  const tokens = (from: number) =>
    hops.slice(from).map((h, i) => ({ hop: h, text: `${i === 0 && from > 0 ? "… " : i > 0 ? "› " : ""}${fit(h.label, perLine * 10 * CHAR_W.mono, 10)}` }));
  for (let from = 0; from < hops.length; from++) {
    const lines: { hop: TraceHop; text: string; col: number }[][] = [[]];
    let col = 0;
    for (const t of tokens(from)) {
      if (col > 0 && col + t.text.length > perLine) {
        lines.push([]);
        col = 0;
      }
      lines[lines.length - 1].push({ ...t, col });
      col += t.text.length + 1;
    }
    if (lines.length <= maxLines) return lines;
  }
  return [];
}

/**
 * The player's console in the diagram. Every command leaves from here; the
 * card shows the last one and its route, hop by hop, lighting each hop only
 * when the cluster proves it happened (see lib/diagram/activity.ts).
 */
export const KubectlCard = memo(function KubectlCard({ box, pointRight, trace }: { box: Rect; pointRight: boolean; trace: Trace | null }) {
  const narrow = box.w < 250;
  const size = 10;
  const charW = size * CHAR_W.mono;
  const perLine = Math.max(8, Math.floor((box.w - 28) / charW));
  const firstHopY = box.y + (narrow ? 58 : 44);
  const lineH = 14.5;
  const maxLines = Math.max(1, Math.floor((box.y + box.h - 6 - firstHopY) / lineH) + 1);
  const lines = trace ? packHops(trace.hops, perLine, maxLines) : [];
  const failed = trace?.cls === "invalid" || trace?.cls === "rejected";
  const cmdX = narrow ? box.x + 14 : box.x + 108;
  const cmdY = narrow ? box.y + 41 : box.y + 25;
  return (
    <Panel box={box} radius={18} accent={BP.sky} className="bp-chip bp-chip--kubectl">
      <title>kubectl: every command you type in the console goes to the kube-apiserver. The trace shows where the last one went.</title>
      <text x={box.x + 14} y={box.y + 25} className="bp-t-chip bp-t-sky">
        {">_ kubectl"}
      </text>
      {trace ? (
        <text key={trace.seq} x={cmdX} y={cmdY} className={`bp-trace__cmd ${failed ? "bp-t-bad" : ""}`}>
          {fit(`$ ${trace.label}`, box.x + box.w - 12 - cmdX, 11)}
        </text>
      ) : (
        <text x={narrow ? cmdX : box.x + box.w - 14} y={cmdY} textAnchor={narrow ? "start" : "end"} className="bp-t-small">
          {pointRight && !narrow ? "your console ▶" : "your console"}
        </text>
      )}
      {trace ? (
        lines.map((line, li) =>
          line.map(({ hop, text, col }) => (
            <text
              key={`${trace.seq}:${hop.key}`}
              x={box.x + 14 + col * charW}
              y={firstHopY + li * lineH}
              className={`bp-trace__hop bp-tone--${hop.tone}`}
              style={{ animationDelay: `${hop.delay}ms` }}
            >
              {text}
            </text>
          ))
        )
      ) : (
        <text x={box.x + 14} y={firstHopY} className="bp-t-tiny">
          {fit("type a command: watch where it goes", box.w - 28, 10)}
        </text>
      )}
    </Panel>
  );
}, sameValue);

export const TrafficChip = memo(function TrafficChip({ box, up, total }: { box: Rect; up: number; total: number }) {
  return (
    <Panel box={box} radius={22} accent={BP.tealDeep} className="bp-chip">
      <title>Townsfolk requests arrive here and are routed by Services to Ready pods</title>
      <text x={box.x + box.w / 2} y={box.y + 20} textAnchor="middle" className="bp-t-chip">
        🌐 traffic
      </text>
      <text x={box.x + box.w / 2} y={box.y + 36} textAnchor="middle" className={`bp-t-small ${total > 0 && up < total ? "bp-t-warn" : "bp-t-teal"}`}>
        {total === 0 ? "no services" : `${up}/${total} serving`}
      </text>
    </Panel>
  );
}, sameValue);

/* ------------------------------------------------------------------ */
/* Workloads (Deployments)                                             */
/* ------------------------------------------------------------------ */

const WorkloadRow = memo(function WorkloadRow({ row, d, lit }: { row: RowBox; d: DeploymentView; lit: boolean }) {
  const issue = d.issues[0];
  const pipsRight = row.x + row.w - 44;
  const nameW = row.w - 44 - Math.min(d.replicas, 8) * 11 - 50;
  const line2 = issue ? `⚠ ${issue.text}` : d.image;
  return (
    <g
      className={`bp-row bp-inspectable ${lit ? "bp-lit" : ""}`}
      data-inspect={`deployment/${d.name}`}
      tabIndex={0}
      role="img"
      aria-label={`deployment ${d.name}: ${d.ready} of ${d.replicas} ready, image ${d.image}${d.issues.map((i) => `. ${i.text}`).join("")}`}
      aria-describedby="bp-tip"
    >
      <rect x={row.x - 4} y={row.y + 2} width={row.w + 8} height={row.h - 4} rx={10} className="bp-row__hit" />
      {issue && <rect x={row.x - 2} y={row.y + 6} width={3} height={row.h - 12} rx={1.5} fill={issue.severity === "error" ? BP.red : BP.amber} />}
      <MonoBadge x={row.x + 16} y={row.y + row.h / 2} monogram={d.monogram} hue={d.hue} />
      <text x={row.x + 36} y={row.y + 19} className="bp-t-name">
        {fit(d.name, nameW, 13)}
        {d.critical && (
          <tspan className="bp-t-critical" dx={6}>
            ★
          </tspan>
        )}
      </text>
      <text x={row.x + 36} y={row.y + 36} className={`bp-t-small ${issue ? (issue.severity === "error" ? "bp-t-bad" : "bp-t-warn") : ""}`}>
        {fit(line2, row.w - 44, 11)}
      </text>
      <Pips x={pipsRight} y={row.y + 15} d={d} />
      <text x={row.x + row.w - 4} y={row.y + 19} textAnchor="end" className={`bp-t-count ${d.ready >= d.replicas && d.replicas > 0 ? "bp-t-ok" : "bp-t-warn"}`}>
        {d.ready}/{d.replicas}
      </text>
    </g>
  );
}, sameValue);

export function WorkloadDesk({ layout, model, lit = null }: { layout: BlueprintLayout; model: BlueprintModel; lit?: string | null }) {
  const box = layout.workloads;
  return (
    <Panel box={box} title="WORKLOADS" subtitle="Deployments">
      {model.deployments.length === 0 ? (
        <EmptyRow box={box} text="No Deployments yet. kubectl apply -f one" />
      ) : (
        model.deployments.map((d, i) => <WorkloadRow key={d.name} row={box.rows[i]} d={d} lit={lit === d.name} />)
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* ConfigMaps & Secrets                                                */
/* ------------------------------------------------------------------ */

const ConfigRow = memo(function ConfigRow({ row, c }: { row: RowBox; c: ConfigView }) {
  const icon = c.kind === "secret" ? "🔐" : "📜";
  const prefix = c.kind === "secret" ? "secret" : "cm";
  const keys = c.ghost
    ? "not found: the kubelet can't start pods that need it"
    : c.keys.length === 0
      ? "no keys"
      : c.kind === "secret"
        ? `${c.keys.join(", ")} = ••••`
        : `keys: ${c.keys.join(", ")}`;
  const badgeW = c.usedBy.length * 24;
  return (
    <g
      className={`bp-row bp-inspectable ${c.ghost ? "bp-row--ghost" : ""}`}
      data-inspect={`${c.kind}/${c.name}`}
      tabIndex={0}
      role="img"
      aria-label={`${c.kind === "secret" ? "secret" : "configmap"} ${c.name}: ${c.ghost ? "not found" : `${c.keys.length} key${c.keys.length === 1 ? "" : "s"}`}`}
      aria-describedby="bp-tip"
    >
      <rect x={row.x - 4} y={row.y + 2} width={row.w + 8} height={row.h - 4} rx={10} className="bp-row__hit" />
      {c.ghost && <rect x={row.x} y={row.y + 3} width={row.w} height={row.h - 6} rx={10} className="bp-ghost" />}
      <text x={row.x + 8} y={row.y + 18} className="bp-t-name">
        <tspan>{icon} </tspan>
        <tspan className="bp-t-muted">{prefix}/</tspan>
        {fit(c.name, row.w - 70 - badgeW, 13)}
      </text>
      <text x={row.x + 8} y={row.y + 34} className={`bp-t-small ${c.ghost ? "bp-t-bad" : ""}`}>
        {fit(keys, row.w - 16 - badgeW, 11)}
      </text>
      {c.usedBy.map((u, i) => (
        <MonoBadge key={`${u.monogram}${i}`} x={row.x + row.w - 12 - i * 24} y={row.y + row.h / 2} r={11} monogram={u.monogram} hue={u.hue} broken={u.broken} />
      ))}
    </g>
  );
}, sameValue);

export function ConfigShelf({ layout, model }: { layout: BlueprintLayout; model: BlueprintModel }) {
  const box = layout.configs;
  return (
    <Panel box={box} title="CONFIG" subtitle="ConfigMaps & Secrets">
      {model.configs.length === 0 ? (
        <EmptyRow box={box} text="No ConfigMaps or Secrets" />
      ) : (
        model.configs.map((c, i) => <ConfigRow key={`${c.kind}/${c.name}`} row={box.rows[i]} c={c} />)
      )}
    </Panel>
  );
}

function EmptyRow({ box, text }: { box: Rect; text: string }) {
  return (
    <text x={box.x + box.w / 2} y={box.y + 34 + 26} textAnchor="middle" className="bp-t-empty">
      {fit(text, box.w - 24, 12, "sans")}
    </text>
  );
}

/* ------------------------------------------------------------------ */
/* kube-events ticker                                                  */
/* ------------------------------------------------------------------ */

export function EventTicker({ box, events, sinceTick }: { box: Rect; events: EventView[]; sinceTick: number }) {
  const lines = events.slice(0, 2);
  return (
    <Panel box={box} radius={14} className="bp-ticker">
      <text x={box.x + 14} y={box.y + 24} className="bp-t-title">
        kube-events
      </text>
      {lines.length === 0 && (
        <text x={box.x + 130} y={box.y + 24} className="bp-t-empty">
          quiet so far
        </text>
      )}
      {lines.map((e, i) => {
        const y = box.y + 24 + i * 20;
        const warn = e.type === "Warning";
        return (
          <g key={e.key} className={`bp-event ${i === 0 && e.tick > sinceTick ? "bp-event--new" : i > 0 ? "bp-event--old" : ""}`}>
            <text x={box.x + 130} y={y} className={`bp-t-event ${warn ? "bp-t-bad" : ""}`}>
              <tspan className="bp-t-muted">{clock(e.tick)} </tspan>
              <tspan>{warn ? "⚠ " : "· "}</tspan>
              <tspan className={warn ? "" : "bp-t-sky"}>{e.object} </tspan>
              <tspan className={warn ? "" : "bp-t-text"}>{fit(e.message, box.w - 150 - (e.object.length + 10) * 7, 11.5)}</tspan>
            </text>
          </g>
        );
      })}
    </Panel>
  );
}
