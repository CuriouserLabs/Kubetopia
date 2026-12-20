/** The control loop: reconciliation, scheduling, pod lifecycle and node failure. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CRASH_AFTER,
  CREATE_TICKS,
  EVICT_AFTER,
  FAILED_SCHEDULING_AFTER,
  failNode,
  READY_DELAY,
  recoverNode,
  serviceHealth,
  tick,
  UNKNOWN_AFTER,
} from "../src/index";
import { cluster, podsOf, ticks } from "./helpers";

test("a healthy pod goes Pending, ContainerCreating, Running, then Ready", () => {
  const c = cluster({ deployments: { web: { replicas: 1 } } });
  tick(c);
  const [pod] = c.pods;
  assert.equal(pod.phase, "ContainerCreating", "scheduled in the first tick");
  assert.equal(pod.nodeName, "worker-1", "never onto the control plane");
  ticks(c, CREATE_TICKS - 1);
  assert.equal(pod.phase, "Running");
  assert.equal(pod.ready, false, "not Ready before the readiness probe passes");
  ticks(c, READY_DELAY);
  assert.equal(pod.ready, true);
  assert.ok(c.events.some((e) => e.message === "Readiness probe passed"));
});

test("reconciliation creates missing pods and removes extra ones", () => {
  const c = ticks(cluster({ deployments: { web: { replicas: 3 } } }), 6);
  assert.equal(podsOf(c, "web").length, 3);
  c.deployments[0].replicas = 1;
  tick(c);
  assert.equal(podsOf(c, "web").length, 1);
  ticks(c, 3);
  assert.equal(c.pods.length, 1, "terminated pods are reaped");
});

test("scale-down removes Pending pods before Ready ones", () => {
  // Room for two 250m pods on the only worker: the third stays Pending.
  const c = ticks(cluster({ workers: { "worker-1": { cpuCapacity: 500 } }, deployments: { web: { replicas: 3 } } }), 8);
  const ready = podsOf(c, "web").filter((p) => p.ready).map((p) => p.uid);
  assert.equal(ready.length, 2);
  assert.equal(podsOf(c, "web").filter((p) => p.phase === "Pending").length, 1);
  c.deployments[0].replicas = 2;
  tick(c);
  assert.deepEqual(podsOf(c, "web").map((p) => p.uid).sort(), ready.sort());
});

test("pods that fit nowhere stay Pending and the scheduler says why", () => {
  const c = cluster({
    workers: { "worker-1": { cordoned: true }, "worker-2": { cpuCapacity: 100 } },
    deployments: { web: { replicas: 1 } },
  });
  ticks(c, FAILED_SCHEDULING_AFTER + 1);
  assert.equal(c.pods[0].phase, "Pending");
  const failed = c.events.find((e) => e.message.startsWith("FailedScheduling"));
  assert.ok(failed, "a FailedScheduling event is recorded");
  assert.match(failed.message, /0\/3 nodes are available: 1 Insufficient cpu/);
  assert.match(failed.message, /1 node\(s\) had untolerated taint \{node-role\.kubernetes\.io\/control-plane: \}/);
  assert.match(failed.message, /1 node\(s\) were unschedulable/);
});

test("critical workloads are scheduled first when capacity is short", () => {
  const c = cluster({
    workers: { "worker-1": { cpuCapacity: 500 } },
    deployments: { batch: { cpuPerPod: 500 }, payments: { cpuPerPod: 500, critical: true } },
  });
  tick(c);
  assert.equal(podsOf(c, "payments")[0].phase, "ContainerCreating");
  assert.equal(podsOf(c, "batch")[0].phase, "Pending");
});

test("a missing image gives ImagePullBackOff", () => {
  const c = cluster({ deployments: { web: { image: "web:9.9" } }, registry: {} });
  ticks(c, CREATE_TICKS + 1);
  assert.equal(c.pods[0].phase, "ImagePullBackOff");
  assert.ok(c.events.some((e) => e.type === "Warning" && e.message.includes('Failed to pull image "web:9.9"')));
});

test("a crashing container restarts in place, never back through ContainerCreating", () => {
  const c = cluster({ deployments: { boom: {} }, registry: { "boom:1.0": { exists: true, crashes: true } } });
  ticks(c, CREATE_TICKS + CRASH_AFTER);
  const pod = c.pods[0];
  assert.equal(pod.phase, "CrashLoopBackOff");
  assert.equal(pod.restarts, 1);
  const phases = new Set<string>();
  for (let i = 0; i < 40; i++) {
    tick(c);
    phases.add(pod.phase);
  }
  assert.ok(pod.restarts >= 3, `restarted again (restarts: ${pod.restarts})`);
  assert.ok(!phases.has("ContainerCreating"), "no ContainerCreating after the first start");
  assert.ok(phases.has("Running") && phases.has("CrashLoopBackOff"));
});

test("pods on a failed node go Unknown, then are evicted and replaced", () => {
  const c = ticks(cluster({ workers: ["worker-1", "worker-2"], deployments: { web: { replicas: 1 } } }), 6);
  const pod = c.pods[0];
  const deadNode = pod.nodeName!;
  failNode(c, deadNode);
  ticks(c, UNKNOWN_AFTER);
  assert.equal(pod.phase, "Unknown");
  assert.equal(pod.ready, false);
  assert.equal(podsOf(c, "web").length, 1, "an Unknown pod still counts: no replacement yet");
  ticks(c, EVICT_AFTER - UNKNOWN_AFTER);
  assert.ok(!c.pods.includes(pod), "evicted after EVICT_AFTER ticks");
  ticks(c, 2);
  const [replacement] = podsOf(c, "web");
  assert.ok(replacement && replacement.nodeName && replacement.nodeName !== deadNode, "replaced on the healthy node");
});

test("an Unknown pod comes back when its node recovers", () => {
  const c = ticks(cluster({ deployments: { web: {} } }), 6);
  failNode(c, "worker-1");
  ticks(c, UNKNOWN_AFTER);
  assert.equal(c.pods[0].phase, "Unknown");
  recoverNode(c, "worker-1");
  tick(c);
  assert.equal(c.pods[0].phase, "Running");
});

test("service health is the share of desired replicas that are Ready on the right port", () => {
  const c = cluster({ deployments: { web: { replicas: 2 } } });
  c.services.push({ name: "web-svc", selectorApp: "web", port: 80 });
  assert.equal(serviceHealth(c, "web-svc"), 0);
  ticks(c, 6);
  assert.equal(serviceHealth(c, "web-svc"), 1);
  c.services[0].selectorApp = "wbe";
  assert.equal(serviceHealth(c, "web-svc"), 0, "a selector typo matches nothing");
  c.services[0].selectorApp = "web";
  c.services[0].targetPort = 9090;
  assert.equal(serviceHealth(c, "web-svc"), 0, "the app listens on 8080, not 9090");
});
