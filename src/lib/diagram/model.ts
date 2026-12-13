/**
 * The Blueprint's view model: a plain, primitives-only snapshot of the
 * cluster, rebuilt every render.
 *
 * Why a snapshot? The engine mutates pods and nodes IN PLACE (the store only
 * shallow-copies the cluster each tick), so React can't see a change by
 * comparing object identity. Copying the fields we draw into fresh objects
 * lets components memoise on values.
 *
 * Truthfulness rule: everything here is something `kubectl` would show the
 * player (get / describe / events). Hidden simulator facts — "this image
 * crashes", the port an app really listens on before a Service reveals it —
 * never leak into the diagram, so it can't give a mission's puzzle away.
 */
import {
  configErrorMessage,
  EVICT_AFTER,
  FAILED_SCHEDULING_AFTER,
  listenPortOf,
  nodeUsage,
  podStartupIssue,
  schedulingFailureCounts,
  schedulingFailureMessage,
  serviceHealth,
  type SchedulingFailureCounts,
} from "../k8s/engine";
import type { Cluster, ClusterEvent, K8sDeployment, K8sPod, KeyRef, PodPhase } from "../k8s/types";
import { DEPLOYMENT_HUES, podVisual } from "./palette";

export type Severity = "error" | "warn";

export interface PodView {
  uid: string;
  name: string;
  owner: string | null;
  monogram: string;
  hue: string;
  nodeName: string | null;
  phase: PodPhase;
  ready: boolean;
  restarts: number;
  color: string;
  label: string;
  pulse: boolean;
  image: string;
  createdAtTick: number;
  /** What kubectl would say is wrong (or in progress), if anything. */
  reason: string | null;
}

export interface NodeView {
  name: string;
  role: "control-plane" | "worker";
  ready: boolean;
  cordoned: boolean;
  /** Sum of its pods' resource REQUESTS, as `kubectl get nodes` and the
   *  scheduler count them. Kubetopia has no live usage (`kubectl top`). */
  cpuRequested: number;
  /** Allocatable. */
  cpuCap: number;
  memRequested: number;
  memCap: number;
  /** Ticks since the kubelet stopped posting status (NotReady only). */
  silentFor: number | null;
  /** Ticks until pods on this NotReady node are evicted (0 = evicting). */
  evictIn: number | null;
  /** Set when a Pending pod is blocked on this node's capacity. */
  pressure: "cpu" | "memory" | null;
  pods: PodView[];
}

export interface Issue {
  severity: Severity;
  text: string;
}

export interface EnvRefView {
  kind: "configmap" | "secret";
  name: string;
  key: string;
  optional: boolean;
  /** True only when the kubelet REPORTS it (CreateContainerConfigError). */
  broken: boolean;
}

export interface DeploymentView {
  name: string;
  app: string;
  image: string;
  previousImage: string | null;
  replicas: number;
  ready: number;
  /** Live (non-terminating) pods. */
  live: number;
  /** Live pods that are not ready, split by how bad it is. */
  notReady: number;
  failing: number;
  critical: boolean;
  monogram: string;
  hue: string;
  refs: EnvRefView[];
  issues: Issue[];
}

export interface ServiceView {
  name: string;
  selectorApp: string;
  port: number;
  targetPort: number;
  /** Non-terminating pods carrying the selected label (uids). */
  selected: string[];
  /** Ready selected pods = the Service's endpoints (what `get endpoints` lists). */
  endpoints: string[];
  /** Endpoints that really serve: their app listens on targetPort. */
  serving: string[];
  /** 0..1, the engine's own serviceHealth (drives town happiness). */
  health: number;
  /** Monograms of the Deployments whose pods it selects. */
  backends: { monogram: string; hue: string }[];
  problem: Issue | null;
  /** Revealed only alongside the mismatch warning `describe service` prints. */
  listenPort: number | null;
}

export interface ConfigView {
  kind: "configmap" | "secret";
  name: string;
  keys: string[];
  /** Missing object the kubelet is complaining about (drawn as a ghost card). */
  ghost: boolean;
  usedBy: { monogram: string; hue: string; key: string; broken: boolean }[];
}

export interface EventView {
  key: string;
  tick: number;
  type: "Normal" | "Warning";
  object: string;
  message: string;
}

export interface BlueprintModel {
  tick: number;
  controlPlane: NodeView | null;
  workers: NodeView[];
  /** Unscheduled pods, oldest first: the scheduler's queue. */
  pending: PodView[];
  deployments: DeploymentView[];
  services: ServiceView[];
  configs: ConfigView[];
  registry: { images: number; pulling: number; failing: number };
  /** Objects the api-server is storing (what etcd holds, roughly). */
  objectCount: number;
  /** Pods being created / stopped right now: the controllers are busy. */
  reconciling: boolean;
  /** Newest first. */
  events: EventView[];
  /** Nodes with ContainerCreating pods (image pulls in flight) and failed pulls. */
  pullingNodes: string[];
  pullFailedNodes: string[];
}

/* ------------------------------------------------------------------ */

/** Two-letter badge for each Deployment, unique within the cluster. */
export function assignMonograms(names: string[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const name of names) {
    const words = name.split(/[-_.]/).filter(Boolean);
    const letters = name.replace(/[^a-z0-9]/gi, "");
    const candidates = [
      words.length >= 2 ? words[0][0] + words[1][0] : letters.slice(0, 2),
      letters.slice(0, 2),
      letters[0] + (letters[letters.length - 1] ?? ""),
      ...letters.slice(1).split("").map((ch) => letters[0] + ch),
    ].map((c) => c.toUpperCase());
    let pick = candidates.find((c) => c.length === 2 && !used.has(c));
    for (let i = 2; !pick; i++) if (!used.has(`${letters[0].toUpperCase()}${i}`)) pick = `${letters[0].toUpperCase()}${i}`;
    used.add(pick);
    out.set(name, pick);
  }
  return out;
}

/**
 * A container coming back after a crash, not a pod's first start. Every image
 * change rolls out new pods (restarts 0), so a restart never needs a pull.
 */
const isRestarting = (pod: { phase: PodPhase; restarts: number }) => pod.phase === "ContainerCreating" && pod.restarts > 0;

function podReason(cluster: Cluster, pod: K8sPod, deployment: K8sDeployment | undefined): string | null {
  switch (pod.phase) {
    case "Pending":
      return pod.phaseTicks >= FAILED_SCHEDULING_AFTER
        ? `FailedScheduling: ${schedulingFailureMessage(cluster, pod)}`
        : "Waiting for the scheduler";
    case "ContainerCreating":
      // The engine restarts a crashed container through ContainerCreating, but
      // its image is already on the node ("already present on machine").
      return isRestarting(pod) ? `Restarting container (restart ${pod.restarts})` : `Pulling image ${pod.image}`;
    case "ImagePullBackOff":
      return `Failed to pull image "${pod.image}": not found in registry`;
    case "CreateContainerConfigError":
      return configErrorMessage(podStartupIssue(cluster, pod.owner)) ?? "Container config error";
    case "CrashLoopBackOff":
      return `Back-off restarting failed container (restart ${pod.restarts}). Check kubectl logs`;
    case "Running":
      if (pod.ready) return null;
      if (podStartupIssue(cluster, pod.owner).probeBroken && deployment?.probePort !== undefined)
        return `Readiness probe failed: :${deployment.probePort} connection refused`;
      return "Waiting for the readiness probe";
    case "Terminating":
      return "Stopping container";
    case "Unknown":
      return "Node unreachable: kubelet stopped reporting";
  }
}

/**
 * A Deployment row's one-line version of the FailedScheduling message, built
 * from the same per-node counts so the two can't disagree. The control-plane
 * taint is left out: it is in nearly every message and is never the
 * player's problem.
 */
function pendingSummary(f: SchedulingFailureCounts): string {
  // A worker has room again (a pod was just reaped): the next pass binds it.
  if (f.fits > 0) return "Pending: waiting for the scheduler";
  const full = f.cpu + f.memory;
  const parts = [
    f.unreachable > 0 ? `${f.unreachable} NotReady` : "",
    f.cordoned > 0 ? `${f.cordoned} cordoned` : "",
    full > 0 ? `${full} full` : "",
  ].filter(Boolean);
  if (parts.length > 1) return `Pending: ${parts.join(", ")}`;
  if (full > 0) return "Pending: no node has room";
  if (f.cordoned > 0) return "Pending: all workers cordoned";
  if (f.unreachable > 0) return "Pending: no Ready worker";
  return "Pending: no worker nodes";
}

function refView(kind: EnvRefView["kind"], ref: KeyRef, broken: boolean): EnvRefView {
  return { kind, name: ref.name, key: ref.key, optional: !!ref.optional, broken };
}

const FAILING: PodPhase[] = ["CrashLoopBackOff", "ImagePullBackOff", "CreateContainerConfigError", "Unknown"];

export function buildBlueprintModel(cluster: Cluster): BlueprintModel {
  const deps = cluster.deployments;
  const monograms = assignMonograms(deps.map((d) => d.name));
  const hueOf = (owner: string | null) => {
    const i = deps.findIndex((d) => d.name === owner);
    return i < 0 ? "#94a3b8" : DEPLOYMENT_HUES[i % DEPLOYMENT_HUES.length];
  };
  const depIndex = (owner: string | null) => {
    const i = deps.findIndex((d) => d.name === owner);
    return i < 0 ? deps.length : i;
  };

  const podViews: PodView[] = cluster.pods.map((p) => {
    const d = deps.find((x) => x.name === p.owner);
    const v = podVisual(p.phase, p.ready);
    return {
      uid: p.uid,
      name: p.name,
      owner: p.owner ?? null,
      monogram: p.owner ? (monograms.get(p.owner) ?? "PO") : "PO",
      hue: hueOf(p.owner ?? null),
      nodeName: p.nodeName ?? null,
      phase: p.phase,
      ready: p.ready,
      restarts: p.restarts,
      color: v.color,
      label: v.label,
      pulse: v.pulse,
      image: p.image,
      createdAtTick: p.createdAtTick,
      reason: podReason(cluster, p, d),
    };
  });
  // Stable order: grouped by Deployment, then oldest first.
  const byOwnerThenAge = (a: PodView, b: PodView) =>
    depIndex(a.owner) - depIndex(b.owner) || a.createdAtTick - b.createdAtTick || (a.uid < b.uid ? -1 : 1);

  const pending = podViews
    .filter((p) => !p.nodeName)
    .sort((a, b) => a.createdAtTick - b.createdAtTick || (a.uid < b.uid ? -1 : 1));

  // Which resource is blocking the queue (the scheduler's own reasons).
  const unscheduled = cluster.pods.filter((p) => p.phase === "Pending" && !p.nodeName);
  const blockers = unscheduled.map((p) => schedulingFailureCounts(cluster, p));

  const nodeView = (name: string): NodeView => {
    const n = cluster.nodes.find((x) => x.name === name)!;
    const use = nodeUsage(cluster, n.name);
    const ready = n.status === "Ready";
    const silentFor = !ready && n.notReadySinceTick !== undefined ? cluster.tick - n.notReadySinceTick : null;
    let pressure: NodeView["pressure"] = null;
    // Cordoned and NotReady nodes turn pods away for other reasons: never "full".
    if (ready && !n.cordoned && n.roles === "worker" && unscheduled.length > 0) {
      const cpuFull = blockers.some((f) => f.cpu > 0);
      const memFull = blockers.some((f) => f.memory > 0);
      const free = (cap: number, used: number) => cap - used;
      const minCpu = Math.min(...unscheduled.map((p) => p.cpu));
      const minMem = Math.min(...unscheduled.map((p) => p.memory));
      if (cpuFull && free(n.cpuCapacity, use.cpu) < minCpu) pressure = "cpu";
      else if (memFull && free(n.memCapacity, use.mem) < minMem) pressure = "memory";
    }
    return {
      name: n.name,
      role: n.roles,
      ready,
      cordoned: n.cordoned,
      cpuRequested: use.cpu,
      cpuCap: n.cpuCapacity,
      memRequested: use.mem,
      memCap: n.memCapacity,
      silentFor,
      evictIn: silentFor === null ? null : Math.max(0, EVICT_AFTER - silentFor),
      pressure,
      pods: podViews.filter((p) => p.nodeName === n.name).sort(byOwnerThenAge),
    };
  };

  const cp = cluster.nodes.find((n) => n.roles === "control-plane");
  const workers = cluster.nodes.filter((n) => n.roles !== "control-plane").map((n) => nodeView(n.name));

  /* -------- Deployments -------- */
  const configBlocked = (d: K8sDeployment) =>
    cluster.pods.some((p) => p.owner === d.name && p.phase === "CreateContainerConfigError");
  const deploymentViews: DeploymentView[] = deps.map((d) => {
    const pods = podViews.filter((p) => p.owner === d.name && p.phase !== "Terminating");
    const ready = pods.filter((p) => p.ready).length;
    const failing = pods.filter((p) => FAILING.includes(p.phase)).length;
    const issue = podStartupIssue(cluster, d.name);
    const blockedMsg = configBlocked(d) ? configErrorMessage(issue) : undefined;
    const refs: EnvRefView[] = [];
    if (d.configRef) refs.push(refView("configmap", d.configRef, !!blockedMsg && !!issue.configMissing && !issue.configMissing.optional));
    if (d.secretRef) refs.push(refView("secret", d.secretRef, !!blockedMsg && !!issue.secretMissing && !issue.secretMissing.optional));

    const issues: Issue[] = [];
    const count = (ph: PodPhase) => pods.filter((p) => p.phase === ph).length;
    if (count("ImagePullBackOff")) issues.push({ severity: "error", text: `ImagePullBackOff: ${d.image} not found` });
    if (blockedMsg) issues.push({ severity: "error", text: blockedMsg });
    if (count("CrashLoopBackOff")) issues.push({ severity: "error", text: "CrashLoopBackOff: check kubectl logs" });
    if (pods.some((p) => p.phase === "Running" && !p.ready) && issue.probeBroken && d.probePort !== undefined)
      issues.push({ severity: "warn", text: `readiness probe :${d.probePort} refused` });
    // Shown once the scheduler has reported FailedScheduling (as describe pod does).
    const stuck = cluster.pods.find((p) => p.owner === d.name && p.phase === "Pending" && p.phaseTicks >= FAILED_SCHEDULING_AFTER);
    if (stuck) issues.push({ severity: "warn", text: pendingSummary(schedulingFailureCounts(cluster, stuck)) });

    return {
      name: d.name,
      app: d.app,
      image: d.image,
      previousImage: d.previousImage ?? null,
      replicas: d.replicas,
      ready,
      live: pods.length,
      notReady: pods.length - ready - failing,
      failing,
      critical: !!d.critical,
      monogram: monograms.get(d.name)!,
      hue: hueOf(d.name),
      refs,
      issues,
    };
  });

  /* -------- Services -------- */
  const serviceViews: ServiceView[] = cluster.services.map((s) => {
    const targetPort = s.targetPort ?? 8080;
    const selectedPods = cluster.pods.filter((p) => p.labels.app === s.selectorApp && p.phase !== "Terminating");
    const endpoints = selectedPods.filter((p) => p.ready);
    const backendsDeps = deps.filter((d) => selectedPods.some((p) => p.owner === d.name) || d.app === s.selectorApp);
    const listensOn = (p: K8sPod) => {
      const d = deps.find((x) => x.name === p.owner);
      return d ? listenPortOf(cluster, d) : 8080;
    };
    const serving = endpoints.filter((p) => listensOn(p) === targetPort);
    let problem: Issue | null = null;
    let listenPort: number | null = null;
    if (selectedPods.length === 0) {
      problem = { severity: "error", text: `no pod has label app=${s.selectorApp}` };
    } else if (endpoints.length === 0) {
      problem = { severity: "warn", text: "no Ready endpoints" };
    } else if (serving.length < endpoints.length) {
      // Same condition under which `kubectl describe service` reveals the port.
      listenPort = listensOn(endpoints.find((p) => listensOn(p) !== targetPort)!);
      problem = { severity: "error", text: `targetPort ${targetPort}, app listens on ${listenPort}` };
    }
    return {
      name: s.name,
      selectorApp: s.selectorApp,
      port: s.port,
      targetPort,
      selected: selectedPods.map((p) => p.uid),
      endpoints: endpoints.map((p) => p.uid),
      serving: serving.map((p) => p.uid),
      health: serviceHealth(cluster, s.name),
      backends: backendsDeps.map((d) => ({ monogram: monograms.get(d.name)!, hue: hueOf(d.name) })),
      problem,
      listenPort,
    };
  });

  /* -------- ConfigMaps & Secrets -------- */
  const usersOf = (kind: ConfigView["kind"], name: string) =>
    deploymentViews.flatMap((d) =>
      d.refs
        .filter((r) => r.kind === kind && r.name === name)
        .map((r) => ({ monogram: d.monogram, hue: d.hue, key: r.key, broken: r.broken }))
    );
  const configs: ConfigView[] = [
    ...cluster.configMaps.map((c) => ({
      kind: "configmap" as const,
      name: c.name,
      keys: Object.keys(c.data),
      ghost: false,
      usedBy: usersOf("configmap", c.name),
    })),
    ...cluster.secrets.map((s) => ({
      kind: "secret" as const,
      name: s.name,
      keys: Object.keys(s.data),
      ghost: false,
      usedBy: usersOf("secret", s.name),
    })),
  ];
  // Ghost cards: a referenced object that does not exist AND the kubelet says so.
  for (const d of deploymentViews) {
    for (const r of d.refs) {
      const exists =
        r.kind === "configmap" ? cluster.configMaps.some((c) => c.name === r.name) : cluster.secrets.some((s) => s.name === r.name);
      if (!exists && r.broken && !configs.some((c) => c.kind === r.kind && c.name === r.name)) {
        configs.push({ kind: r.kind, name: r.name, keys: [], ghost: true, usedBy: usersOf(r.kind, r.name) });
      }
    }
  }

  /* -------- Registry, control plane activity, events -------- */
  // First starts only: a restarting container's image is already on its node.
  const pulling = podViews.filter((p) => p.phase === "ContainerCreating" && !isRestarting(p));
  const pullFailed = podViews.filter((p) => p.phase === "ImagePullBackOff");
  // Keys stay stable as newer events arrive (so only the new line animates);
  // identical lines in the same tick are told apart by a counter.
  const keyCount = new Map<string, number>();
  const events: EventView[] = cluster.events
    .slice(-8)
    .map((e: ClusterEvent) => {
      const base = `${e.tick}:${e.object}:${e.message}`;
      const n = (keyCount.get(base) ?? 0) + 1;
      keyCount.set(base, n);
      return { key: n > 1 ? `${base}#${n}` : base, tick: e.tick, type: e.type, object: e.object, message: e.message };
    })
    .reverse();

  return {
    tick: cluster.tick,
    controlPlane: cp ? nodeView(cp.name) : null,
    workers,
    pending,
    deployments: deploymentViews,
    services: serviceViews,
    configs,
    registry: {
      images: Object.values(cluster.registry).filter((i) => i.exists).length,
      pulling: pulling.length,
      failing: pullFailed.length,
    },
    objectCount:
      cluster.nodes.length +
      cluster.pods.length +
      cluster.deployments.length +
      cluster.services.length +
      cluster.configMaps.length +
      cluster.secrets.length,
    // A crash-loop restart is the kubelet's job alone: no controller is busy.
    reconciling: podViews.some((p) => p.phase === "Pending" || (p.phase === "ContainerCreating" && !isRestarting(p)) || p.phase === "Terminating"),
    events,
    pullingNodes: [...new Set(pulling.map((p) => p.nodeName).filter((n): n is string => !!n))],
    pullFailedNodes: [...new Set(pullFailed.map((p) => p.nodeName).filter((n): n is string => !!n))],
  };
}

/** One-line summary for screen readers (the SVG's aria-label). */
export function describeModel(m: BlueprintModel): string {
  const allPods = [...m.workers.flatMap((n) => n.pods), ...m.pending].filter((p) => p.phase !== "Terminating");
  const down = m.workers.filter((n) => !n.ready).length;
  const failing = allPods.filter((p) => FAILING.includes(p.phase)).length;
  const dark = m.services.filter((s) => s.serving.length === 0).length;
  return [
    `Cluster blueprint: ${m.workers.length} worker node${m.workers.length === 1 ? "" : "s"}${down ? `, ${down} NotReady` : ""}`,
    `${allPods.length} pod${allPods.length === 1 ? "" : "s"}${failing ? `, ${failing} failing` : ""}${m.pending.length ? `, ${m.pending.length} pending` : ""}`,
    `${m.services.length} Service${m.services.length === 1 ? "" : "s"}${dark ? `, ${dark} not serving` : ""}`,
  ].join("; ");
}
