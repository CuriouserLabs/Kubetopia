/**
 * Blueprint inspect-card suite (Step 3) — run with `npm test`.
 *
 * The hover/focus cards promise to say what `kubectl describe` would say. This
 * plays every mission (scripted incidents included), and at several moments
 * inspects every object the diagram draws, comparing each field with the REAL
 * console output for the same object. It also checks the cards never show a
 * Secret's value, and only name the port an app listens on when `describe
 * service` already has.
 */
import { tick as engineTick } from "../src/lib/k8s/engine";
import { runKubectl } from "../src/lib/k8s/kubectl";
import type { Cluster } from "../src/lib/k8s/types";
import { LEVELS } from "../src/lib/levels";
import { eventDue } from "../src/lib/levels/helpers";
import { buildBlueprintModel, type BlueprintModel } from "../src/lib/diagram/model";
import { inspect, inspectKey, parseInspectKey, spotlight, type Inspection, type InspectRef } from "../src/lib/diagram/inspect";

let failures = 0;
function check(cond: boolean, label: string) {
  if (!cond) {
    failures++;
    if (failures <= 25) console.log(`FAIL: ${label}`);
  }
  return cond;
}

const sh = (c: Cluster, raw: string) => runKubectl(c, raw).output;
/** The value of a `Field:   value` line in describe output. */
const field = (out: string, name: string) => out.match(new RegExp(`^${name}:\\s+(.*)$`, "m"))?.[1]?.trim() ?? null;
const row = (i: Inspection, label: string) => i.rows.find((r) => r.label === label)?.value ?? null;

function objectsOf(m: BlueprintModel): InspectRef[] {
  return [
    ...[...m.pending, ...m.workers.flatMap((n) => n.pods)].map((p) => ({ kind: "pod" as const, name: p.name })),
    ...m.workers.map((n) => ({ kind: "node" as const, name: n.name })),
    ...m.services.map((s) => ({ kind: "service" as const, name: s.name })),
    ...m.deployments.map((d) => ({ kind: "deployment" as const, name: d.name })),
    ...m.configs.map((c) => ({ kind: c.kind, name: c.name })),
  ];
}

/** Compare one card with the console. Returns the number of fields compared. */
function compare(c: Cluster, m: BlueprintModel, ref: InspectRef, where: string): number {
  const card = inspect(c, m, ref);
  const label = `${where} ${ref.kind}/${ref.name}`;
  if (!check(card !== null, `${label}: no card for an object the diagram draws`)) return 0;
  const i = card!;
  check(i.command === `kubectl describe ${ref.kind} ${ref.name}`, `${label}: card names the wrong command`);
  let n = 0;
  const same = (ours: string | null, theirs: string | null, what: string) => {
    n++;
    check(ours === theirs, `${label}: ${what} is "${ours}", kubectl says "${theirs}"`);
  };

  if (ref.kind === "pod") {
    const d = sh(c, `kubectl describe pod ${ref.name}`);
    for (const f of ["Node", "IP", "Restarts", "Image", "Requests", "Labels"]) same(row(i, f), field(d, f), f);
    same(row(i, "Controlled By"), field(d, "Controlled By"), "Controlled By");
    same(row(i, "Readiness"), field(d, "Readiness"), "Readiness");
    same(i.status.text.split(" · ")[0], field(d, "Status"), "status");
    const ready = field(d, "Ready") === "true";
    check(i.status.text.includes("not Ready") === (field(d, "Status") === "Running" && !ready), `${label}: Ready flag disagrees`);
    const listing = sh(c, "kubectl get pods").split("\n").find((l) => l.startsWith(`${ref.name} `));
    same(row(i, "Age"), listing?.trim().split(/\s+/).pop() ?? null, "Age");
  } else if (ref.kind === "node") {
    const d = sh(c, `kubectl describe node ${ref.name}`);
    same(row(i, "Roles"), field(d, "Roles"), "Roles");
    same(row(i, "Allocatable"), field(d, "Allocatable"), "Allocatable");
    same(row(i, "Unschedulable"), field(d, "Unschedulable"), "Unschedulable");
    same(row(i, "Requested")?.replace(/ \(\d+%\)/g, "") ?? null, field(d, "Allocated requests"), "Requested");
    const listing = sh(c, "kubectl get nodes").split("\n").find((l) => l.startsWith(`${ref.name} `));
    same(i.status.text, listing?.trim().split(/\s+/)[1] ?? null, "STATUS");
    const pods = Number(d.match(/Pods on this node \((\d+)\)/)?.[1]);
    same(row(i, "Pods"), pods === 0 ? "none" : `${pods} pod${pods === 1 ? "" : "s"}`, "pod count");
  } else if (ref.kind === "service") {
    const d = sh(c, `kubectl describe service ${ref.name}`);
    same(row(i, "Selector"), field(d, "Selector"), "Selector");
    same(row(i, "Port"), `${field(d, "Port")} → targetPort ${field(d, "TargetPort")}`, "ports");
    const theirs = field(d, "Endpoints")!;
    const ours = row(i, "Endpoints")!;
    n++;
    if (theirs === "<none>") check(ours === "<none>", `${label}: endpoints "${ours}", kubectl says none`);
    else {
      const all = theirs.split(",");
      const shown = ours.replace(/ \+\d+$/, "").split(", ");
      check(shown.every((e) => all.includes(e)) && shown.length === Math.min(4, all.length), `${label}: endpoints "${ours}" vs "${theirs}"`);
    }
    n++;
    check(/Warning:/.test(d) === i.notes.length > 0, `${label}: warning shown ${i.notes.length > 0}, describe warns ${/Warning:/.test(d)}`);
  } else if (ref.kind === "deployment") {
    const d = sh(c, `kubectl describe deployment ${ref.name}`);
    same(row(i, "Replicas"), field(d, "Replicas"), "Replicas");
    same(row(i, "Strategy"), field(d, "StrategyType"), "Strategy");
    same(row(i, "Container"), field(d, "Container"), "Container");
    same(row(i, "Image"), field(d, "Image"), "Image");
    same(row(i, "Previous"), field(d, "Previous image"), "Previous image");
    same(row(i, "Pod requests"), field(d, "Pod requests"), "Pod requests");
    same(row(i, "Selector"), field(d, "Selector/labels"), "Selector");
  } else {
    const d = sh(c, `kubectl describe ${ref.kind} ${ref.name}`);
    const ghost = m.configs.find((x) => x.kind === ref.kind && x.name === ref.name)?.ghost;
    n++;
    if (ghost) check(/NotFound/.test(d) && i.status.text === "NotFound", `${label}: ghost card but kubectl finds it`);
    else if (ref.kind === "configmap") {
      for (const r of i.rows.filter((x) => x.label !== "Used by" && x.label !== "…")) {
        n++;
        check(d.includes(`\n${r.label}:\n----\n`), `${label}: key ${r.label} not in describe`);
        if (!r.value.endsWith("…")) check(d.includes(`----\n${r.value}`) || r.value === "", `${label}: value of ${r.label} differs`);
      }
    } else {
      const data = c.secrets.find((s) => s.name === ref.name)!.data;
      for (const [k, v] of Object.entries(data)) {
        n++;
        check(row(i, k) === `•••• (${v.length} bytes)` && d.includes(`${k}:  ${v.length} bytes`), `${label}: key ${k} size`);
        if (v.length >= 4) check(!JSON.stringify(i).includes(v), `${label}: the card leaks the value of ${k}`);
      }
    }
  }

  // Truthfulness: the listen port is named only where describe service has named it.
  if (ref.kind === "deployment" && row(i, "Listens on") !== null) {
    n++;
    const svc = row(i, "Listens on")!.match(/describe service (\S+)\)/)![1];
    check(/is not the port the app listens on/.test(sh(c, `kubectl describe service ${svc}`)), `${label}: listen port revealed before describe service shows it`);
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* Every mission, at several moments                                   */
/* ------------------------------------------------------------------ */
{
  let fields = 0;
  let cards = 0;
  const startFailures = failures;
  for (const level of LEVELS) {
    const c = level.buildCluster();
    const fired = new Set<number>();
    const stops = new Set([0, 8, 25, 60, 110, 170]);
    for (let t = 0; t <= 170; t++) {
      if (stops.has(t)) {
        const m = buildBlueprintModel(c);
        for (const ref of objectsOf(m)) {
          fields += compare(c, m, ref, `[${level.slug} t=${t}]`);
          cards++;
        }
      }
      engineTick(c);
      level.events.forEach((ev, i) => {
        if (!fired.has(i) && eventDue(ev, c.tick, {})) {
          fired.add(i);
          ev.mutate?.(c);
        }
      });
    }
  }
  if (failures === startFailures) console.log(`PASS: ${cards} cards across every mission match kubectl describe (${fields} fields compared)`);
}

/* ------------------------------------------------------------------ */
/* After the player acts (rollouts, scaling, cordon, a broken probe)   */
/* ------------------------------------------------------------------ */
{
  const startFailures = failures;
  const level = LEVELS.find((l) => l.slug === "first-shift")!;
  const c = level.buildCluster();
  const steps = [
    "kubectl rollout undo deployment/bakery-web",
    "kubectl scale deployment/bakery-web --replicas=3",
    "kubectl cordon worker-1",
    "kubectl set image deployment/bakery-web web=bakery-web:9.9",
  ];
  let fields = 0;
  for (const cmd of steps) {
    runKubectl(c, cmd);
    for (let t = 0; t < 12; t++) {
      engineTick(c);
      if (t % 4 === 3) {
        const m = buildBlueprintModel(c);
        for (const ref of objectsOf(m)) fields += compare(c, m, ref, `[after "${cmd}" +${t + 1}s]`);
      }
    }
  }
  if (failures === startFailures) console.log(`PASS: cards stay accurate through rollouts, scaling, cordon and a bad image (${fields} fields)`);
}

/* ------------------------------------------------------------------ */
/* Keys, stale targets and the spotlight                               */
/* ------------------------------------------------------------------ */
{
  const startFailures = failures;
  check(JSON.stringify(parseInspectKey(inspectKey("configmap", "a/b"))) === JSON.stringify({ kind: "configmap", name: "a/b" }), "keys round-trip");
  check(parseInspectKey("widget/x") === null && parseInspectKey("pod/") === null && parseInspectKey(null) === null, "bad keys are ignored");
  const c = LEVELS.find((l) => l.slug === "first-shift")!.buildCluster();
  const m = buildBlueprintModel(c);
  check(inspect(c, m, { kind: "pod", name: "gone-123" }) === null, "a deleted object has no card (no stale data)");
  const dep = m.deployments[0];
  const lit = spotlight(m, { kind: "deployment", name: dep.name })!;
  const owned = [...m.pending, ...m.workers.flatMap((n) => n.pods)].filter((p) => p.owner === dep.name).map((p) => p.uid);
  check(lit.pods.length === owned.length && owned.every((u) => lit.pods.includes(u)), "a Deployment spotlights exactly its pods");
  const svc = m.services[0];
  check(JSON.stringify(spotlight(m, { kind: "service", name: svc.name })?.pods) === JSON.stringify(svc.selected), "a Service spotlights the pods it selects");
  check(spotlight(m, { kind: "node", name: m.workers[0].name }) === null, "nodes don't spotlight");
  if (failures === startFailures) console.log("PASS: inspect keys, stale targets, spotlight");
}

if (failures > 0) {
  console.log(`\n${failures} INSPECT CHECK(S) FAILED`);
  process.exit(1);
}
console.log("\nALL INSPECT CHECKS PASSED");
