/**
 * Blueprint activity suite (Step 2) — run with `npm test`.
 *
 * Checks the pure module behind the Blueprint's animations
 * (src/lib/diagram/activity.ts) against the REAL simulator: commands are run
 * through kubectl, the engine ticks, and the events it records are classified
 * and planned exactly as the browser does. So a new engine message, a changed
 * kubectl error or a broken route shows up here, not as a silent missing
 * animation.
 */
import { failNode, recoverNode, tick as engineTick } from "../src/lib/k8s/engine";
import { runKubectl } from "../src/lib/k8s/kubectl";
import { applyYaml } from "../src/lib/k8s/manifest";
import type { Cluster, ClusterEvent } from "../src/lib/k8s/types";
import { LEVELS } from "../src/lib/levels";
import { eventDue } from "../src/lib/levels/helpers";
import {
  admitEffects,
  advanceTrace,
  classifyCommand,
  classifyEvent,
  clusterLookup,
  planEffects,
  reactionDelay,
  startApplyTrace,
  startTrace,
  WRITE_LANDS_MS,
  type CommandClass,
  type EffectSpec,
  type EventActivity,
  type EventKind,
  type Lookup,
  type Trace,
} from "../src/lib/diagram/activity";

let failures = 0;
function check(cond: boolean, label: string) {
  if (!cond) {
    failures++;
    console.log(`FAIL: ${label}`);
  }
  return cond;
}
function pass(label: string) {
  console.log(`PASS: ${label}`);
}

const bySlug = (slug: string) => {
  const l = LEVELS.find((x) => x.slug === slug);
  if (!l) throw new Error(`no level ${slug}`);
  return l;
};
const level1 = bySlug("first-shift");

/** Run a command on the cluster; return what the hook would see. */
function drive(cluster: Cluster, raw: string, files: Record<string, string> = {}) {
  const before = new Set<ClusterEvent>(cluster.events);
  const res = runKubectl(cluster, raw, files);
  const events = cluster.events.filter((e) => !before.has(e)).map(classifyEvent);
  return { res, cmd: classifyCommand(raw, res.ok, res.output), events };
}

/** One engine tick; returns the events it recorded, classified. */
function tickEvents(cluster: Cluster): EventActivity[] {
  const before = new Set<ClusterEvent>(cluster.events);
  engineTick(cluster);
  return cluster.events.filter((e) => !before.has(e)).map(classifyEvent);
}

/* ------------------------------------------------------------------ */
/* 1. Commands are classified by the route they really take            */
/* ------------------------------------------------------------------ */
{
  const c = level1.buildCluster();
  const pod = c.pods.find((p) => p.owner === "bakery-web")!.name;
  const cases: [string, CommandClass, string | null, string][] = [
    // raw, class, "kind/name" target, via
    ["kubectl get pods", "read", null, "etcd"],
    [`k get po ${pod}`, "read", `pod/${pod}`, "etcd"],
    ["kubectl -n default get pods", "read", null, "etcd"],
    ["kubectl describe deploy/bakery-web", "read", "deployment/bakery-web", "etcd"],
    ["kubectl describe node worker-1", "read", "node/worker-1", "etcd"],
    [`kubectl logs ${pod}`, "read", `pod/${pod}`, "kubelet"],
    ["kubectl logs deployment/bakery-web", "read", "deployment/bakery-web", "kubelet"],
    ["kubectl version", "read", null, "none"],
    ["kubectl rollout status deployment/bakery-web", "read", "deployment/bakery-web", "etcd"],
    ["kubectl edit deployment bakery-web", "read", "deployment/bakery-web", "etcd"],
    ["kubectl scale --replicas=3 deploy/bakery-web", "write", "deployment/bakery-web", "etcd"],
    ["k set image deployment/bakery-web web=bakery-web:1.4", "write", "deployment/bakery-web", "etcd"],
    ["kubectl rollout restart deployment/bakery-web", "write", "deployment/bakery-web", "etcd"],
    ["kubectl cordon worker-1", "write", "node/worker-1", "etcd"],
    ["kubectl uncordon worker-1", "write", "node/worker-1", "etcd"],
    [`kubectl patch svc bakery-svc -p '{"spec":{"selector":{"app":"bakery-web"}}}'`, "write", "service/bakery-svc", "etcd"],
    [`kubectl delete pod ${c.pods.find((p) => p.owner === "bakery-web" && p.name !== pod)!.name}`, "write", "pod/", "etcd"],
    // rejected by the api-server
    ["kubectl describe pod nope", "rejected", "pod/nope", "etcd"],
    ["kubectl get widgets", "rejected", null, "etcd"],
    ["kubectl scale deployment/nope --replicas=2", "rejected", "deployment/nope", "etcd"],
    ["kubectl top pods", "rejected", null, "etcd"],
    ["kubectl -n kube-system describe pod x", "rejected", "pod/x", "etcd"],
    ["kubectl set image deployment/bakery-web nope=x:1", "rejected", "deployment/bakery-web", "etcd"],
    // refused by kubectl itself: never sent
    ["kubectl scale deployment/bakery-web", "invalid", "deployment/bakery-web", "etcd"],
    ["kubectl scale deployment/bakery-web --replicas=99", "invalid", "deployment/bakery-web", "etcd"],
    ["kubectl frobnicate", "invalid", null, "etcd"],
    ["kubectl apply -f nope.yaml", "invalid", null, "none"],
    ["ls -la", "invalid", null, "none"],
  ];
  let ok = true;
  for (const [raw, cls, target, via] of cases) {
    const { cmd } = drive(c, raw);
    const t = cmd.target ? `${cmd.target.kind}/${cmd.target.name}` : null;
    const targetOk = target === null ? t === null : target.endsWith("/") ? t?.startsWith(target) : t === target;
    ok = check(cmd.cls === cls, `classifyCommand("${raw}") = ${cmd.cls}, expected ${cls}`) && ok;
    ok = check(!!targetOk, `classifyCommand("${raw}") target = ${t}, expected ${target}`) && ok;
    if (cls === "read") ok = check(cmd.via === via, `classifyCommand("${raw}") via = ${cmd.via}, expected ${via}`) && ok;
  }
  // `apply -f` only opens the review editor here; the write is drawn on Apply.
  const apply = drive(level1.buildCluster(), "kubectl apply -f blueprint.yaml", { "blueprint.yaml": "kind: ConfigMap" });
  ok = check(apply.cmd.cls === "local", `apply -f (editor) is local, got ${apply.cmd.cls}`) && ok;
  ok = check(classifyCommand("kubectl get pods", false).cls === "rejected", "a failed command without output counts as server-side") && ok;
  ok = check(classifyCommand("kubectl  get   pods ", true).label === "get pods", "the label drops the kubectl prefix and extra spaces") && ok;
  if (ok) pass(`classifyCommand: ${cases.length} real commands (read / write / rejected / invalid / local, aliases, -n, flags anywhere)`);
}

/* ------------------------------------------------------------------ */
/* 2. Every event the engine can emit has a meaning                    */
/* ------------------------------------------------------------------ */
{
  const seen = new Map<EventKind, string>();
  const unknown = new Set<string>();
  const record = (events: ClusterEvent[]) => {
    for (const e of events) {
      const a = classifyEvent(e);
      if (a.kind === "other") unknown.add(`${e.object} ${e.message}`);
      else if (!seen.has(a.kind)) seen.set(a.kind, e.message);
      check(a.object !== null, `event object parses: ${e.object}`);
    }
  };
  // Every mission, its scripted incidents included.
  for (const level of LEVELS) {
    const c = level.buildCluster();
    const fired = new Set<number>();
    const all: ClusterEvent[] = [];
    for (let t = 0; t < 160; t++) {
      const before = new Set(c.events);
      engineTick(c);
      level.events.forEach((ev, i) => {
        if (!fired.has(i) && eventDue(ev, c.tick, {})) {
          fired.add(i);
          ev.mutate?.(c);
        }
      });
      all.push(...c.events.filter((e) => !before.has(e)));
    }
    record(all);
  }
  // Commands and YAML applies emit the rest.
  const c = level1.buildCluster();
  const all: ClusterEvent[] = [];
  const grab = (fn: () => void) => {
    const before = new Set(c.events);
    fn();
    all.push(...c.events.filter((e) => !before.has(e)));
  };
  grab(() => runKubectl(c, "kubectl scale deployment/bakery-web --replicas=3"));
  grab(() => runKubectl(c, "kubectl cordon worker-1"));
  grab(() => runKubectl(c, "kubectl uncordon worker-1"));
  grab(() => runKubectl(c, "kubectl drain worker-2"));
  grab(() => runKubectl(c, `kubectl patch service bakery-svc -p '{"spec":{"selector":{"app":"bakery-web"}}}'`));
  const cm = "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: probe-config\ndata:\n  KEY: one\n";
  grab(() => applyYaml(c, cm));
  grab(() => applyYaml(c, cm.replace("one", "two")));
  // A required ConfigMap that doesn't exist (CKAD missions get here by applying YAML).
  const web = c.deployments.find((d) => d.name === "bakery-web")!;
  web.configRef = { name: "no-such-config", key: "MODE" };
  grab(() => runKubectl(c, "kubectl rollout restart deployment/bakery-web"));
  for (let i = 0; i < 12; i++) grab(() => engineTick(c));
  record(all);

  const expected: EventKind[] = [
    "pod-created", "scheduled", "failed-scheduling", "pull-failed", "config-failed", "backoff", "probe-failed",
    "probe-passed", "stopping", "evicted", "rollout", "scaled", "applied", "node-down", "node-up", "cordoned",
    "uncordoned", "drained", "selector-changed",
  ];
  const missing = expected.filter((k) => !seen.has(k));
  let ok = check(unknown.size === 0, `engine messages without a meaning: ${[...unknown].slice(0, 4).join(" | ")}`);
  ok = check(missing.length === 0, `event kinds never produced by the simulator (dead rules?): ${missing.join(", ")}`) && ok;
  const fallback = classifyEvent({ tick: 1, type: "Normal", object: "deployment/x", message: "Something brand new" });
  ok = check(fallback.kind === "other" && fallback.object?.name === "x", "an unknown message falls back to a soft highlight") && ok;
  const parsed = classifyEvent({ tick: 1, type: "Normal", object: "deployment/web", message: "Scaled to 4 replicas" });
  ok = check(parsed.count === 4, "Scaled to N carries N") && ok;
  const applied = classifyEvent({ tick: 1, type: "Normal", object: "service/s", message: "Configured via apply" });
  ok = check(applied.detail === "configured", "apply events say created/configured") && ok;
  if (ok) pass(`classifyEvent: all ${expected.length} event kinds seen in real runs, none unclassified`);
}

/* ------------------------------------------------------------------ */
/* 3. Effects: routes, timing and coalescing                           */
/* ------------------------------------------------------------------ */
const fakeLookup = (over: Partial<Lookup> = {}): Lookup => ({
  podNode: () => "worker-1",
  podOwner: () => "web",
  firstPodOf: () => "web-a",
  podsOf: () => ["web-a", "web-b"],
  podsOnNode: () => ["web-a", "web-b", "db-a"],
  notReadyNodes: () => [],
  nodeReady: () => true,
  previousImageOf: () => "web:1.0",
  ...over,
});
const ev = (kind: EventKind, object: string, detail: string | null = null, count: number | null = null): EventActivity => {
  const [k, name] = object.split("/");
  return { kind, object: { kind: k as never, name }, warning: false, detail, count };
};
const only = <T extends EffectSpec["type"]>(specs: EffectSpec[], type: T) => specs.filter((s): s is Extract<EffectSpec, { type: T }> => s.type === type);
{
  let ok = true;
  const none = { commands: [], events: [], incidents: [], applied: false };
  const read = planEffects({ ...none, commands: [classifyCommand("kubectl get pods", true)] }, fakeLookup());
  const readPacket = only(read, "packet")[0];
  ok = check(readPacket?.legs.length === 4 && readPacket.legs[1].path.kind === "etcd", "a read rides kubectl → api → etcd → api → kubectl") && ok;
  ok = check(readPacket.legs.every((l) => l.tone === "sky"), "reads are sky all the way") && ok;

  const logs = planEffects({ ...none, commands: [classifyCommand("kubectl logs web-a", true)] }, fakeLookup({ podNode: () => "worker-2" }));
  const legs = only(logs, "packet")[0].legs;
  ok = check(legs[1].path.kind === "heartbeat" && (legs[1].path as { node: string }).node === "worker-2" && legs[1].reverse, "logs are proxied to the kubelet on the pod's node") && ok;
  ok = check(only(logs, "focus").some((f) => f.target.name === "web-a" && f.mark === "📜"), "logs highlight the pod they read") && ok;

  const write = planEffects(
    { ...none, commands: [classifyCommand("kubectl scale deployment/web --replicas=4", true)], events: [ev("scaled", "deployment/web", null, 4)] },
    fakeLookup()
  );
  const wLegs = only(write, "packet")[0].legs;
  ok = check(wLegs[1].tone === "amber" && only(write, "organ").some((o) => o.organ === "etcd" && o.mark === "✎"), "a write turns amber into etcd and marks it ✎") && ok;
  const scaled = only(write, "focus").find((f) => f.target.kind === "deployment");
  ok = check(scaled?.mark === "×4" && scaled.delay === WRITE_LANDS_MS, "the cluster reacts only after the write lands in etcd") && ok;

  const rejected = planEffects({ ...none, commands: [classifyCommand("kubectl describe pod nope", false, 'Error from server (NotFound): pods "nope" not found')] }, fakeLookup());
  const rLegs = only(rejected, "packet")[0].legs;
  ok = check(rLegs.length === 2 && rLegs[1].tone === "red" && only(rejected, "organ").some((o) => o.organ === "apiserver" && o.tone === "red"), "a rejected request bounces off the api-server in red") && ok;

  // logs to a NotReady node: the api-server accepts it and goes to that node's kubelet, which never answers.
  const timeout = 'Error from server: Get "https://worker-2:10250/containerLogs/default/web-a/web": dial tcp worker-2:10250: i/o timeout (node worker-2 is NotReady: its kubelet is not responding)';
  const dead = planEffects({ ...none, commands: [classifyCommand("kubectl logs web-a", false, timeout)] }, fakeLookup({ podNode: () => "worker-1" }));
  const dLegs = only(dead, "packet")[0].legs;
  ok = check(
    dLegs.length === 4 && dLegs.slice(1, 3).every((l) => l.path.kind === "heartbeat" && l.path.node === "worker-2") && dLegs[1].reverse && !dLegs[2].reverse,
    "logs to a NotReady node ride out to the node the error names, and back"
  ) && ok;
  ok = check(dLegs.map((l) => l.tone).join(" ") === "sky sky red red", `the packet turns red only on its way back from the node: ${dLegs.map((l) => l.tone).join(" ")}`) && ok;
  ok = check(only(dead, "organ").every((o) => o.organ !== "apiserver" || o.tone === "sky"), "the api-server is not marked red: it did its job") && ok;
  const deadNode = only(dead, "focus").find((f) => f.target.kind === "node");
  ok = check(deadNode?.target.name === "worker-2" && deadNode.tone === "red" && deadNode.mark === "✗ unreachable", "the unreachable node is marked ✗ unreachable") && ok;
  const notFound = classifyCommand("kubectl logs nope", false, 'Error from server (NotFound): pods "nope" not found');
  ok = check(notFound.cls === "rejected" && notFound.unreachable === undefined && only(planEffects({ ...none, commands: [notFound] }, fakeLookup()), "packet")[0].legs.length === 2, "logs for a pod that doesn't exist still bounce off the api-server") && ok;

  const invalid = planEffects({ ...none, commands: [classifyCommand("kubectl scale deployment/web", false, "usage: kubectl scale …")] }, fakeLookup());
  ok = check(only(invalid, "packet").length === 0 && only(invalid, "organ")[0]?.organ === "kubectl", "a client-side error never leaves kubectl") && ok;
  ok = check(planEffects({ ...none, commands: [classifyCommand("kubectl apply -f x.yaml", true)] }, fakeLookup()).length === 0, "opening the review editor draws nothing") && ok;

  // Bursts coalesce.
  const created = Array.from({ length: 8 }, (_, i) => ev("pod-created", "deployment/analytics", `analytics-${i}`));
  const scheduled = [
    ...Array.from({ length: 5 }, (_, i) => ev("scheduled", `pod/analytics-${i}`, "worker-1")),
    ...Array.from({ length: 3 }, (_, i) => ev("scheduled", `pod/analytics-${5 + i}`, "worker-2")),
  ];
  const surge = planEffects({ ...none, events: [...created, ...scheduled] }, fakeLookup());
  const ctrl = only(surge, "organ").filter((o) => o.organ === "controllers");
  ok = check(ctrl.length === 1 && ctrl[0].mark === "+8", "8 pods created = one controller-manager pulse with +8") && ok;
  const beams = only(surge, "beam");
  ok = check(beams.length === 2 && beams.some((b) => b.node === "worker-1" && b.mark === "×5") && beams.some((b) => b.node === "worker-2" && b.mark === "×3"), "8 pods scheduled = one beam per node (×5, ×3)") && ok;

  const passed = Array.from({ length: 12 }, (_, i) => ev("probe-passed", `pod/p-${i}`));
  const pings = only(planEffects({ ...none, events: [...passed, ev("backoff", "pod/crashy")] }, fakeLookup()), "focus");
  ok = check(pings.length === 8 && pings[0].target.name === "crashy", "pod pings are capped at 8, worst news first") && ok;

  const drain = planEffects(
    {
      ...none,
      commands: [classifyCommand("kubectl drain worker-1", true)],
      events: [ev("stopping", "pod/web-a"), ev("stopping", "pod/web-b"), ev("drained", "node/worker-1", null, 2)],
    },
    fakeLookup()
  );
  ok = check(only(drain, "wave").length === 1 && only(drain, "wave")[0].pods.length === 3, "a drain is one wave over the node's pods") && ok;
  ok = check(!only(drain, "focus").some((f) => f.target.kind === "pod"), "pods in a wave get no separate pings") && ok;

  const rollout = planEffects({ ...none, events: [ev("rollout", "deployment/web", "web:2.0")] }, fakeLookup());
  const tag = only(rollout, "tag")[0];
  ok = check(tag?.from === "web:1.0" && tag.to === "web:2.0", "a rollout flips the row's image tag from the previous image") && ok;
  const restart = planEffects(
    { ...none, commands: [classifyCommand("kubectl rollout restart deployment/web", true)], events: [ev("rollout", "deployment/web", "web:2.0")] },
    fakeLookup()
  );
  ok = check(only(restart, "tag")[0]?.from === "web:2.0", "rollout restart keeps the image: no flip") && ok;

  const incident = planEffects({ ...none, events: [ev("node-down", "node/worker-2")], incidents: ["🚨 PAGER"] }, fakeLookup());
  const chip = only(incident, "incident")[0];
  ok = check(chip?.title === "🚨 PAGER" && chip.target?.name === "worker-2", "an incident chip lands on the node it hit") && ok;
  const quiet = planEffects({ ...none, incidents: ["📯 Town Crier"] }, fakeLookup());
  ok = check(only(quiet, "incident")[0]?.target === null, "an incident with no visible target still gets its chip") && ok;

  const applied = planEffects({ ...none, applied: true, events: [ev("applied", "service/web-svc", "created")] }, fakeLookup());
  ok = check(only(applied, "packet").length === 1 && only(applied, "draw")[0]?.delay === WRITE_LANDS_MS, "an editor apply sends a write, then draws the object in") && ok;

  // controller-manager removes pods too (scale-down, rollouts); kubectl delete and drain don't go through it.
  const ctrlOf = (specs: EffectSpec[]) => only(specs, "organ").filter((o) => o.organ === "controllers");
  const scaleDown = ctrlOf(planEffects({ ...none, events: [ev("stopping", "pod/web-a")] }, fakeLookup()));
  ok = check(scaleDown.length === 1 && scaleDown[0].mark === "−1", "a scale-down (a tick stopping pods) pulses the controller-manager with −1") && ok;
  const recreate = ctrlOf(
    planEffects(
      {
        ...none,
        commands: [classifyCommand("kubectl set image deployment/web web=web:2.0", true)],
        events: [ev("stopping", "pod/web-a"), ev("stopping", "pod/web-b"), ev("rollout", "deployment/web", "web:2.0")],
      },
      fakeLookup()
    )
  );
  ok = check(recreate.length === 1 && recreate[0].mark === "−2" && recreate[0].delay === WRITE_LANDS_MS, "a rollout's controller stops the old pods after the write lands") && ok;
  const deleted = ctrlOf(planEffects({ ...none, commands: [classifyCommand("kubectl delete pod web-a", true)], events: [ev("stopping", "pod/web-a")] }, fakeLookup()));
  ok = check(deleted.length === 0, "kubectl delete pod is not a controller's doing") && ok;
  const both = ctrlOf(planEffects({ ...none, events: [ev("pod-created", "deployment/db", "db-b"), ev("stopping", "pod/web-a")] }, fakeLookup()));
  ok = check(both.length === 1 && both[0].mark === "+1 −1", "created and removed in one tick share one pulse") && ok;

  // A write still on its way to etcd holds the next tick's reaction.
  const early = planEffects({ ...none, events: [...created, ...scheduled], reactAfter: 600 }, fakeLookup());
  ok = check(ctrlOf(early)[0]?.delay === 600 && only(early, "beam").every((b) => b.delay === 720), "a reaction that arrives before the write lands waits for it") && ok;
  ok = check(reactionDelay({ commands: [classifyCommand("kubectl scale deployment/web --replicas=2", true)], applied: false, reactAfter: 300 }) === WRITE_LANDS_MS, "a write batch always waits for its own write") && ok;
  ok = check(reactionDelay({ commands: [], applied: false }) === 0, "with no write in flight the cluster reacts at once") && ok;

  // The cap never cuts in-flight effects and always admits commands and incidents.
  const many: EffectSpec[] = [...surge, ...read, ...incident];
  ok = check(admitEffects(0, many, 24).length === Math.min(24, many.length), "admission fills free slots") && ok;
  const full = admitEffects(24, many, 24);
  ok = check(full.length > 0 && full.every((s) => s.type === "packet" || s.type === "incident"), "at the cap only packets and incidents get through") && ok;
  if (ok) pass("planEffects: routes, write-then-react timing, coalesced bursts, capped pings, incidents, admission");
}

/* ------------------------------------------------------------------ */
/* 4. The command trace lights hops only when the cluster proves them  */
/* ------------------------------------------------------------------ */
function traceRun(cluster: Cluster, raw: string, ticks: number, files: Record<string, string> = {}): Trace {
  const { cmd, events } = drive(cluster, raw, files);
  const lookup = clusterLookup(cluster);
  let t = startTrace(1, cmd, lookup);
  t = advanceTrace(t, events, lookup, cmd.cls === "write" ? WRITE_LANDS_MS : 0);
  for (let i = 0; i < ticks; i++) t = advanceTrace(t, tickEvents(cluster), clusterLookup(cluster));
  return t;
}
const keys = (t: Trace) => t.hops.map((h) => h.key).join(" › ");
const labelOf = (t: Trace, key: string) => t.hops.find((h) => h.key === key)?.label ?? "";
{
  let ok = true;
  // CKA 1's fix: roll back, then scale up.
  const c = level1.buildCluster();
  // Causal order: the controller stops the old pods (Recreate), then creates
  // new ones; the kubelet that STARTS them can't come before the controller
  // that created them or the scheduler that placed them.
  const undo = traceRun(c, "kubectl rollout undo deployment/bakery-web", 15);
  ok = check(keys(undo) === "api › etcd › ctrl › stop › sched › kubelet", `rollout undo trace: ${keys(undo)}`) && ok;
  ok = check(/✓$/.test(labelOf(undo, "kubelet")), `the kubelet hop turns ✓ once the new pods are Ready: ${labelOf(undo, "kubelet")}`) && ok;
  ok = check(/stopping$/.test(labelOf(undo, "stop")), `stopping the old pods is its own hop: ${labelOf(undo, "stop")}`) && ok;
  const scale = traceRun(c, "kubectl scale deployment/bakery-web --replicas=3", 15);
  ok = check(keys(scale) === "api › etcd › ctrl › sched › kubelet", `scale trace: ${keys(scale)}`) && ok;
  // Scaling down: the ReplicaSet controller picks the pod; its kubelet stops it.
  const down = traceRun(c, "kubectl scale deployment/bakery-web --replicas=1", 6);
  ok = check(keys(down) === "api › etcd › ctrl › stop", `scale-down credits the controller-manager: ${keys(down)}`) && ok;
  // Deleting a pod: the api-server marks it, its kubelet stops it, then its
  // controller notices a replica is missing and replaces it.
  const victim = c.pods.find((p) => p.owner === "bakery-web" && p.phase === "Running")!;
  const del = traceRun(c, `kubectl delete pod ${victim.name}`, 12);
  ok = check(keys(del) === "api › etcd › stop › ctrl › sched › kubelet", `delete pod trace: ${keys(del)}`) && ok;
  ok = check(labelOf(del, "stop") === `kubelet@${victim.nodeName} stopping`, `the deleted pod's own kubelet stops it: ${labelOf(del, "stop")}`) && ok;
  // A live drain: kubelet stops, then the controller replaces the pods elsewhere.
  const live = level1.buildCluster();
  runKubectl(live, "kubectl set image deployment/bakery-web web=bakery-web:1.4");
  for (let i = 0; i < 8; i++) engineTick(live);
  const liveDrain = traceRun(live, "kubectl drain worker-1", 12);
  ok = check(keys(liveDrain) === "api › etcd › stop › ctrl › sched › kubelet", `drain trace: ${keys(liveDrain)}`) && ok;
  // A write takes no credit for what its Deployment's older pods were already doing.
  const busy = traceRun(level1.buildCluster(), "kubectl scale deployment/bakery-web --replicas=2", 20);
  ok = check(keys(busy) === "api › etcd", `crash loops that predate the command are not part of its trace: ${keys(busy)}`) && ok;

  // A bad image: the kubelet reports the failed pull.
  const bad = traceRun(level1.buildCluster(), "kubectl set image deployment/bakery-web web=bakery-web:9.9", 12);
  ok = check(labelOf(bad, "kubelet").endsWith("✗ pull") && bad.hops.find((h) => h.key === "kubelet")?.tone === "red", `bad image trace ends in a red pull failure: ${labelOf(bad, "kubelet")}`) && ok;

  // Writes with no follow-up stay at etcd; reads never grow.
  ok = check(keys(traceRun(level1.buildCluster(), "kubectl cordon worker-1", 6)) === "api › etcd", "cordon trace stops at etcd") && ok;
  ok = check(keys(traceRun(level1.buildCluster(), "kubectl get pods", 6)) === "api › etcd", "a read trace is api › etcd") && ok;
  const c2 = level1.buildCluster();
  const pod = c2.pods.find((p) => p.owner === "bakery-web")!;
  ok = check(labelOf(traceRun(c2, `kubectl logs ${pod.name}`, 0), "kubelet") === `kubelet@${pod.nodeName}`, "a logs trace names the pod's kubelet") && ok;
  const inv = traceRun(level1.buildCluster(), "kubectl scale deployment/bakery-web", 3);
  ok = check(inv.hops.length === 1 && inv.hops[0].tone === "red" && /never sent/.test(inv.hops[0].label), "a client-side error's trace says it was never sent") && ok;
  const rej = traceRun(level1.buildCluster(), "kubectl describe pod nope", 3);
  ok = check(keys(rej) === "api" && rej.hops[0].tone === "red", "a rejected request's trace stops red at the api-server") && ok;

  // Draining a dead node: its kubelet is silent, so it gets no credit.
  const blackout = bySlug("blackout-at-midnight").buildCluster();
  for (let i = 0; i < 3; i++) engineTick(blackout);
  failNode(blackout, "worker-2");
  for (let i = 0; i < 5; i++) engineTick(blackout);
  const drained = traceRun(blackout, "kubectl drain worker-2", 12);
  ok = check(!drained.hops.some((h) => h.label.includes("worker-2")), `a NotReady node's kubelet is never credited: ${drained.hops.map((h) => h.label).join(" › ")}`) && ok;
  ok = check(drained.hops.some((h) => h.key === "ctrl") && drained.hops.some((h) => h.key === "sched"), "drained pods are recreated and rescheduled elsewhere") && ok;

  // Logs from a dead node (CKA 3): the api-server accepts the request and
  // goes to the node's kubelet, which never answers. The console's error
  // names that node, so the trace does too.
  const dark = bySlug("blackout-at-midnight").buildCluster();
  for (let i = 0; i < 8; i++) engineTick(dark);
  failNode(dark, "worker-2");
  const stranded = dark.pods.find((p) => p.nodeName === "worker-2" && p.owner === "water-plant")!;
  const darkRun = drive(dark, `kubectl logs ${stranded.name}`);
  ok = check(!darkRun.res.ok && /i\/o timeout/.test(darkRun.res.output), `kubectl logs to a NotReady node times out: ${darkRun.res.output}`) && ok;
  ok = check(darkRun.cmd.cls === "rejected" && darkRun.cmd.via === "kubelet" && darkRun.cmd.unreachable === "worker-2", `the timeout keeps the node it names: ${darkRun.cmd.unreachable}`) && ok;
  const darkLogs = startTrace(1, darkRun.cmd, clusterLookup(dark));
  const hopsText = (t: Trace) => t.hops.map((h) => h.label).join(" › ");
  ok = check(hopsText(darkLogs) === "api-server › kubelet@worker-2 ✗ unreachable", `logs to a NotReady node fail at its kubelet: ${hopsText(darkLogs)}`) && ok;
  ok = check(darkLogs.hops.map((h) => h.tone).join(" ") === "sky red", "the api-server hop is sky, the kubelet hop red") && ok;
  const darkFx = only(planEffects({ commands: [darkRun.cmd], events: darkRun.events, incidents: [], applied: false }, clusterLookup(dark)), "packet")[0].legs;
  ok = check(darkFx.some((l) => l.path.kind === "heartbeat" && l.path.node === "worker-2"), "the packet's legs reach worker-2") && ok;
  const viaDeploy = traceRun(dark, "kubectl logs deployment/water-plant", 0);
  const read = dark.pods.find((p) => p.name === clusterLookup(dark).firstPodOf("water-plant"));
  ok = check(viaDeploy.cls === "read" && !!read && labelOf(viaDeploy, "kubelet") === `kubelet@${read.nodeName}` && read.nodeName !== "worker-2", `logs deployment/<name> is traced to the live pod it reads: ${labelOf(viaDeploy, "kubelet")}`) && ok;
  // Every pod of the Deployment on a NotReady node: the trace names the node of the pod kubectl picked.
  failNode(dark, "worker-1");
  const picked = dark.pods.find((p) => p.name === clusterLookup(dark).firstPodOf("water-plant"))!;
  const allDark = drive(dark, "kubectl logs deployment/water-plant");
  const allDarkTrace = startTrace(1, allDark.cmd, clusterLookup(dark));
  ok = check(
    allDark.res.output.includes(`dial tcp ${picked.nodeName}:10250`) && hopsText(allDarkTrace) === `api-server › kubelet@${picked.nodeName} ✗ unreachable`,
    `logs deployment/<name> with every pod's node NotReady names the picked pod's node: ${hopsText(allDarkTrace)}`
  ) && ok;
  const missing = traceRun(dark, "kubectl logs no-such-pod", 0);
  ok = check(hopsText(missing) === "api-server ✗" && missing.hops[0].tone === "red", `logs for a pod that doesn't exist still end at the api-server: ${hopsText(missing)}`) && ok;
  // The node comes back: logs are a normal read again.
  recoverNode(dark, "worker-2");
  const back = traceRun(dark, `kubectl logs ${stranded.name}`, 0);
  ok = check(back.cls === "read" && hopsText(back) === "api-server › kubelet@worker-2", `after the node recovers, logs are a read again: ${hopsText(back)}`) && ok;

  // YAML apply through the editor.
  const ckad = LEVELS.find((l) => Object.keys(l.files ?? {}).length > 0 && l.buildCluster().deployments.length === 0);
  if (ckad) {
    const cl = ckad.buildCluster();
    const svc = "apiVersion: v1\nkind: Service\nmetadata:\n  name: probe-svc\nspec:\n  selector:\n    app: probe\n  ports:\n    - port: 80\n      targetPort: 8080\n";
    const before = new Set(cl.events);
    applyYaml(cl, svc);
    const evs = cl.events.filter((e) => !before.has(e)).map(classifyEvent);
    const t = startApplyTrace(1, "apply -f probe.yaml", evs);
    ok = check(t.cls === "write" && keys(t) === "api › etcd", "an editor apply's trace is a write to etcd") && ok;
  }
  if (ok) pass("trace: causal order (rollout, scale up/down, delete, drain), bad image, cordon, reads, logs, client/server errors, dead-node drain, logs to a dead node, YAML apply");
}

if (failures > 0) {
  console.log(`\n${failures} BLUEPRINT ACTIVITY CHECK(S) FAILED`);
  process.exit(1);
}
console.log("\nALL BLUEPRINT ACTIVITY CHECKS PASSED");
