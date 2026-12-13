/**
 * What the Blueprint's tooltips say about an object. Pure, like the rest of
 * lib/diagram.
 *
 * Every line here is something `kubectl` would show for the same object
 * (`get`, `describe`, `get endpoints`), worded the same way, so a tooltip is a
 * shortcut to the console, never a spoiler. In particular, the port an app
 * really listens on is shown only where `kubectl describe service` already
 * reveals it (alongside its mismatch warning), and Secret values never are.
 * tests/inspect.test.ts checks each field against the real describe output.
 */
import {
  containerNameOf,
  EVICT_AFTER,
  livePodsOf,
  nodeUsage,
  podIP,
  readyPodsOf,
} from "../k8s/engine";
import { envVarName } from "../k8s/manifest";
import type { Cluster } from "../k8s/types";
import type { BlueprintModel, Issue } from "./model";

export type InspectKind = "pod" | "node" | "service" | "deployment" | "configmap" | "secret";

export interface InspectRef {
  kind: InspectKind;
  name: string;
}

export type InspectTone = "ok" | "warn" | "bad" | "muted";

export interface InspectRow {
  label: string;
  value: string;
  tone?: InspectTone;
}

export interface Inspection {
  ref: InspectRef;
  /** One-word headline: Running, NotReady, 2/3 ready… */
  status: { text: string; tone: InspectTone };
  rows: InspectRow[];
  /** Warnings, worded like describe's. */
  notes: Issue[];
  /** The command that shows all of this, and more. */
  command: string;
}

const KINDS: InspectKind[] = ["pod", "node", "service", "deployment", "configmap", "secret"];

/** `pod/web-1` (kubectl's own kind/name spelling), used as a DOM data key. */
export const inspectKey = (kind: InspectKind, name: string) => `${kind}/${name}`;

export function parseInspectKey(key: string | null | undefined): InspectRef | null {
  if (!key) return null;
  const slash = key.indexOf("/");
  const kind = key.slice(0, slash) as InspectKind;
  const name = key.slice(slash + 1);
  return slash > 0 && name && KINDS.includes(kind) ? { kind, name } : null;
}

/** Stale-safe: returns null when the object no longer exists. */
export function inspect(cluster: Cluster, model: BlueprintModel, ref: InspectRef): Inspection | null {
  switch (ref.kind) {
    case "pod":
      return inspectPod(cluster, model, ref.name);
    case "node":
      return inspectNode(cluster, model, ref.name);
    case "service":
      return inspectService(cluster, model, ref.name);
    case "deployment":
      return inspectDeployment(cluster, model, ref.name);
    case "configmap":
    case "secret":
      return inspectConfig(cluster, model, ref.kind, ref.name);
  }
}

/**
 * Hovering a Deployment or a Service spotlights the pods it owns or selects
 * (uids); the rest of the diagram dims. Null for kinds that don't group pods.
 */
export function spotlight(model: BlueprintModel, ref: InspectRef | null): { pods: string[]; service: string | null } | null {
  if (!ref) return null;
  if (ref.kind === "service") {
    const s = model.services.find((x) => x.name === ref.name);
    return s ? { pods: s.selected, service: s.name } : null;
  }
  if (ref.kind === "deployment") {
    if (!model.deployments.some((d) => d.name === ref.name)) return null;
    const pods = [...model.pending, ...model.workers.flatMap((n) => n.pods)].filter((p) => p.owner === ref.name).map((p) => p.uid);
    return { pods, service: null };
  }
  return null;
}

/* ------------------------------------------------------------------ */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pct = (used: number, cap: number) => (cap > 0 ? ` (${Math.round((used / cap) * 100)}%)` : "");
/** kubectl's AGE column. */
function age(cluster: Cluster, sinceTick: number): string {
  const t = Math.max(0, cluster.tick - sinceTick);
  return t < 60 ? `${t}s` : `${Math.floor(t / 60)}m${t % 60}s`;
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function inspectPod(cluster: Cluster, model: BlueprintModel, name: string): Inspection | null {
  const p = cluster.pods.find((x) => x.name === name);
  if (!p) return null;
  const view = [...model.pending, ...model.workers.flatMap((n) => n.pods), ...(model.controlPlane?.pods ?? [])].find((x) => x.uid === p.uid);
  const owner = cluster.deployments.find((d) => d.name === p.owner);
  const failing = ["CrashLoopBackOff", "ImagePullBackOff", "CreateContainerConfigError", "Unknown"].includes(p.phase);
  const status =
    p.phase === "Running"
      ? { text: p.ready ? "Running · Ready" : "Running · not Ready", tone: (p.ready ? "ok" : "warn") as InspectTone }
      : { text: p.phase, tone: (failing ? "bad" : p.phase === "Terminating" ? "muted" : "warn") as InspectTone };
  const rows: InspectRow[] = [
    { label: "Node", value: p.nodeName ?? "<none>", tone: p.nodeName ? undefined : "warn" },
    { label: "IP", value: podIP(cluster, p) },
    { label: "Image", value: p.image, tone: p.phase === "ImagePullBackOff" ? "bad" : undefined },
    { label: "Restarts", value: String(p.restarts), tone: p.restarts > 0 ? "bad" : undefined },
    { label: "Requests", value: `cpu=${p.cpu}m, memory=${p.memory}Mi` },
    { label: "Labels", value: `app=${p.labels.app ?? "<none>"}` },
    { label: "Controlled By", value: `Deployment/${p.owner ?? "<none>"}` },
    { label: "Age", value: age(cluster, p.createdAtTick) },
  ];
  if (owner?.probePort !== undefined) rows.push({ label: "Readiness", value: `http-get http://:${owner.probePort}/healthz` });
  const reason = view?.reason ?? null;
  const notes: Issue[] = reason ? [{ severity: failing ? "error" : "warn", text: reason }] : [];
  return { ref: { kind: "pod", name }, status, rows, notes, command: `kubectl describe pod ${name}` };
}

function inspectNode(cluster: Cluster, model: BlueprintModel, name: string): Inspection | null {
  const n = cluster.nodes.find((x) => x.name === name);
  if (!n) return null;
  const view = [...model.workers, ...(model.controlPlane ? [model.controlPlane] : [])].find((x) => x.name === name);
  const ready = n.status === "Ready";
  const u = nodeUsage(cluster, n.name);
  const status = `${ready ? "Ready" : "NotReady"}${n.cordoned ? ",SchedulingDisabled" : ""}`;
  const pods = cluster.pods.filter((p) => p.nodeName === n.name);
  const rows: InspectRow[] = [
    { label: "Roles", value: n.roles },
    { label: "Allocatable", value: `cpu=${n.cpuCapacity}m, memory=${n.memCapacity}Mi` },
    {
      label: "Requested",
      value: `cpu=${u.cpu}m${pct(u.cpu, n.cpuCapacity)}, memory=${u.mem}Mi${pct(u.mem, n.memCapacity)}`,
      tone: view?.pressure ? "bad" : u.cpu > n.cpuCapacity * 0.8 || u.mem > n.memCapacity * 0.8 ? "warn" : undefined,
    },
    { label: "Unschedulable", value: String(n.cordoned), tone: n.cordoned ? "warn" : undefined },
    { label: "Pods", value: pods.length === 0 ? "none" : plural(pods.length, "pod") },
  ];
  const notes: Issue[] = [];
  if (!ready && view?.silentFor !== null && view?.silentFor !== undefined) {
    notes.push({
      severity: "error",
      text:
        `Kubelet stopped posting node status ${view.silentFor}s ago. ` +
        (view.evictIn === 0 ? "Its pods are being evicted." : `Pods are evicted after ${EVICT_AFTER}s (in ${view.evictIn}s); drain it to move them now.`),
    });
  }
  if (n.cordoned) notes.push({ severity: "warn", text: "Cordoned: the scheduler places no new pods here (uncordon to undo)." });
  if (view?.pressure) notes.push({ severity: "warn", text: `Insufficient ${view.pressure} for the pending pods.` });
  return {
    ref: { kind: "node", name },
    status: { text: status, tone: !ready ? "bad" : n.cordoned ? "warn" : "ok" },
    rows,
    notes,
    command: `kubectl describe node ${name}`,
  };
}

function inspectService(cluster: Cluster, model: BlueprintModel, name: string): Inspection | null {
  const s = cluster.services.find((x) => x.name === name);
  const view = model.services.find((x) => x.name === name);
  if (!s || !view) return null;
  const targetPort = s.targetPort ?? 8080;
  // Same list as `kubectl get endpoints`: every Ready pod with the label.
  const eps = cluster.pods.filter((p) => p.labels.app === s.selectorApp && p.ready);
  const rows: InspectRow[] = [
    { label: "Type", value: "ClusterIP" },
    { label: "Selector", value: `app=${s.selectorApp}`, tone: view.selected.length === 0 ? "bad" : undefined },
    { label: "Port", value: `${s.port}/TCP → targetPort ${targetPort}/TCP`, tone: view.listenPort !== null ? "bad" : undefined },
    {
      label: "Endpoints",
      value: eps.length === 0 ? "<none>" : eps.slice(0, 4).map((p) => `${podIP(cluster, p)}:${targetPort}`).join(", ") + (eps.length > 4 ? ` +${eps.length - 4}` : ""),
      tone: eps.length === 0 ? "bad" : undefined,
    },
  ];
  if (eps.length > 0) rows.push({ label: "Backed by", value: [...new Set(eps.map((p) => p.owner ?? p.name))].join(", ") });
  const notes: Issue[] = [];
  const labelled = view.selected.length;
  if (labelled === 0) notes.push({ severity: "error", text: `No pod carries the label app=${s.selectorApp}. Compare with kubectl get pods --show-labels.` });
  else if (eps.length === 0) notes.push({ severity: "warn", text: `${plural(labelled, "pod")} match the selector but none is Ready: only Ready pods become endpoints.` });
  else if (view.listenPort !== null)
    notes.push({ severity: "error", text: `targetPort ${targetPort} is not the port the app listens on (${view.listenPort}): connections are refused.` });
  const serving = view.serving.length;
  return {
    ref: { kind: "service", name },
    status: {
      text: serving > 0 ? `${serving}/${eps.length} serving` : eps.length > 0 ? "refusing" : "no endpoints",
      tone: serving === 0 ? "bad" : view.problem || view.health < 1 ? "warn" : "ok",
    },
    rows,
    notes,
    command: `kubectl describe service ${name}`,
  };
}

function inspectDeployment(cluster: Cluster, model: BlueprintModel, name: string): Inspection | null {
  const d = cluster.deployments.find((x) => x.name === name);
  const view = model.deployments.find((x) => x.name === name);
  if (!d || !view) return null;
  const live = livePodsOf(cluster, d.name).length;
  const ready = readyPodsOf(cluster, d.name).length;
  const rows: InspectRow[] = [
    { label: "Replicas", value: `${d.replicas} desired | ${live} total | ${ready} ready`, tone: ready >= d.replicas ? undefined : "warn" },
    { label: "Strategy", value: "Recreate" },
    { label: "Container", value: containerNameOf(d) },
    { label: "Image", value: d.image, tone: view.issues.some((i) => i.text.startsWith("ImagePullBackOff")) ? "bad" : undefined },
  ];
  if (d.previousImage) rows.push({ label: "Previous", value: d.previousImage, tone: "muted" });
  rows.push({ label: "Pod requests", value: `cpu=${d.cpuPerPod}m, memory=${d.memPerPod}Mi` });
  rows.push({ label: "Selector", value: `app=${d.app}` });
  if (d.probePort !== undefined) rows.push({ label: "Readiness", value: `http-get http://:${d.probePort}/healthz` });
  // The listen port only once `kubectl describe service` has printed it.
  const podUids = new Set(cluster.pods.filter((p) => p.owner === d.name).map((p) => p.uid));
  const revealed = model.services.find((s) => s.listenPort !== null && s.endpoints.some((uid) => podUids.has(uid)));
  if (revealed) rows.push({ label: "Listens on", value: `:${revealed.listenPort} (per describe service ${revealed.name})`, tone: "bad" });
  for (const r of view.refs) {
    rows.push({
      label: envVarName(r.key),
      value: `${r.kind === "secret" ? "secret" : "configmap"} ${r.name} → ${r.key}${r.optional ? " (optional)" : ""}`,
      tone: r.broken ? "bad" : undefined,
    });
  }
  return {
    ref: { kind: "deployment", name },
    status: {
      text: `${ready}/${d.replicas} ready`,
      tone: view.failing > 0 ? "bad" : ready >= d.replicas ? "ok" : "warn",
    },
    rows,
    notes: view.issues,
    command: `kubectl describe deployment ${name}`,
  };
}

function inspectConfig(cluster: Cluster, model: BlueprintModel, kind: "configmap" | "secret", name: string): Inspection | null {
  const view = model.configs.find((c) => c.kind === kind && c.name === name);
  const data = kind === "configmap" ? cluster.configMaps.find((c) => c.name === name)?.data : cluster.secrets.find((s) => s.name === name)?.data;
  if (!view && !data) return null;
  const users = cluster.deployments.filter((d) => (kind === "configmap" ? d.configRef : d.secretRef)?.name === name);
  const command = `kubectl describe ${kind} ${name}`;
  if (!data) {
    return {
      ref: { kind, name },
      status: { text: "NotFound", tone: "bad" },
      rows: users.map((d) => ({ label: "Wanted by", value: `${d.name} → ${(kind === "configmap" ? d.configRef : d.secretRef)!.key}`, tone: "bad" as InspectTone })),
      notes: [{ severity: "error", text: `${kind === "secret" ? "secret" : "configmap"} "${name}" not found: the kubelet can't start pods that need it. Create it, or fix the reference.` }],
      command,
    };
  }
  const entries = Object.entries(data);
  const rows: InspectRow[] = entries.slice(0, 6).map(([k, v]) => ({
    label: k,
    // Like describe secret: never the value, only its size.
    value: kind === "secret" ? `•••• (${v.length} bytes)` : clip(v.replace(/\s+/g, " "), 48),
    tone: kind === "secret" ? ("muted" as InspectTone) : undefined,
  }));
  if (entries.length > 6) rows.push({ label: "…", value: `${entries.length - 6} more keys`, tone: "muted" });
  for (const d of users) {
    const ref = (kind === "configmap" ? d.configRef : d.secretRef)!;
    // Flagged only when the kubelet reports it (an optional missing key stays
    // a logs puzzle, as everywhere in the Blueprint).
    const broken = !!model.deployments.find((x) => x.name === d.name)?.refs.some((r) => r.kind === kind && r.name === name && r.broken);
    rows.push({ label: "Used by", value: `${d.name} → ${ref.key}${broken ? " (unresolved)" : ""}`, tone: broken ? "bad" : undefined });
  }
  return {
    ref: { kind, name },
    status: { text: entries.length === 0 ? "empty" : plural(entries.length, "key"), tone: "ok" },
    rows,
    notes: [],
    command,
  };
}
