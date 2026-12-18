/**
 * Blueprint activity: turns what just happened (a command typed in the
 * console, events the cluster recorded, a scripted incident) into short-lived
 * visual effects, plus the "command trace" breadcrumb on the kubectl card.
 *
 * Pure and deterministic: the React hook that watches the store lives in
 * src/components/diagram/useBlueprintActivity.ts, the drawing in Effects.tsx.
 *
 * Truthfulness rules (same as the rest of the Blueprint):
 *  - a command animates the route real kubectl takes: everything goes through
 *    the kube-apiserver; reads and writes touch etcd; `logs` is proxied to the
 *    kubelet on the pod's node; a client-side error never leaves kubectl;
 *  - everything that happens AFTER the write (controller-manager creating
 *    pods, the scheduler binding them, kubelets starting or failing them) is
 *    drawn only when the engine's own events say it happened.
 */
import { podForLogs } from "../k8s/engine";
import {
  CM_ALIASES,
  DEPLOY_ALIASES,
  EP_ALIASES,
  kindAndName,
  NODE_ALIASES,
  parseArgs,
  POD_ALIASES,
  SECRET_ALIASES,
  SVC_ALIASES,
} from "../k8s/kubectl";
import type { Cluster, ClusterEvent } from "../k8s/types";

/* ------------------------------------------------------------------ */
/* Shared vocabulary                                                   */
/* ------------------------------------------------------------------ */

export type ObjectKind = "pod" | "node" | "deployment" | "service" | "configmap" | "secret";

export interface ObjectRef {
  kind: ObjectKind;
  name: string;
}

/** Effect colours: each maps to a palette colour in globals.css (`.bp-tone--*`). */
export type Tone = "sky" | "amber" | "teal" | "green" | "red" | "violet" | "orange" | "slate" | "indigo";

/** Read-only questions about the cluster the planner may ask. */
export interface Lookup {
  podNode(pod: string): string | null;
  podOwner(pod: string): string | null;
  /** The pod `kubectl logs deployment/<name>` would pick. */
  firstPodOf(deployment: string): string | null;
  /** Every pod the Deployment owns, terminating ones included. */
  podsOf(deployment: string): string[];
  podsOnNode(node: string): string[];
  notReadyNodes(): string[];
  nodeReady(node: string): boolean;
  /** The image a Deployment ran before its latest rollout (as `rollout history` shows). */
  previousImageOf(deployment: string): string | null;
}

export function clusterLookup(c: Cluster): Lookup {
  const pod = (name: string) => c.pods.find((p) => p.name === name);
  return {
    podNode: (name) => pod(name)?.nodeName ?? null,
    podOwner: (name) => pod(name)?.owner ?? null,
    firstPodOf: (d) => podForLogs(c, d)?.name ?? null,
    podsOf: (d) => c.pods.filter((p) => p.owner === d).map((p) => p.name),
    podsOnNode: (n) => c.pods.filter((p) => p.nodeName === n).map((p) => p.name),
    notReadyNodes: () => c.nodes.filter((n) => n.status === "NotReady").map((n) => n.name),
    nodeReady: (n) => c.nodes.find((x) => x.name === n)?.status === "Ready",
    previousImageOf: (d) => c.deployments.find((x) => x.name === d)?.previousImage ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

/**
 * read      reaches the api-server, which answers (from etcd, or the kubelet for logs)
 * write     reaches the api-server and is persisted to etcd
 * rejected  reaches the api-server, which refuses it (NotFound, no such type…),
 *           or which can't reach the kubelet it proxies to (`logs` on a NotReady node)
 * invalid   kubectl refuses it before sending anything (usage error, unknown verb)
 * local     never involves the cluster (here: `apply -f` opening the review editor;
 *           the write happens when the editor applies)
 */
export type CommandClass = "read" | "write" | "rejected" | "invalid" | "local";

export interface CommandActivity {
  cls: CommandClass;
  verb: string;
  /** The single object the command names, if any. */
  target: ObjectRef | null;
  /** What the kubectl card shows: the command without its `kubectl` prefix. */
  label: string;
  /** Where the api-server goes for the answer. */
  via: "etcd" | "kubelet" | "none";
  /** The node whose kubelet the api-server tried and could not reach, as the
   *  console's error names it (`logs` for a pod on a NotReady node). */
  unreachable?: string;
}

const WRITE_VERBS = ["delete", "scale", "set", "cordon", "uncordon", "drain", "patch"];
const READ_VERBS = ["get", "describe", "logs", "version", "top", "edit"];

function objectKind(kind: string | undefined): ObjectKind | null {
  if (!kind) return null;
  if (POD_ALIASES.includes(kind)) return "pod";
  if (NODE_ALIASES.includes(kind)) return "node";
  if (DEPLOY_ALIASES.includes(kind)) return "deployment";
  if (SVC_ALIASES.includes(kind) || EP_ALIASES.includes(kind)) return "service";
  if (CM_ALIASES.includes(kind)) return "configmap";
  if (SECRET_ALIASES.includes(kind)) return "secret";
  return null;
}

/** Errors the api-server itself returned (as opposed to kubectl's own checks). */
const SERVER_ERROR = /Error from server|the server doesn't have a resource type|unable to find container|no rollout history|no pods found|Metrics API not available/;

/** The api-server proxied the request to a kubelet that never answered: the error names its node. */
const KUBELET_TIMEOUT = /dial tcp (\S+):10250: i\/o timeout/;

function targetOf(verb: string, args: string[]): ObjectRef | null {
  const ref = (kind: string | undefined, name: string | undefined): ObjectRef | null => {
    const k = objectKind(kind);
    return k && name ? { kind: k, name } : null;
  };
  switch (verb) {
    case "get":
    case "describe":
    case "edit":
    case "delete":
    case "scale":
    case "patch": {
      const { kind, name } = kindAndName(args.slice(1));
      return ref(kind, name);
    }
    case "set":
    case "rollout": {
      const { kind, name } = kindAndName(args.slice(2));
      return ref(kind, name);
    }
    case "logs": {
      const name = args[1];
      if (!name) return null;
      if (name.includes("/")) {
        const [k, n] = name.split("/");
        return ref(k, n);
      }
      return { kind: "pod", name };
    }
    case "cordon":
    case "uncordon":
    case "drain":
      return args[1] ? { kind: "node", name: args[1] } : null;
    default:
      return null;
  }
}

/**
 * Classify a console command the way the request would really travel.
 * `output` (what the console printed) tells a server-side refusal from a
 * client-side one; without it a failed command counts as server-side.
 */
export function classifyCommand(raw: string, ok: boolean, output?: string): CommandActivity {
  const tokens = raw.trim().split(/\s+/);
  const isKubectl = tokens[0] === "kubectl" || tokens[0] === "k";
  const label = isKubectl ? tokens.slice(1).join(" ") : tokens.join(" ");
  if (!isKubectl) return { cls: "invalid", verb: tokens[0] ?? "", target: null, label, via: "none" };

  const { args } = parseArgs(tokens.slice(1));
  const verb = args[0] ?? "";
  const sub = verb === "rollout" ? args[1] ?? "" : "";
  const target = targetOf(verb, args);
  const via: CommandActivity["via"] = verb === "logs" ? "kubelet" : verb === "version" ? "none" : "etcd";
  const verbLabel = sub ? `${verb} ${sub}` : verb;

  if (!ok) {
    const unreachable = verb === "logs" ? output?.match(KUBELET_TIMEOUT)?.[1] : undefined;
    if (unreachable) return { cls: "rejected", verb: verbLabel, target, label, via, unreachable };
    const serverSide = verb === "top" || (output === undefined ? READ_VERBS.includes(verb) || WRITE_VERBS.includes(verb) || verb === "rollout" || verb === "apply" : SERVER_ERROR.test(output));
    return { cls: serverSide ? "rejected" : "invalid", verb: verbLabel, target, label, via };
  }
  if (verb === "apply") return { cls: "local", verb: verbLabel, target, label, via: "none" };
  if (verb === "rollout") {
    const write = sub === "undo" || sub === "restart";
    return { cls: write ? "write" : "read", verb: verbLabel, target, label, via: "etcd" };
  }
  if (WRITE_VERBS.includes(verb)) return { cls: "write", verb: verbLabel, target, label, via };
  return { cls: "read", verb: verbLabel, target, label, via };
}

/* ------------------------------------------------------------------ */
/* Cluster events                                                      */
/* ------------------------------------------------------------------ */

export type EventKind =
  | "pod-created"
  | "scheduled"
  | "failed-scheduling"
  | "pull-failed"
  | "config-failed"
  | "backoff"
  | "probe-failed"
  | "probe-passed"
  | "stopping"
  | "evicted"
  | "rollout"
  | "scaled"
  | "applied"
  | "node-down"
  | "node-up"
  | "cordoned"
  | "uncordoned"
  | "drained"
  | "selector-changed"
  | "other";

export interface EventActivity {
  kind: EventKind;
  object: ObjectRef | null;
  warning: boolean;
  /** created pod name · node it was scheduled onto · image rolled out ·
   *  "created"/"configured" · new selector app. */
  detail: string | null;
  /** Replicas scaled to, pods drained. */
  count: number | null;
}

const EVENT_RULES: { re: RegExp; kind: EventKind; detail?: boolean; count?: boolean }[] = [
  { re: /^Created pod (\S+)/, kind: "pod-created", detail: true },
  { re: /^Scheduled onto (\S+)/, kind: "scheduled", detail: true },
  { re: /^FailedScheduling/, kind: "failed-scheduling" },
  { re: /^Failed to pull image/, kind: "pull-failed" },
  { re: /^Failed: Error:/, kind: "config-failed" },
  { re: /^BackOff/, kind: "backoff" },
  { re: /^Readiness probe failed/, kind: "probe-failed" },
  { re: /^Readiness probe passed/, kind: "probe-passed" },
  { re: /^Stopping container/, kind: "stopping" },
  { re: /^TaintManagerEviction/, kind: "evicted" },
  { re: /^Rolling out image (\S+)/, kind: "rollout", detail: true },
  { re: /^Scaled to (\d+)/, kind: "scaled", count: true },
  { re: /^(Created|Configured) via apply/, kind: "applied", detail: true },
  { re: /^NodeNotReady/, kind: "node-down" },
  { re: /^NodeReady/, kind: "node-up" },
  { re: /^Node marked unschedulable/, kind: "cordoned" },
  { re: /^Node marked schedulable/, kind: "uncordoned" },
  { re: /^Drained: evicted (\d+)/, kind: "drained", count: true },
  { re: /^Selector changed to app=(\S+)/, kind: "selector-changed", detail: true },
];

function parseObject(object: string): ObjectRef | null {
  const [kind, name] = object.split("/");
  const k = (["pod", "node", "deployment", "service", "configmap", "secret"] as const).find((x) => x === kind);
  return k && name ? { kind: k, name } : null;
}

/** Map one engine event to what it means visually. Unknown messages become
 *  "other" (a soft highlight on the object), never an error. */
export function classifyEvent(ev: ClusterEvent): EventActivity {
  const object = parseObject(ev.object);
  const warning = ev.type === "Warning";
  for (const rule of EVENT_RULES) {
    const m = ev.message.match(rule.re);
    if (!m) continue;
    const value = m[1] ?? null;
    return {
      kind: rule.kind,
      object,
      warning,
      detail: rule.detail ? (rule.kind === "applied" ? (value ?? "").toLowerCase() : value) : null,
      count: rule.count && value !== null ? Number(value) : null,
    };
  }
  return { kind: "other", object, warning, detail: null, count: null };
}

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */

export type Organ = "etcd" | "apiserver" | "controllers" | "scheduler" | "kubectl" | "registry" | "queue";

/** A wire a packet can ride. Paths run kubectl→api, etcd→api, node→api;
 *  `reverse` travels them the other way. */
export type PathRef = { kind: "kubectl" } | { kind: "etcd" } | { kind: "heartbeat"; node: string };

export interface Leg {
  path: PathRef;
  reverse: boolean;
  tone: Tone;
}

interface Timing {
  /** ms after the batch arrives. */
  delay: number;
  /** ms the effect lives (from its own start). */
  life: number;
}

export type EffectSpec = Timing &
  (
    | { type: "packet"; legs: Leg[] }
    | { type: "organ"; organ: Organ; tone: Tone; mark: string | null }
    | { type: "focus"; target: ObjectRef; tone: Tone; mark: string | null }
    /** The scheduler binding pods to a node: drawn via the api-server, never straight to the node. */
    | { type: "beam"; node: string; tone: Tone; mark: string | null }
    | { type: "wave"; pods: string[]; tone: Tone }
    | { type: "draw"; target: ObjectRef; tone: Tone; mark: string }
    | { type: "rewire"; service: string }
    | { type: "tag"; deployment: string; from: string; to: string }
    | { type: "incident"; title: string; target: ObjectRef | null }
  );

/** One leg of a packet's journey, in ms. */
export const LEG_MS = 420;
/** When a write lands in etcd: the cluster's reaction is drawn after it. */
export const WRITE_LANDS_MS = LEG_MS * 2 + 80;
/** A scheduler beam: scheduler → api-server, api-server → the node's kubelet, then its "×N" chip. */
export const BEAM_MS = LEG_MS * 2 + 1300;
/** Pod-level pings per batch; the rest are summarised by waves and organs. */
const MAX_POD_PINGS = 8;

const K_IN: Leg = { path: { kind: "kubectl" }, reverse: false, tone: "sky" };
const K_OUT: Leg = { path: { kind: "kubectl" }, reverse: true, tone: "sky" };

function commandEffects(cmd: CommandActivity, lookup: Lookup, apiAt: number): EffectSpec[] {
  const legLife = (n: number) => n * LEG_MS + 120;
  switch (cmd.cls) {
    case "local":
      return [];
    case "invalid":
      return [{ type: "organ", organ: "kubectl", tone: "red", mark: "✗", delay: 0, life: 1200 }];
    case "rejected":
      if (cmd.unreachable) {
        // The api-server accepted it and went to the node's kubelet, which never answered.
        const node = cmd.unreachable;
        return [
          {
            type: "packet",
            legs: [K_IN, { path: { kind: "heartbeat", node }, reverse: true, tone: "sky" }, { path: { kind: "heartbeat", node }, reverse: false, tone: "red" }, { ...K_OUT, tone: "red" }],
            delay: 0,
            life: legLife(4),
          },
          { type: "organ", organ: "apiserver", tone: "sky", mark: null, delay: apiAt, life: 900 },
          { type: "focus", target: { kind: "node", name: node }, tone: "red", mark: "✗ unreachable", delay: apiAt + LEG_MS, life: 1500 },
        ];
      }
      return [
        { type: "packet", legs: [K_IN, { ...K_OUT, tone: "red" }], delay: 0, life: legLife(2) },
        { type: "organ", organ: "apiserver", tone: "red", mark: "✗", delay: apiAt, life: 1100 },
      ];
    case "write":
      return [
        {
          type: "packet",
          legs: [K_IN, { path: { kind: "etcd" }, reverse: true, tone: "amber" }, { path: { kind: "etcd" }, reverse: false, tone: "amber" }, K_OUT],
          delay: 0,
          life: legLife(4),
        },
        { type: "organ", organ: "apiserver", tone: "sky", mark: null, delay: apiAt, life: 900 },
        { type: "organ", organ: "etcd", tone: "amber", mark: "✎", delay: apiAt + LEG_MS, life: 1100 },
      ];
    case "read": {
      const effects: EffectSpec[] = [];
      let middle: Leg[] = [];
      let lookAt = apiAt;
      if (cmd.via === "etcd") {
        middle = [
          { path: { kind: "etcd" }, reverse: true, tone: "sky" },
          { path: { kind: "etcd" }, reverse: false, tone: "sky" },
        ];
        effects.push({ type: "organ", organ: "etcd", tone: "sky", mark: null, delay: apiAt + LEG_MS, life: 900 });
        lookAt = apiAt + LEG_MS;
      } else if (cmd.via === "kubelet") {
        const pod = cmd.target?.kind === "deployment" ? lookup.firstPodOf(cmd.target.name) : cmd.target?.name ?? null;
        const node = pod ? lookup.podNode(pod) : null;
        if (node) {
          middle = [
            { path: { kind: "heartbeat", node }, reverse: true, tone: "sky" },
            { path: { kind: "heartbeat", node }, reverse: false, tone: "sky" },
          ];
          lookAt = apiAt + LEG_MS;
        }
        if (pod) effects.push({ type: "focus", target: { kind: "pod", name: pod }, tone: "sky", mark: "📜", delay: lookAt, life: 1300 });
      }
      const legs = [K_IN, ...middle, K_OUT];
      effects.unshift(
        { type: "packet", legs, delay: 0, life: legLife(legs.length) },
        { type: "organ", organ: "apiserver", tone: "sky", mark: null, delay: apiAt, life: 900 }
      );
      if (cmd.target && cmd.via !== "kubelet") {
        effects.push({ type: "focus", target: cmd.target, tone: "sky", mark: "🔍", delay: lookAt, life: 1300 });
      }
      return effects;
    }
  }
}

const APPLY_PACKET: EffectSpec[] = [
  {
    type: "packet",
    legs: [K_IN, { path: { kind: "etcd" }, reverse: true, tone: "amber" }, { path: { kind: "etcd" }, reverse: false, tone: "amber" }, K_OUT],
    delay: 0,
    life: 4 * LEG_MS + 120,
  },
  { type: "organ", organ: "apiserver", tone: "sky", mark: null, delay: LEG_MS, life: 900 },
  { type: "organ", organ: "etcd", tone: "amber", mark: "✎", delay: LEG_MS * 2, life: 1100 },
];

const POD_PING: Partial<Record<EventKind, { tone: Tone; mark: string | null; rank: number }>> = {
  "pull-failed": { tone: "violet", mark: "✗", rank: 0 },
  "config-failed": { tone: "orange", mark: "!", rank: 0 },
  backoff: { tone: "red", mark: "↻", rank: 1 },
  "probe-failed": { tone: "amber", mark: "✗", rank: 2 },
  "probe-passed": { tone: "green", mark: "✓", rank: 3 },
  stopping: { tone: "slate", mark: null, rank: 4 },
  other: { tone: "slate", mark: null, rank: 5 },
};

export interface ActivityBatch {
  commands: CommandActivity[];
  events: EventActivity[];
  /** Titles of scripted incidents that changed the cluster in this batch. */
  incidents: string[];
  /** The YAML editor applied in this batch (its write is drawn like a command). */
  applied: boolean;
  /**
   * ms before the cluster's reaction may be drawn: an earlier write may still
   * be on its way to etcd (the engine ticks every second, a write takes
   * WRITE_LANDS_MS to land), and nothing reacts to a write before it lands.
   */
  reactAfter?: number;
}

/** When this batch's reaction may start: after its own write, or an earlier one still in flight. */
export function reactionDelay(batch: Pick<ActivityBatch, "commands" | "applied" | "reactAfter">): number {
  const writes = batch.applied || batch.commands.some((c) => c.cls === "write");
  return Math.max(writes ? WRITE_LANDS_MS : 0, Math.round(batch.reactAfter ?? 0));
}

/**
 * Plan the effects for one batch of activity (one store update: usually one
 * tick, or one command). Bursts are coalesced: N pods created is one
 * controller pulse with "+N", N pods scheduled is one beam per node, a
 * rollout or drain is one wave, and pod-level pings are capped.
 */
export function planEffects(batch: ActivityBatch, lookup: Lookup): EffectSpec[] {
  const out: EffectSpec[] = [];
  for (const cmd of batch.commands) out.push(...commandEffects(cmd, lookup, LEG_MS));
  if (batch.applied) out.push(...APPLY_PACKET);
  // The cluster reacts once the write (this batch's, or an earlier one still
  // in flight) has landed in etcd.
  const at = reactionDelay(batch);
  const evs = batch.events;
  const of = (kind: EventKind) => evs.filter((e) => e.kind === kind);
  const named = (e: EventActivity) => e.object?.name ?? "";

  // controller-manager: pods created ("+N", also on the queue) and pods it
  // removes ("−N"): a scale-down, or a rollout stopping the old pods. A pod
  // deleted by kubectl or a drain is stopped by its kubelet, not a controller.
  const created = of("pod-created");
  const rolledOut = new Set(of("rollout").map(named));
  const tickOnly = batch.commands.length === 0 && batch.incidents.length === 0 && !batch.applied;
  const removed = of("stopping").filter((e) => {
    const owner = lookup.podOwner(named(e));
    return !!owner && (rolledOut.has(owner) || tickOnly);
  });
  if (created.length > 0 || removed.length > 0) {
    const mark = [created.length > 0 ? `+${created.length}` : "", removed.length > 0 ? `−${removed.length}` : ""].filter(Boolean).join(" ");
    out.push({ type: "organ", organ: "controllers", tone: created.length > 0 ? "teal" : "amber", mark, delay: at, life: 1300 });
  }
  if (created.length > 0) out.push({ type: "organ", organ: "queue", tone: "teal", mark: `+${created.length}`, delay: at + 150, life: 1300 });

  // scheduler: it binds pods THROUGH the api-server (a Binding), and each
  // kubelet learns of its new pods by watching the api-server. One beam per
  // node, "×N" when it bound several pods there.
  const scheduled = of("scheduled");
  if (scheduled.length > 0) {
    out.push({ type: "organ", organ: "scheduler", tone: "indigo", mark: null, delay: at, life: 900 });
    const perNode = new Map<string, number>();
    for (const e of scheduled) if (e.detail) perNode.set(e.detail, (perNode.get(e.detail) ?? 0) + 1);
    for (const [node, n] of perNode) out.push({ type: "beam", node, tone: "indigo", mark: n > 1 ? `×${n}` : null, delay: at + 120, life: BEAM_MS });
  }
  if (of("failed-scheduling").length > 0) {
    out.push({ type: "organ", organ: "scheduler", tone: "red", mark: "✗", delay: at, life: 1300 });
    out.push({ type: "organ", organ: "queue", tone: "red", mark: "no fit", delay: at + 150, life: 1500 });
  }
  if (of("pull-failed").length > 0) out.push({ type: "organ", organ: "registry", tone: "violet", mark: "✗", delay: at, life: 1300 });

  // Waves: a rollout sweeps its Deployment's pods; a drain sweeps the node's.
  const waved = new Set<string>();
  for (const e of of("rollout")) {
    const d = named(e);
    const pods = lookup.podsOf(d);
    pods.forEach((p) => waved.add(p));
    out.push({ type: "wave", pods, tone: "amber", delay: at, life: 900 + pods.length * 90 });
  }
  for (const e of of("drained")) {
    const node = named(e);
    const pods = lookup.podsOnNode(node);
    pods.forEach((p) => waved.add(p));
    out.push({ type: "focus", target: { kind: "node", name: node }, tone: "amber", mark: `drain ×${e.count ?? pods.length}`, delay: at, life: 1600 });
    out.push({ type: "wave", pods, tone: "amber", delay: at + 100, life: 1000 + pods.length * 90 });
  }

  // Object-level reactions.
  for (const e of evs) {
    const name = named(e);
    switch (e.kind) {
      case "scaled":
        out.push({ type: "focus", target: { kind: "deployment", name }, tone: "teal", mark: `×${e.count ?? "?"}`, delay: at, life: 1400 });
        break;
      case "applied":
        if (e.object) out.push({ type: "draw", target: e.object, tone: e.detail === "created" ? "sky" : "amber", mark: e.detail === "created" ? "+ created" : "✎ configured", delay: at, life: 1700 });
        break;
      case "node-down":
        out.push({ type: "focus", target: { kind: "node", name }, tone: "red", mark: "NotReady", delay: at, life: 1800 });
        break;
      case "node-up":
        out.push({ type: "focus", target: { kind: "node", name }, tone: "green", mark: "Ready", delay: at, life: 1600 });
        break;
      case "cordoned":
        if (!evs.some((x) => x.kind === "drained" && named(x) === name)) {
          out.push({ type: "focus", target: { kind: "node", name }, tone: "amber", mark: "🚧 cordoned", delay: at, life: 1500 });
        }
        break;
      case "uncordoned":
        out.push({ type: "focus", target: { kind: "node", name }, tone: "green", mark: "uncordoned", delay: at, life: 1500 });
        break;
      case "selector-changed":
        out.push({ type: "focus", target: { kind: "service", name }, tone: "teal", mark: `app=${e.detail ?? "?"}`, delay: at, life: 1500 });
        out.push({ type: "rewire", service: name, delay: at + 200, life: 1400 });
        break;
      case "config-failed":
        if (e.object) {
          const owner = lookup.podOwner(name);
          if (owner) out.push({ type: "focus", target: { kind: "deployment", name: owner }, tone: "orange", mark: null, delay: at, life: 1300 });
        }
        break;
      case "other":
        if (e.object && e.object.kind !== "pod") out.push({ type: "focus", target: e.object, tone: "slate", mark: null, delay: at, life: 1200 });
        break;
    }
  }

  // Rollouts: the Workload row's image tag flips (old tag struck through).
  // `rollout restart` keeps the image, so there is nothing to flip.
  for (const e of of("rollout")) {
    const d = named(e);
    const restart = batch.commands.some((c) => c.verb === "rollout restart" && c.target?.name === d);
    const from = restart ? null : lookup.previousImageOf(d);
    if (e.detail) out.push({ type: "tag", deployment: d, from: from && from !== e.detail ? from : e.detail, to: e.detail, delay: at, life: 1900 });
  }

  // Evictions: the node lifecycle controller (part of controller-manager).
  const evicted = of("evicted");
  if (evicted.length > 0) {
    out.push({ type: "organ", organ: "controllers", tone: "red", mark: `evict ×${evicted.length}`, delay: at, life: 1500 });
    for (const node of lookup.notReadyNodes()) out.push({ type: "focus", target: { kind: "node", name: node }, tone: "red", mark: "evicting", delay: at, life: 1500 });
  }

  // Pod pings: the kubelet reporting back. Worst news first, capped.
  const pings = evs
    .filter((e) => e.object?.kind === "pod" && POD_PING[e.kind] && !waved.has(named(e)))
    .sort((a, b) => POD_PING[a.kind]!.rank - POD_PING[b.kind]!.rank);
  const seen = new Set<string>();
  for (const e of pings) {
    const name = named(e);
    if (seen.has(name) || seen.size >= MAX_POD_PINGS) continue;
    seen.add(name);
    const ping = POD_PING[e.kind]!;
    out.push({ type: "focus", target: { kind: "pod", name }, tone: ping.tone, mark: ping.mark, delay: at, life: 1200 });
  }

  // Scripted incidents: a ⚡ chip on what they hit.
  if (batch.incidents.length > 0) {
    const hit =
      evs.find((e) => e.object?.kind === "node")?.object ??
      evs.find((e) => e.object?.kind === "deployment")?.object ??
      evs.find((e) => e.object && e.object.kind !== "pod")?.object ??
      null;
    batch.incidents.forEach((title, i) => out.push({ type: "incident", title, target: i === 0 ? hit : null, delay: i * 400, life: 3800 }));
  }
  return out;
}

const PRIORITY: Record<EffectSpec["type"], number> = {
  incident: 0,
  packet: 1,
  organ: 2,
  draw: 2,
  rewire: 2,
  tag: 2,
  beam: 3,
  wave: 3,
  focus: 4,
};

/**
 * Keep the screen calm: at most `cap` effects alive at once. In-flight effects
 * are never cut short; new ones are admitted by priority (incidents and
 * command packets always get through).
 */
export function admitEffects<T extends EffectSpec>(alive: number, specs: T[], cap = 24): T[] {
  const room = Math.max(0, cap - alive);
  const ranked = specs.map((s, i) => ({ s, i })).sort((a, b) => PRIORITY[a.s.type] - PRIORITY[b.s.type] || a.i - b.i);
  const must = ranked.filter((r) => PRIORITY[r.s.type] <= 1).length;
  return ranked
    .slice(0, Math.max(room, must))
    .sort((a, b) => a.i - b.i)
    .map((r) => r.s);
}

/* ------------------------------------------------------------------ */
/* Command trace                                                       */
/* ------------------------------------------------------------------ */

export interface TraceHop {
  key: string;
  label: string;
  tone: Tone;
  /** ms after the hop was added before it lights (matches the packet). */
  delay: number;
}

/**
 * Hops appear in the order the cluster proves them, which is causal order:
 *
 *   scale up       api-server › etcd ✎ › controller-mgr › scheduler › kubelet starting/✓
 *   scale down     api-server › etcd ✎ › controller-mgr › kubelet stopping
 *   set image,     api-server › etcd ✎ › controller-mgr › kubelet stopping › scheduler › kubelet ✓
 *   rollout          (Recreate: the controller stops the old pods, then creates the new ones)
 *   delete pod,    api-server › etcd ✎ › kubelet stopping › controller-mgr › scheduler › kubelet ✓
 *   drain            (kubectl asks the api-server; the kubelet stops the pod; its controller replaces it)
 *
 * Stopping and starting are separate hops, so the kubelet that starts the new
 * pods is never shown before the controller that created them.
 */
export interface Trace {
  seq: number;
  label: string;
  cls: CommandClass;
  hops: TraceHop[];
  /**
   * Objects whose later events belong to this command. `created`: the pods
   * its controllers created; only THEIR scheduling and kubelet news counts
   * (not what older pods of the same Deployment happen to be doing).
   */
  follow: { deployments: string[]; pods: string[]; nodes: string[]; created: string[] };
  /** Pods are removed by a controller (scale, set image, rollout, apply), not by kubectl directly (delete, drain). */
  byController: boolean;
  /** The kubelets starting the created pods, and how that went. */
  kubelet: { nodes: string[]; verdict: "" | "ok" | "bad"; reason: string };
  /** The kubelets stopping pods. */
  stopping: { nodes: string[] };
}

const SEVERITY = { "": 0, ok: 1, bad: 2 } as const;

const where = (nodes: string[]) => (nodes.length > 0 ? `@${nodes[0]}${nodes.length > 1 ? ` +${nodes.length - 1}` : ""}` : "");

function kubeletHop(t: Trace["kubelet"], delay: number): TraceHop {
  const verdict = t.verdict === "ok" ? " ✓" : t.verdict === "bad" ? ` ✗ ${t.reason}` : " starting";
  return { key: "kubelet", label: `kubelet${where(t.nodes)}${verdict}`, tone: t.verdict === "bad" ? "red" : t.verdict === "ok" ? "green" : "sky", delay };
}

function stopHop(t: Trace["stopping"], delay: number): TraceHop {
  return { key: "stop", label: `kubelet${where(t.nodes)} stopping`, tone: "slate", delay };
}

const CTRL_HOP = (delay: number): TraceHop => ({ key: "ctrl", label: "controller-mgr", tone: "teal", delay });

const emptyTrace = (seq: number, label: string, cls: CommandClass): Trace => ({
  seq,
  label,
  cls,
  hops: [],
  follow: { deployments: [], pods: [], nodes: [], created: [] },
  byController: false,
  kubelet: { nodes: [], verdict: "", reason: "" },
  stopping: { nodes: [] },
});

/** Start the breadcrumb for a console command. */
export function startTrace(seq: number, cmd: CommandActivity, lookup: Lookup): Trace {
  const api = (tone: Tone = "sky"): TraceHop => ({ key: "api", label: tone === "red" ? "api-server ✗" : "api-server", tone, delay: LEG_MS });
  const base = emptyTrace(seq, cmd.label, cmd.cls);
  switch (cmd.cls) {
    case "invalid":
      return { ...base, hops: [{ key: "kubectl", label: "✗ never sent: kubectl refused it", tone: "red", delay: 0 }] };
    case "local":
      return { ...base, hops: [{ key: "local", label: "opened for review", tone: "slate", delay: 0 }] };
    case "rejected":
      if (cmd.unreachable) {
        return { ...base, hops: [api(), { key: "kubelet", label: `kubelet@${cmd.unreachable} ✗ unreachable`, tone: "red", delay: LEG_MS * 2 }] };
      }
      return { ...base, hops: [api("red")] };
    case "read": {
      if (cmd.via === "none") return { ...base, hops: [api()] };
      if (cmd.via === "kubelet") {
        const pod = cmd.target?.kind === "deployment" ? lookup.firstPodOf(cmd.target.name) : cmd.target?.name ?? null;
        const node = pod ? lookup.podNode(pod) : null;
        return { ...base, hops: [api(), { key: "kubelet", label: node ? `kubelet@${node}` : "kubelet", tone: "sky", delay: LEG_MS * 2 }] };
      }
      return { ...base, hops: [api(), { key: "etcd", label: "etcd", tone: "sky", delay: LEG_MS * 2 }] };
    }
    case "write": {
      const follow: Trace["follow"] = { deployments: [], pods: [], nodes: [], created: [] };
      const t = cmd.target;
      if (t?.kind === "deployment") follow.deployments.push(t.name);
      if (t?.kind === "pod") {
        follow.pods.push(t.name);
        const owner = lookup.podOwner(t.name);
        if (owner) follow.deployments.push(owner);
      }
      if (t?.kind === "node" && cmd.verb === "drain") {
        follow.nodes.push(t.name);
        for (const p of lookup.podsOnNode(t.name)) {
          follow.pods.push(p);
          const owner = lookup.podOwner(p);
          if (owner && !follow.deployments.includes(owner)) follow.deployments.push(owner);
        }
      }
      // scale / set image / rollout change the Deployment: its controllers do the rest.
      const byController = t?.kind === "deployment";
      return { ...base, follow, byController, hops: [api(), { key: "etcd", label: "etcd ✎", tone: "amber", delay: LEG_MS * 2 }] };
    }
  }
}

/** Start the breadcrumb for a YAML editor apply (e.g. "apply -f web.yaml"). */
export function startApplyTrace(seq: number, label: string, events: EventActivity[]): Trace {
  const deployments = events.filter((e) => e.kind === "applied" && e.object?.kind === "deployment").map((e) => e.object!.name);
  return {
    ...emptyTrace(seq, label, "write"),
    hops: [
      { key: "api", label: "api-server", tone: "sky", delay: LEG_MS },
      { key: "etcd", label: "etcd ✎", tone: "amber", delay: LEG_MS * 2 },
    ],
    follow: { deployments, pods: [], nodes: [], created: [] },
    // An applied Deployment is rolled out by its controller.
    byController: true,
  };
}

/** What a kubelet reports about a pod it is starting. */
const KUBELET_NEWS: Partial<Record<EventKind, { verdict: "ok" | "bad"; reason: string }>> = {
  "probe-passed": { verdict: "ok", reason: "" },
  "probe-failed": { verdict: "bad", reason: "probe" },
  backoff: { verdict: "bad", reason: "crash" },
  "pull-failed": { verdict: "bad", reason: "pull" },
  "config-failed": { verdict: "bad", reason: "config" },
};

/**
 * Light the hops that this batch of events proves happened because of the
 * traced command: controller-manager removed or created its pods, kubelets
 * stopped the old ones, the scheduler bound the new ones and kubelets started
 * (or failed) them. `delay` holds this batch's hops until the write has
 * landed in etcd. Returns the same object when nothing changed.
 */
export function advanceTrace(trace: Trace, events: EventActivity[], lookup: Lookup, delay = 0): Trace {
  if (trace.cls !== "write") return trace;
  const follow = {
    deployments: [...trace.follow.deployments],
    pods: [...trace.follow.pods],
    nodes: [...trace.follow.nodes],
    created: [...trace.follow.created],
  };
  /** A pod this command stops: one it named, one on a drained node, or (via its controller) one of its Deployment's. */
  const affected = (pod: string) => {
    if (follow.pods.includes(pod)) return true;
    const node = lookup.podNode(pod);
    if (node && follow.nodes.includes(node)) return true;
    const owner = lookup.podOwner(pod);
    return trace.byController && !!owner && follow.deployments.includes(owner);
  };
  const hops = [...trace.hops];
  const kubelet = { ...trace.kubelet, nodes: [...trace.kubelet.nodes] };
  const stopping = { nodes: [...trace.stopping.nodes] };
  let changed = false;
  const ensure = (hop: TraceHop) => {
    const i = hops.findIndex((h) => h.key === hop.key);
    if (i < 0) hops.push(hop);
    else if (hops[i].label !== hop.label || hops[i].tone !== hop.tone) hops[i] = { ...hop, delay: hops[i].delay };
    else return;
    changed = true;
  };
  for (const e of events) {
    const name = e.object?.name ?? "";
    if (e.kind === "pod-created" && e.object?.kind === "deployment" && follow.deployments.includes(name)) {
      if (e.detail && !follow.created.includes(e.detail)) follow.created.push(e.detail);
      ensure(CTRL_HOP(delay));
      continue;
    }
    if (e.object?.kind !== "pod") continue;

    if (e.kind === "stopping") {
      if (!affected(name)) continue;
      // scale down / rollout: the controller decides which pods go.
      if (trace.byController) ensure(CTRL_HOP(delay));
      const node = lookup.podNode(name);
      // An unscheduled pod has no kubelet to stop it; a NotReady node's
      // kubelet isn't talking, so it didn't do this.
      if (!node || !lookup.nodeReady(node)) continue;
      if (!stopping.nodes.includes(node)) stopping.nodes.push(node);
      ensure(stopHop(stopping, delay));
      continue;
    }

    // Scheduling and kubelet news count only for the pods this command led to.
    if (!follow.created.includes(name)) continue;
    if (e.kind === "scheduled") {
      ensure({ key: "sched", label: "scheduler", tone: "indigo", delay });
      if (e.detail && !kubelet.nodes.includes(e.detail)) kubelet.nodes.push(e.detail);
      ensure(kubeletHop(kubelet, delay));
    } else if (e.kind === "failed-scheduling") {
      ensure({ key: "sched", label: "scheduler ✗ no fit", tone: "red", delay });
    } else if (KUBELET_NEWS[e.kind]) {
      const news = KUBELET_NEWS[e.kind]!;
      const node = lookup.podNode(name);
      if (node && !lookup.nodeReady(node)) continue;
      if (node && !kubelet.nodes.includes(node)) kubelet.nodes.push(node);
      if (SEVERITY[news.verdict] >= SEVERITY[kubelet.verdict]) {
        kubelet.verdict = news.verdict;
        if (news.verdict === "bad") kubelet.reason = news.reason;
      }
      ensure(kubeletHop(kubelet, delay));
    }
  }
  if (!changed && follow.created.length === trace.follow.created.length) return trace;
  return { ...trace, hops, follow, kubelet, stopping };
}
