/**
 * Blueprint layout: where every panel, pod and wire goes. A pure function of
 * the view model and the container width, so it is deterministic and testable.
 * One SVG unit = one CSS pixel at the default fit, which keeps text readable;
 * narrower containers get a re-arranged layout rather than a shrunken one.
 *
 *   wide    (≥ 1000)  registry+Workloads │ Control plane + queue │ kubectl+Config
 *   medium  (640–999) registry │ Control plane │ kubectl, then Workloads │ Config
 *   compact (< 640)   everything stacked (registry, kubectl, control plane…), no events ticker
 *
 * Then, in every mode: Services lane → worker node cards → events ticker
 * (compact: no ticker) with the legend button at its right.
 */
import type { BlueprintModel } from "./model";
import { cubic, type Pt, type Rect, sCurve, sCurvePoint } from "./geometry";

export type LayoutMode = "wide" | "medium" | "compact";

export const HEX_R = 15;
const HEX_W = Math.sqrt(3) * HEX_R; // ≈ 26
const SLOT_DX = 34;
const SLOT_DY = 36;

const PAD = 20;
const GAP = 20;
const CHIP_H = 40;
/** The kubectl console card: wide cards show the command trace on 2 lines,
 *  narrow ones (beside the control plane) on 4. */
export const KUBECTL_H = { wide: 72, narrow: 108 } as const;
const PANEL_HEAD = 34;
const WORKLOAD_ROW = 46;
const CONFIG_ROW = 42;
const CP_H = 164;
const QUEUE_H = 48;
const SERVICE_H = 58;
const NODE_HEAD = 46;
const NODE_METERS = 32;
const TICKER_H = 58;
/** The legend button: beside the ticker, or on its own row in compact. */
const LEGEND_W = { side: 116, compact: 150 } as const;
const LEGEND_COMPACT_H = 36;
const MIN_NODE_W = 230;
const MAX_NODE_W = 360;
const MIN_PILL_W = 190;
const MAX_PILL_W = 250;
const TRAFFIC_W = 118;

export interface PodPos {
  x: number;
  y: number;
  where: "node" | "queue";
  /** Queue overflow: drawn under the "+N" counter, not individually. */
  hidden: boolean;
}

export interface RowBox extends Rect {
  key: string;
}

export interface NodeBox extends Rect {
  name: string;
  /** Kubelet ↔ api-server status line. */
  heartbeat: string;
}

export interface ServiceBox extends Rect {
  name: string;
  /** Arc from the town-traffic source. */
  traffic: string;
}

export type WireState = "serving" | "port" | "waiting" | "dead";

export interface Wire {
  id: string;
  service: string;
  /** The selected pod's uid (null for the "selects nothing" stub). */
  pod: string | null;
  d: string;
  state: WireState;
  /** Where to draw the ⛔ / ∅ marker for broken wires. */
  marker: Pt | null;
}

export interface BlueprintLayout {
  mode: LayoutMode;
  width: number;
  height: number;
  /** Where the diagram starts: just under the HUD. */
  top: number;
  registry: Rect;
  kubectl: Rect;
  controlPlane: Rect;
  organs: { etcd: Pt; apiserver: Pt; controllers: Pt; scheduler: Pt; r: number };
  queue: Rect & { capacity: number; overflowAt: Pt };
  workloads: Rect & { rows: RowBox[] };
  configs: Rect & { rows: RowBox[] };
  traffic: Rect;
  servicesLane: Rect;
  services: ServiceBox[];
  nodes: NodeBox[];
  ticker: Rect | null;
  /** Where the legend button sits (an HTML control over the SVG). */
  legend: Rect;
  pods: Record<string, PodPos>;
  wires: {
    kubectl: string;
    bus: { etcd: string; controllers: string; scheduler: string; queue: string };
    selectors: Wire[];
    registryBeams: { node: string; d: string; failed: boolean }[];
  };
}

export interface LayoutOptions {
  /** Container width in CSS px. */
  width: number;
  /** Space the HUD occupies at the top of the scene, in CSS px. */
  topInset: number;
  /** Container height. When the diagram is shorter, the spare room goes into
   *  the wire gaps around the Services lane instead of an empty band below. */
  height?: number;
}

/** Most extra room the two wire gaps may absorb. */
const MAX_STRETCH = { lane: 110, nodes: 170 };

export function layoutMode(width: number): LayoutMode {
  return width >= 1000 ? "wide" : width >= 640 ? "medium" : "compact";
}

function panelHeight(rows: number, rowH: number) {
  return PANEL_HEAD + Math.max(1, rows) * rowH + 8;
}

function rowsIn(panel: Rect, keys: string[], rowH: number): RowBox[] {
  return keys.map((key, i) => ({ key, x: panel.x + 8, y: panel.y + PANEL_HEAD + i * rowH, w: panel.w - 16, h: rowH }));
}

/** Never shrink the diagram below this to fit the height; scroll instead. */
export const MIN_FIT = 0.8;

/**
 * How to draw a layout in a scene `height` px tall: shrink it a little to
 * avoid a scrollbar, or, if it would still scroll at MIN_FIT, keep full size
 * (crisp text) and scroll. Only the diagram under the HUD is fitted: the stage
 * moves down by `offset`, what the scale takes off the band above it, so the
 * diagram's top stays under the HUD instead of sliding beneath it.
 */
export function fitStage(layout: BlueprintLayout, height: number): { scale: number; offset: number } {
  const ratio = (height - layout.top) / (layout.height - layout.top);
  const scale = ratio >= 1 || ratio < MIN_FIT ? 1 : ratio;
  return { scale, offset: Math.floor(layout.top * (1 - scale)) };
}

export function layoutBlueprint(m: BlueprintModel, opts: LayoutOptions): BlueprintLayout {
  const natural = buildLayout(m, opts, { lane: 0, nodes: 0 });
  const spare = (opts.height ?? 0) - natural.height;
  if (spare <= 8) return natural;
  return buildLayout(m, opts, {
    lane: Math.round(Math.min(MAX_STRETCH.lane, spare * 0.4)),
    nodes: Math.round(Math.min(MAX_STRETCH.nodes, spare * 0.6)),
  });
}

function buildLayout(m: BlueprintModel, opts: LayoutOptions, stretch: { lane: number; nodes: number }): BlueprintLayout {
  const W = Math.max(320, Math.round(opts.width));
  const mode = layoutMode(W);
  const top = Math.max(PAD, Math.round(opts.topInset) + 10);
  const inner = W - PAD * 2;

  const workloadsH = panelHeight(m.deployments.length, WORKLOAD_ROW);
  const configsH = panelHeight(m.configs.length, CONFIG_ROW);

  let registry: Rect;
  let kubectl: Rect;
  let controlPlane: Rect;
  let workloads: Rect;
  let configs: Rect;
  let queue: Rect;
  let bandBottom: number;

  if (mode === "wide") {
    const side = Math.min(360, Math.max(270, Math.round(W * 0.27)));
    const center = Math.min(520, inner - 2 * (side + GAP));
    const cx = PAD + side + GAP + Math.round((inner - 2 * (side + GAP) - center) / 2);
    registry = { x: PAD, y: top, w: Math.min(side, 230), h: CHIP_H };
    workloads = { x: PAD, y: top + CHIP_H + 12, w: side, h: workloadsH };
    kubectl = { x: W - PAD - side, y: top, w: side, h: KUBECTL_H.wide };
    configs = { x: W - PAD - side, y: top + KUBECTL_H.wide + 12, w: side, h: configsH };
    controlPlane = { x: cx, y: top, w: center, h: CP_H };
    queue = { x: cx + Math.round(center * 0.3), y: top + CP_H + 10, w: center - Math.round(center * 0.3), h: QUEUE_H };
    bandBottom = Math.max(workloads.y + workloads.h, configs.y + configs.h, queue.y + queue.h);
  } else if (mode === "medium") {
    const chipW = Math.min(170, Math.round(inner * 0.2));
    const center = inner - 2 * (chipW + GAP);
    registry = { x: PAD, y: top + 18, w: chipW, h: CHIP_H };
    kubectl = { x: W - PAD - chipW, y: top + 18, w: chipW, h: KUBECTL_H.narrow };
    controlPlane = { x: PAD + chipW + GAP, y: top, w: center, h: CP_H };
    queue = { x: controlPlane.x + Math.round(center * 0.25), y: top + CP_H + 10, w: center - Math.round(center * 0.25), h: QUEUE_H };
    const half = Math.floor((inner - GAP) / 2);
    const rowY = queue.y + queue.h + GAP;
    workloads = { x: PAD, y: rowY, w: half, h: workloadsH };
    configs = { x: W - PAD - half, y: rowY, w: half, h: configsH };
    bandBottom = rowY + Math.max(workloadsH, configsH);
  } else {
    registry = { x: PAD, y: top, w: inner, h: CHIP_H };
    kubectl = { x: PAD, y: top + CHIP_H + 10, w: inner, h: KUBECTL_H.wide };
    controlPlane = { x: PAD, y: kubectl.y + kubectl.h + 12, w: inner, h: CP_H };
    queue = { x: PAD, y: controlPlane.y + CP_H + 10, w: inner, h: QUEUE_H };
    workloads = { x: PAD, y: queue.y + QUEUE_H + GAP, w: inner, h: workloadsH };
    configs = { x: PAD, y: workloads.y + workloadsH + 16, w: inner, h: configsH };
    bandBottom = configs.y + configsH;
  }

  /* ---------------- control-plane organs ---------------- */
  const organY = controlPlane.y + 90;
  const organR = mode === "compact" ? 22 : 26;
  const slot = (i: number) => controlPlane.x + (controlPlane.w * (i + 0.5)) / 4;
  const organs = {
    etcd: { x: slot(0), y: organY },
    apiserver: { x: slot(1), y: organY },
    controllers: { x: slot(2), y: organY },
    scheduler: { x: slot(3), y: organY },
    r: organR,
  };

  /* ---------------- scheduling queue ---------------- */
  const QUEUE_LABEL_W = mode === "compact" ? 92 : 104;
  const queueCapacity = Math.max(1, Math.floor((queue.w - QUEUE_LABEL_W - 44) / 30));
  const queueSlot = (i: number): Pt => ({ x: queue.x + QUEUE_LABEL_W + 14 + i * 30, y: queue.y + queue.h / 2 });
  const overflowAt = queueSlot(queueCapacity);

  /* ---------------- services lane ---------------- */
  const laneY = bandBottom + 34 + stretch.lane;
  const traffic: Rect = { x: PAD, y: laneY + (SERVICE_H - 46) / 2, w: TRAFFIC_W, h: 46 };
  const pillsX = PAD + TRAFFIC_W + GAP;
  const pillsW = W - PAD - pillsX;
  const nServices = Math.max(1, m.services.length);
  const perRow = Math.max(1, Math.min(nServices, Math.floor((pillsW + GAP) / (MIN_PILL_W + GAP))));
  const pillW = Math.min(MAX_PILL_W, Math.floor((pillsW - (perRow - 1) * GAP) / perRow));
  const serviceRows = Math.ceil(nServices / perRow);
  const services: ServiceBox[] = m.services.map((s, i) => {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const inRow = Math.min(perRow, m.services.length - row * perRow);
    const rowW = inRow * pillW + (inRow - 1) * GAP;
    const x = pillsX + Math.round((pillsW - rowW) / 2) + col * (pillW + GAP);
    const y = laneY + row * (SERVICE_H + 14);
    const from = { x: traffic.x + traffic.w, y: traffic.y + traffic.h / 2 };
    const to = { x: x + pillW / 2, y };
    return {
      name: s.name,
      x,
      y,
      w: pillW,
      h: SERVICE_H,
      traffic: cubic(from, { x: from.x + 50, y: from.y - 34 }, { x: to.x, y: to.y - 40 }, to),
    };
  });
  const servicesLane: Rect = { x: PAD, y: laneY, w: inner, h: serviceRows * (SERVICE_H + 14) - 14 };

  /* ---------------- worker nodes ---------------- */
  const nodesY = servicesLane.y + servicesLane.h + 78 + stretch.nodes;
  const nWorkers = Math.max(1, m.workers.length);
  const nodesPerRow = Math.max(1, Math.min(nWorkers, Math.floor((inner + GAP) / (MIN_NODE_W + GAP))));
  const nodeW = Math.min(MAX_NODE_W, Math.floor((inner - (nodesPerRow - 1) * GAP) / nodesPerRow));
  const cols = Math.max(1, Math.floor((nodeW - 24 - HEX_W) / SLOT_DX) + 1);
  const pods: Record<string, PodPos> = {};
  const nodes: NodeBox[] = [];
  let y = nodesY;
  for (let start = 0; start < m.workers.length; start += nodesPerRow) {
    const rowNodes = m.workers.slice(start, start + nodesPerRow);
    const gridRows = Math.max(1, ...rowNodes.map((n) => Math.ceil(n.pods.length / cols)));
    const h = NODE_HEAD + NODE_METERS + 8 + gridRows * SLOT_DY + 6;
    const rowW = rowNodes.length * nodeW + (rowNodes.length - 1) * GAP;
    const x0 = PAD + Math.round((inner - rowW) / 2);
    rowNodes.forEach((n, i) => {
      const x = x0 + i * (nodeW + GAP);
      const topMid = { x: x + nodeW / 2, y };
      const api = organs.apiserver;
      nodes.push({
        name: n.name,
        x,
        y,
        w: nodeW,
        h,
        heartbeat: cubic(topMid, { x: topMid.x, y: topMid.y - 140 }, { x: api.x, y: api.y + 160 }, { x: api.x, y: api.y + organR }),
      });
      const gridW = Math.min(n.pods.length, cols) * SLOT_DX - (SLOT_DX - HEX_W);
      const gx = x + Math.max(12, Math.round((nodeW - Math.max(gridW, 0)) / 2)) + HEX_W / 2;
      n.pods.forEach((p, k) => {
        pods[p.uid] = {
          x: gx + (k % cols) * SLOT_DX,
          y: y + NODE_HEAD + NODE_METERS + 8 + HEX_R + Math.floor(k / cols) * SLOT_DY,
          where: "node",
          hidden: false,
        };
      });
    });
    y += h + GAP;
  }
  const nodesBottom = nodes.length ? y - GAP : nodesY + 120;

  m.pending.forEach((p, i) => {
    const at = i < queueCapacity ? queueSlot(i) : overflowAt;
    pods[p.uid] = { x: at.x, y: at.y, where: "queue", hidden: i >= queueCapacity };
  });

  /* ---------------- ticker ---------------- */
  const ticker: Rect | null =
    mode === "compact" ? null : { x: PAD, y: nodesBottom + 18, w: inner - LEGEND_W.side - 12, h: TICKER_H };
  const legend: Rect = ticker
    ? { x: W - PAD - LEGEND_W.side, y: ticker.y, w: LEGEND_W.side, h: TICKER_H }
    : { x: W - PAD - Math.min(inner, LEGEND_W.compact), y: nodesBottom + 16, w: Math.min(inner, LEGEND_W.compact), h: LEGEND_COMPACT_H };
  const height = Math.ceil(legend.y + legend.h + PAD);

  /* ---------------- wires ---------------- */
  const api = organs.apiserver;
  const kFrom = mode === "wide" ? { x: kubectl.x, y: kubectl.y + kubectl.h / 2 } : { x: kubectl.x + kubectl.w / 2, y: kubectl.y + kubectl.h };
  const kTo = { x: api.x + organR * 0.72, y: api.y - organR * 0.72 };
  const kubectlWire = cubic(kFrom, { x: kFrom.x - 70, y: kFrom.y + (mode === "wide" ? 0 : 40) }, { x: kTo.x + 70, y: kTo.y - 50 }, kTo);

  const bus = {
    etcd: `M${organs.etcd.x + organR},${api.y} L${api.x - organR},${api.y}`,
    controllers: `M${api.x + organR},${api.y} L${organs.controllers.x - organR},${api.y}`,
    scheduler: cubic(
      { x: api.x + organR * 0.5, y: api.y + organR * 0.9 },
      { x: api.x + organR, y: api.y + organR + 26 },
      { x: organs.scheduler.x - organR, y: api.y + organR + 26 },
      { x: organs.scheduler.x - organR * 0.5, y: api.y + organR * 0.9 }
    ),
    queue: sCurve(
      { x: organs.scheduler.x, y: organs.scheduler.y + organR + 30 },
      { x: Math.min(organs.scheduler.x, queue.x + queue.w - 30), y: queue.y },
      0.5
    ),
  };

  const selectors: Wire[] = [];
  m.services.forEach((s, si) => {
    const box = services[si];
    const from = { x: box.x + box.w / 2, y: box.y + box.h };
    const onNodes = s.selected.filter((uid) => pods[uid]?.where === "node");
    if (onNodes.length === 0) {
      if (s.selected.length === 0) {
        selectors.push({
          id: `${s.name}:dead`,
          service: s.name,
          pod: null,
          d: `M${from.x},${from.y} c0,16 18,22 26,12`,
          state: "dead",
          marker: { x: from.x + 34, y: from.y + 10 },
        });
      }
      return;
    }
    for (const uid of onNodes) {
      const p = pods[uid];
      const to = { x: p.x, y: p.y - HEX_R };
      const state: WireState = s.serving.includes(uid) ? "serving" : s.endpoints.includes(uid) ? "port" : "waiting";
      selectors.push({
        id: `${s.name}:${uid}`,
        service: s.name,
        pod: uid,
        d: sCurve(from, to, 0.55),
        state,
        marker: state === "port" ? sCurvePoint(from, to, 0.62, 0.55) : null,
      });
    }
  });

  const regFrom = { x: registry.x + registry.w / 2, y: registry.y + registry.h };
  const registryBeams = nodes
    .filter((n) => m.pullingNodes.includes(n.name) || m.pullFailedNodes.includes(n.name))
    .map((n) => ({
      node: n.name,
      d: cubic(regFrom, { x: regFrom.x, y: regFrom.y + 160 }, { x: n.x + n.w - 30, y: n.y - 160 }, { x: n.x + n.w - 30, y: n.y }),
      failed: m.pullFailedNodes.includes(n.name) && !m.pullingNodes.includes(n.name),
    }));

  return {
    mode,
    width: W,
    height,
    top,
    registry,
    kubectl,
    controlPlane,
    organs,
    queue: { ...queue, capacity: queueCapacity, overflowAt },
    workloads: { ...workloads, rows: rowsIn(workloads, m.deployments.map((d) => d.name), WORKLOAD_ROW) },
    configs: { ...configs, rows: rowsIn(configs, m.configs.map((c) => `${c.kind}/${c.name}`), CONFIG_ROW) },
    traffic,
    servicesLane,
    services,
    nodes,
    ticker,
    legend,
    pods,
    wires: { kubectl: kubectlWire, bus, selectors, registryBeams },
  };
}
