/**
 * Blueprint diagram suite — run with `npm test` (after the mission suite).
 *
 * The Blueprint's model and layout are pure functions, so they are checked
 * headlessly against every mission's real cluster: its initial state (what a
 * player sees behind the intro story) and later states after the engine and
 * the scripted incidents have run. Plus hand-built clusters for each failure
 * the diagram must show, and the truthfulness rule: no hidden simulator fact
 * may appear before kubectl itself would reveal it.
 */
import { emptyCluster, FAILED_SCHEDULING_AFTER, failNode, makeDeployment, makeNode, tick as engineTick } from "../src/lib/k8s/engine";
import { runKubectl } from "../src/lib/k8s/kubectl";
import type { Cluster } from "../src/lib/k8s/types";
import { LEVELS } from "../src/lib/levels";
import { eventDue } from "../src/lib/levels/helpers";
import { contains, overlaps, type Rect } from "../src/lib/diagram/geometry";
import { fitStage, HEX_R, layoutBlueprint, layoutMode, MIN_FIT, type BlueprintLayout } from "../src/lib/diagram/layout";
import { assignMonograms, buildBlueprintModel, describeModel, type BlueprintModel } from "../src/lib/diagram/model";
import { classifyCommand, clusterLookup, startTrace } from "../src/lib/diagram/activity";
import { kubectlTraceText } from "../src/components/diagram/svgText";
import { parseViewCommand } from "../src/store/viewStore";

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

const WIDTHS = [1400, 1040, 1000, 820, 640, 520, 380];
const HUD = 64;

/* ------------------------------------------------------------------ */
/* Layout invariants                                                   */
/* ------------------------------------------------------------------ */

function blocks(l: BlueprintLayout): { name: string; r: Rect }[] {
  return [
    { name: "registry", r: l.registry },
    { name: "kubectl", r: l.kubectl },
    { name: "control plane", r: l.controlPlane },
    { name: "queue", r: l.queue },
    { name: "workloads", r: l.workloads },
    { name: "configs", r: l.configs },
    { name: "traffic", r: l.traffic },
    ...l.services.map((s) => ({ name: `service ${s.name}`, r: s as Rect })),
    ...l.nodes.map((n) => ({ name: `node ${n.name}`, r: n as Rect })),
    ...(l.ticker ? [{ name: "ticker", r: l.ticker }] : []),
    { name: "legend", r: l.legend },
  ];
}

/** Returns a list of broken invariants (empty = all good). */
function layoutProblems(cluster: Cluster, m: BlueprintModel, l: BlueprintLayout): string[] {
  const out: string[] = [];
  const canvas: Rect = { x: 0, y: 0, w: l.width, h: l.height };
  const bs = blocks(l);
  for (const b of bs) {
    if (!contains(canvas, b.r)) out.push(`${b.name} outside the canvas`);
    if (b.r.y < HUD) out.push(`${b.name} under the HUD`);
  }
  for (let i = 0; i < bs.length; i++)
    for (let j = i + 1; j < bs.length; j++)
      if (overlaps(bs[i].r, bs[j].r)) out.push(`${bs[i].name} overlaps ${bs[j].name}`);

  // Every pod is placed exactly once, in the right place.
  const placed = Object.keys(l.pods);
  if (placed.length !== cluster.pods.length) out.push(`${placed.length} pods placed, cluster has ${cluster.pods.length}`);
  const seen = new Set<string>();
  for (const p of cluster.pods) {
    const pos = l.pods[p.uid];
    if (!pos) {
      out.push(`pod ${p.name} not placed`);
      continue;
    }
    const box: Rect = { x: pos.x - HEX_R, y: pos.y - HEX_R, w: HEX_R * 2, h: HEX_R * 2 };
    if (p.nodeName) {
      const node = l.nodes.find((n) => n.name === p.nodeName);
      if (pos.where !== "node") out.push(`pod ${p.name} on ${p.nodeName} drawn in the queue`);
      else if (!node || !contains(node, box)) out.push(`pod ${p.name} not inside its node card ${p.nodeName}`);
      const k = `${Math.round(pos.x)},${Math.round(pos.y)}`;
      if (seen.has(k)) out.push(`pod ${p.name} stacked on another pod`);
      seen.add(k);
    } else {
      if (pos.where !== "queue") out.push(`unscheduled pod ${p.name} not in the queue`);
      else if (!pos.hidden && !contains(l.queue, box)) out.push(`queued pod ${p.name} outside the queue panel`);
    }
  }

  // Every object has its box/row, inside its panel.
  if (l.services.length !== m.services.length) out.push("a Service has no pill");
  if (l.nodes.length !== m.workers.length) out.push("a worker has no card");
  if (l.workloads.rows.length !== m.deployments.length) out.push("a Deployment has no row");
  if (l.configs.rows.length !== m.configs.length) out.push("a ConfigMap/Secret has no row");
  for (const r of l.workloads.rows) if (!contains(l.workloads, r)) out.push(`workload row ${r.key} spills out`);
  for (const r of l.configs.rows) if (!contains(l.configs, r)) out.push(`config row ${r.key} spills out`);

  // Wires reference real objects.
  for (const w of l.wires.selectors) {
    if (!cluster.services.some((s) => s.name === w.service)) out.push(`wire ${w.id} from unknown service`);
    const uid = w.id.split(":")[1];
    if (w.state !== "dead" && !cluster.pods.some((p) => p.uid === uid)) out.push(`wire ${w.id} to unknown pod`);
  }
  if (/NaN|undefined/.test(JSON.stringify(l))) out.push("NaN/undefined in the layout");
  return out;
}

function checkLayouts(cluster: Cluster, label: string): boolean {
  const m = buildBlueprintModel(cluster);
  let ok = true;
  for (const width of WIDTHS) for (const height of [undefined, 1100]) {
    const l = layoutBlueprint(m, { width, topInset: HUD, height });
    const problems = layoutProblems(cluster, m, l);
    if (problems.length) {
      ok = check(false, `${label} @${width}x${height ?? "auto"} (${l.mode}): ${problems.slice(0, 4).join("; ")}`) && ok;
    }
    const again = layoutBlueprint(buildBlueprintModel(cluster), { width, topInset: HUD, height });
    if (JSON.stringify(again) !== JSON.stringify(l)) ok = check(false, `${label} @${width}px: layout is not deterministic`) && ok;
    if (height && l.height > height && layoutBlueprint(m, { width, topInset: HUD }).height <= height)
      ok = check(false, `${label} @${width}x${height}: stretching overflowed the container`) && ok;
  }
  if (!describeModel(m).startsWith("Cluster blueprint:")) ok = check(false, `${label}: no aria summary`) && ok;
  return ok;
}

/** Advance a mission like gameStore.stepTick does (engine, then scripted events). */
function advance(level: (typeof LEVELS)[number], cluster: Cluster, ticks: number, fired: Set<number>) {
  for (let i = 0; i < ticks; i++) {
    engineTick(cluster);
    level.events.forEach((ev, k) => {
      if (!fired.has(k) && eventDue(ev, cluster.tick, {})) {
        fired.add(k);
        ev.mutate?.(cluster);
      }
    });
  }
}

console.log("— Every mission, initial state and after incidents, at every width —");
for (const level of LEVELS) {
  const cluster = level.buildCluster();
  const fired = new Set<number>();
  let ok = checkLayouts(cluster, `[${level.id}] ${level.slug} initial`);
  for (const t of [6, 40, 120]) {
    advance(level, cluster, t - cluster.tick, fired);
    ok = checkLayouts(cluster, `[${level.id}] ${level.slug} tick ${t}`) && ok;
  }
  if (ok) pass(`[${level.id}] ${level.slug}: layout invariants hold`);
}

/* ------------------------------------------------------------------ */
/* What the diagram must show                                          */
/* ------------------------------------------------------------------ */

function baseCluster(): Cluster {
  const c = emptyCluster();
  c.nodes.push(makeNode("control-plane", { roles: "control-plane" }), makeNode("worker-1"), makeNode("worker-2"));
  c.registry = {
    "web:1.0": { exists: true },
    "api:1.0": { exists: true, listenPort: 9090 },
    "boom:1.0": { exists: true, crashes: true },
  };
  return c;
}
const run = (c: Cluster, n: number) => {
  for (let i = 0; i < n; i++) engineTick(c);
};

console.log("\n— Failure modes —");
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("web", { replicas: 2, image: "web:1.0" }));
  c.services.push({ name: "web-svc", selectorApp: "wbe", port: 80 });
  run(c, 8);
  const m = buildBlueprintModel(c);
  const s = m.services[0];
  const l = layoutBlueprint(m, { width: 1200, topInset: HUD });
  if (
    check(s.selected.length === 0 && s.problem?.text.includes("app=wbe") === true, "selector typo flagged on the Service") &&
    check(l.wires.selectors.some((w) => w.state === "dead"), "selector typo draws a dead-end wire")
  )
    pass("selector typo → no endpoints, dead-end wire");
}
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("api", { replicas: 2, image: "api:1.0" }));
  c.services.push({ name: "api-svc", selectorApp: "api", port: 80, targetPort: 8080 });
  run(c, 8);
  const m = buildBlueprintModel(c);
  const s = m.services[0];
  const l = layoutBlueprint(m, { width: 1200, topInset: HUD });
  if (
    check(s.endpoints.length === 2 && s.serving.length === 0, "port mismatch: endpoints exist, none serving") &&
    check(s.listenPort === 9090, "port mismatch reveals the listen port, as describe service does") &&
    check(l.wires.selectors.filter((w) => w.state === "port").length === 2, "port mismatch draws refused wires")
  )
    pass("targetPort mismatch → endpoints but nothing serving");
}
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("web", { replicas: 1, image: "web:1.0", configRef: { name: "web-config", key: "COLOR" } }));
  run(c, 6);
  const m = buildBlueprintModel(c);
  const d = m.deployments[0];
  const ghost = m.configs.find((x) => x.name === "web-config");
  if (
    check(m.workers.some((w) => w.pods.some((p) => p.phase === "CreateContainerConfigError")), "missing ConfigMap blocks the container") &&
    check(d.refs[0]?.broken === true, "the env reference is marked broken") &&
    check(ghost?.ghost === true, "the missing ConfigMap appears as a ghost card")
  )
    pass("missing ConfigMap (required) → ghost card, broken ref");
}
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("web", { replicas: 1, image: "web:1.0", configRef: { name: "web-config", key: "COLOR", optional: true } }));
  run(c, 4);
  const m = buildBlueprintModel(c);
  if (
    check(!m.configs.some((x) => x.ghost), "an OPTIONAL missing ConfigMap is not revealed (only the app's logs say)") &&
    check(m.deployments[0].refs[0]?.broken === false, "an optional ref is not marked broken")
  )
    pass("truthfulness: optional missing config stays a logs puzzle");
}
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("boom", { replicas: 1, image: "boom:1.0" }));
  const early = buildBlueprintModel(c);
  // Step until the pod is actually backing off (it cycles back to Running).
  for (let i = 0; i < 30 && !c.pods.some((p) => p.phase === "CrashLoopBackOff"); i++) engineTick(c);
  const later = buildBlueprintModel(c);
  const text = (m: BlueprintModel) => JSON.stringify(m.deployments);
  if (
    check(!/crash/i.test(text(early)), "no hint of a crashing image before the pod crashes") &&
    check(/CrashLoopBackOff/.test(text(later)), "CrashLoopBackOff shown once it happens") &&
    check(later.workers.flatMap((w) => w.pods).some((p) => p.restarts > 0), "restart count carried to the pod")
  )
    pass("truthfulness: crash shown only once kubectl would show it");
}
{
  // Issues #50 and #61: first-shift's crash loop. The kubelet restarts the
  // container in place (CrashLoopBackOff → Running), from the image already on the node.
  const c = LEVELS.find((x) => x.slug === "first-shift")!.buildCluster();
  // The tick a crashed container comes back.
  const restarting = () => c.pods.filter((p) => p.owner === "bakery-web" && p.phase === "Running" && p.phaseTicks === 0 && p.restarts > 0);
  for (let i = 0; i < 40 && restarting().length === 0; i++) engineTick(c);
  const m = buildBlueprintModel(c);
  const l = layoutBlueprint(m, { width: 1200, topInset: HUD });
  const pod = restarting()[0];
  const view = m.workers.flatMap((w) => w.pods).find((p) => p.uid === pod?.uid);
  const creating = c.pods.filter((p) => p.phase === "ContainerCreating").length;
  if (
    check(!!pod && creating === 0, "a bakery-web container has just restarted, and no pod is ContainerCreating") &&
    check(view?.reason === `Container restarted (restart ${pod?.restarts})`, `the restarted pod says so (got "${view?.reason}")`) &&
    check(m.registry.pulling === 0 && m.pullingNodes.length === 0, "a restart is not counted as a pull") &&
    check(l.wires.registryBeams.length === 0, "a restart draws no registry beam") &&
    check(!m.reconciling, "a restart does not busy the controllers")
  )
    pass("crash-loop restart → restart count, no pull, no registry beam");
}
{
  const c = baseCluster();
  c.registry["ghost:1.0"] = { exists: false };
  c.deployments.push(makeDeployment("web", { replicas: 1, image: "web:1.0" }), makeDeployment("ghost", { replicas: 1, image: "ghost:1.0" }));
  engineTick(c); // both pods are scheduled and start pulling
  const pulling = buildBlueprintModel(c);
  const web = pulling.workers.flatMap((w) => w.pods).find((p) => p.owner === "web");
  run(c, 4);
  const failed = buildBlueprintModel(c);
  const beams = layoutBlueprint(failed, { width: 1200, topInset: HUD }).wires.registryBeams;
  const ghostNode = c.pods.find((p) => p.owner === "ghost")?.nodeName;
  if (
    check(pulling.registry.pulling === 2 && web?.reason === "Pulling image web:1.0", "a brand-new pod still counts as pulling") &&
    check(c.pods.find((p) => p.owner === "ghost")?.phase === "ImagePullBackOff", "an image that doesn't exist fails to pull") &&
    check(failed.pullFailedNodes.includes(ghostNode ?? "?"), "the failed pull is on its node") &&
    check(beams.some((b) => b.node === ghostNode && b.failed), "the failed pull draws the red registry beam")
  )
    pass("first start → pull; missing image → ImagePullBackOff, red registry beam");
}
{
  const c = baseCluster();
  c.deployments.push(makeDeployment("web", { replicas: 4, image: "web:1.0" }));
  run(c, 8);
  failNode(c, "worker-1");
  run(c, 10);
  const w1 = buildBlueprintModel(c).workers.find((w) => w.name === "worker-1")!;
  if (
    check(!w1.ready && w1.silentFor === 10, "NotReady node knows how long its kubelet has been silent") &&
    check(w1.evictIn === 35, "eviction countdown uses the engine's EVICT_AFTER") &&
    check(w1.pods.every((p) => p.phase === "Unknown"), "its pods go Unknown")
  )
    pass("node failure → silent kubelet, eviction countdown, Unknown pods");
}
{
  const c = baseCluster();
  c.nodes[1].cpuCapacity = 500;
  c.nodes[2].cpuCapacity = 500;
  c.deployments.push(makeDeployment("web", { replicas: 6, image: "web:1.0", cpuPerPod: 250 }));
  run(c, 6);
  const m = buildBlueprintModel(c);
  const l = layoutBlueprint(m, { width: 1200, topInset: HUD });
  if (
    check(m.pending.length === 2, "two pods cannot fit and wait in the queue") &&
    check(m.pending.every((p) => p.reason?.startsWith("FailedScheduling")), "queued pods carry the scheduler's reason") &&
    check(m.deployments[0].issues.some((i) => i.text === "Pending: no node has room"), "a capacity crunch says no node has room") &&
    check(m.workers.every((w) => w.pressure === "cpu"), "full nodes are flagged as CPU-bound") &&
    check(m.pending.every((p) => l.pods[p.uid]?.where === "queue"), "queued pods are drawn in the queue")
  )
    pass("capacity crunch → scheduling queue with reasons, hot CPU meters");
}
{
  // Issue #49's steps: first-shift, both workers cordoned, scale up.
  const level = LEVELS.find((x) => x.slug === "first-shift")!;
  const c = level.buildCluster();
  for (const cmd of ["kubectl cordon worker-1", "kubectl cordon worker-2", "kubectl scale deployment/bakery-web --replicas=4"]) runKubectl(c, cmd);
  run(c, FAILED_SCHEDULING_AFTER + 1);
  const m = buildBlueprintModel(c);
  const row = m.deployments.find((d) => d.name === "bakery-web")!;
  const pending = row.issues.find((i) => i.text.startsWith("Pending"))?.text ?? "";
  if (
    check(m.pending.length === 2, "the two new replicas wait in the queue") &&
    check(m.pending.every((p) => p.reason?.includes("2 node(s) were unschedulable") === true), "the console blames cordoning") &&
    check(/cordoned/.test(pending) && !/room/.test(pending), `the row blames cordoning too, not room (got "${pending}")`) &&
    check(m.workers.every((w) => w.pressure === null), "cordoned nodes are never flagged as full")
  )
    pass("both workers cordoned → the row says cordoned, not room");
}
{
  // One worker dead, the other too small for every replica.
  const c = baseCluster();
  c.nodes[1].cpuCapacity = 500;
  failNode(c, "worker-2");
  c.deployments.push(makeDeployment("web", { replicas: 3, image: "web:1.0", cpuPerPod: 250 }));
  run(c, 6);
  const m = buildBlueprintModel(c);
  const text = m.deployments[0].issues.find((i) => i.text.startsWith("Pending"))?.text;
  const w1 = m.workers.find((w) => w.name === "worker-1")!;
  const w2 = m.workers.find((w) => w.name === "worker-2")!;
  if (
    check(m.pending.length === 1, "one replica cannot be placed") &&
    check(/1 Insufficient cpu.*unreachable/.test(m.pending[0].reason ?? ""), "the console names both reasons") &&
    check(text === "Pending: 1 NotReady, 1 full", `the row names both reasons too (got "${text}")`) &&
    check(w1.pressure === "cpu" && w2.pressure === null, "only the live, full node is flagged as full")
  )
    pass("NotReady node + no room elsewhere → the row names both");
}
{
  const c = baseCluster();
  failNode(c, "worker-1");
  failNode(c, "worker-2");
  c.deployments.push(makeDeployment("web", { replicas: 1, image: "web:1.0" }));
  run(c, FAILED_SCHEDULING_AFTER - 1);
  const early = buildBlueprintModel(c);
  run(c, 4);
  const text = buildBlueprintModel(c).deployments[0].issues.find((i) => i.text.startsWith("Pending"))?.text;
  if (
    check(early.pending.length === 1, "the pod is queued") &&
    check(!early.deployments[0].issues.some((i) => i.text.startsWith("Pending")), "nothing is said before the scheduler reports FailedScheduling") &&
    check(text === "Pending: no Ready worker", `every worker NotReady → no Ready worker (got "${text}")`)
  )
    pass("every worker NotReady → the row says no Ready worker");
}
{
  const c = baseCluster();
  const l = layoutBlueprint(buildBlueprintModel(c), { width: 900, topInset: HUD });
  if (check(layoutProblems(c, buildBlueprintModel(c), l).length === 0, "an empty cluster lays out cleanly")) pass("empty cluster (CKAD mission 1 style)");
}
{
  // Stress: far more than any mission today — the layout must grow, not overlap.
  const c = emptyCluster();
  c.nodes.push(makeNode("control-plane", { roles: "control-plane" }));
  for (let i = 1; i <= 6; i++) c.nodes.push(makeNode(`worker-${i}`, { cpuCapacity: 8000, memCapacity: 16384 }));
  c.registry = { "app:1": { exists: true } };
  for (let i = 0; i < 8; i++) c.deployments.push(makeDeployment(`app-${i}`, { replicas: 12, image: "app:1", cpuPerPod: 100, memPerPod: 64 }));
  for (let i = 0; i < 7; i++) c.services.push({ name: `svc-${i}`, selectorApp: `app-${i}`, port: 80 });
  run(c, 10);
  if (checkLayouts(c, "stress 6 workers × 16 pods")) pass("stress: 96 pods, 8 Deployments, 7 Services at every width");
}

console.log("\n— Helpers —");
{
  const m = assignMonograms(["water-plant", "web", "west-wing", "w", "pizza-shop", "payments"]);
  const values = [...m.values()];
  if (
    check(new Set(values).size === values.length, `monograms are unique: ${values.join(" ")}`) &&
    check(values.every((v) => v.length === 2), "monograms are two characters") &&
    check(m.get("water-plant") === "WP" && m.get("pizza-shop") === "PS", "monograms use word initials")
  )
    pass(`monograms: ${values.join(" ")}`);
}
{
  const cases: [string, string][] = [
    ["view", "toggle"],
    ["view blueprint", "blueprint"],
    ["VIEW Diagram", "blueprint"],
    ["view village", "village"],
    ["view town", "village"],
  ];
  const ok =
    cases.every(([raw, want]) => {
      const r = parseViewCommand(raw);
      return check(!!r && "target" in r && r.target === want, `"${raw}" → ${want}`);
    }) &&
    check(parseViewCommand("view nope") !== null && "error" in parseViewCommand("view nope")!, '"view nope" is an error') &&
    check(parseViewCommand("viewer") === null && parseViewCommand("kubectl get pods") === null, "other commands are not view commands");
  if (ok) pass("console view command parsing");
}
{
  const ok =
    check(layoutMode(1200) === "wide" && layoutMode(800) === "medium" && layoutMode(400) === "compact", "layout modes by width");
  if (ok) pass("layout mode thresholds");
}

{
  // Issue #63: logs to a NotReady node trace "api-server › kubelet@worker-2 ✗ unreachable".
  // The kubectl card must show all of it, node name included, at every width.
  const level = LEVELS.find((x) => x.slug === "blackout-at-midnight")!;
  const c = level.buildCluster();
  for (let i = 0; i < 8; i++) engineTick(c);
  failNode(c, "worker-2");
  const pod = c.pods.find((p) => p.nodeName === "worker-2")!;
  const raw = `kubectl logs ${pod.name}`;
  const res = runKubectl(c, raw);
  const trace = startTrace(1, classifyCommand(raw, res.ok, res.output), clusterLookup(c));
  const hop = trace.hops.find((h) => h.key === "kubelet");
  let ok = check(hop?.label === "kubelet@worker-2 ✗ unreachable", `the unreachable hop: ${hop?.label}`);
  const m = buildBlueprintModel(c);
  for (const width of WIDTHS) {
    const box = layoutBlueprint(m, { width, topInset: HUD }).kubectl;
    const { lines, perLine } = kubectlTraceText(box, trace.hops);
    const runs = lines.flat();
    const shown = runs
      .filter((r) => r.hop.key === "kubelet")
      .map((r) => r.text)
      .join(" ")
      .replace(/^› /, "")
      .replace(/ @/g, "@");
    ok = check(lines.length > 0, `@${width}px (card ${box.w}px): the trace doesn't fit`) && ok;
    ok = check(runs.every((r) => r.col + r.text.length <= perLine), `@${width}px (card ${box.w}px): a trace line runs past the card: ${runs.map((r) => r.text).join(" | ")}`) && ok;
    ok = check(shown === hop?.label && runs.some((r) => r.hop.key === "api"), `@${width}px (card ${box.w}px): the trace is cut: ${runs.map((r) => r.text).join(" | ")}`) && ok;
  }
  if (ok) pass(`kubectl card: "api-server › kubelet@worker-2 ✗ unreachable" fits whole at every width (${WIDTHS.join(", ")})`);
}

{
  // Fitting the diagram to the scene's height: whatever the scale, its top
  // stays under the HUD (one row, two rows, two rows with the view hint open),
  // and a shrunk diagram never scrolls.
  let ok = true;
  let shrunk = 0;
  for (const level of LEVELS) {
    const m = buildBlueprintModel(level.buildCluster());
    for (const width of WIDTHS) {
      for (const hud of [HUD, 122, 231]) {
        for (let height = 400; height <= 1200; height += 20) {
          const l = layoutBlueprint(m, { width, topInset: hud, height });
          const { scale, offset } = fitStage(l, height);
          const top = offset + l.top * scale;
          const where = `${level.slug} @${width}x${height}, HUD ${hud}px: scale ${scale.toFixed(3)}`;
          ok = check(top >= hud, `${where}: the diagram starts at ${top.toFixed(1)}px, under the HUD`) && ok;
          if (scale < 1) {
            shrunk++;
            ok = check(scale >= MIN_FIT, `${where}: shrunk below MIN_FIT`) && ok;
            ok = check(offset + l.height * scale <= height, `${where}: a shrunk diagram still scrolls`) && ok;
          } else {
            ok = check(offset === 0, `${where}: a full-size diagram moved down ${offset}px`) && ok;
          }
        }
      }
    }
  }
  ok = check(shrunk > 0, "no case shrank the diagram, so the fit wasn't exercised") && ok;
  if (ok) pass(`fit to height: the diagram's top stays under the HUD at every scale (${shrunk} shrunk cases)`);
}

console.log(failures === 0 ? "\nALL BLUEPRINT CHECKS PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
