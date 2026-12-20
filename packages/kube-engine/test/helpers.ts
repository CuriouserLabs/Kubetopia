/** Small builders shared by the engine's tests. */
import {
  emptyCluster,
  makeDeployment,
  makeNode,
  runKubectl,
  tick,
  type Cluster,
  type ImageInfo,
  type K8sDeployment,
  type K8sNode,
} from "../src/index";

export interface ClusterSpec {
  /** Worker nodes by name (a control-plane node is always added). */
  workers?: Record<string, Partial<K8sNode>> | string[];
  deployments?: Record<string, Partial<K8sDeployment>>;
  registry?: Record<string, ImageInfo>;
}

/** A cluster with a control plane, the given workers, deployments and images. */
export function cluster(spec: ClusterSpec = {}): Cluster {
  const c = emptyCluster();
  c.nodes.push(makeNode("control-plane", { roles: "control-plane" }));
  const workers = Array.isArray(spec.workers)
    ? Object.fromEntries(spec.workers.map((name) => [name, {}]))
    : (spec.workers ?? { "worker-1": {} });
  for (const [name, opts] of Object.entries(workers)) c.nodes.push(makeNode(name, opts));
  for (const [name, opts] of Object.entries(spec.deployments ?? {})) c.deployments.push(makeDeployment(name, opts));
  c.registry = spec.registry ?? Object.fromEntries(c.deployments.map((d) => [d.image, { exists: true }]));
  return c;
}

/** Advance the cluster by `n` ticks. */
export function ticks(c: Cluster, n: number): Cluster {
  for (let i = 0; i < n; i++) tick(c);
  return c;
}

/** Run a command that must succeed and return its output. */
export function ok(c: Cluster, cmd: string, files?: Record<string, string>): string {
  const res = runKubectl(c, cmd, files);
  if (!res.ok) throw new Error(`"${cmd}" failed: ${res.output}`);
  return res.output;
}

/** `kubectl get pods` as rows of { name, status, restarts }. */
export function podRows(c: Cluster) {
  return ok(c, "kubectl get pods")
    .split("\n")
    .slice(1)
    .map((line) => {
      const [name, , status, restarts] = line.trim().split(/\s+/);
      return { name, status, restarts: Number(restarts) };
    });
}

/** Pods of one deployment, live ones only. */
export const podsOf = (c: Cluster, owner: string) => c.pods.filter((p) => p.owner === owner && p.phase !== "Terminating");
