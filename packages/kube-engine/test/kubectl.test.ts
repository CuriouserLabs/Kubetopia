/** The kubectl console: parsing, output and the commands that change the cluster. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { failNode, KUBECTL_HELP, parseArgs, podForLogs, runKubectl, tick } from "../src/index";
import { cluster, ok, podRows, podsOf, ticks } from "./helpers";

test("flags parse anywhere, with = or a space", () => {
  assert.deepEqual(parseArgs(["scale", "--replicas=3", "deployment/web"]), {
    args: ["scale", "deployment/web"],
    flags: { "--replicas": "3" },
  });
  assert.deepEqual(parseArgs(["-n", "default", "get", "pods"]).args, ["get", "pods"]);
  assert.equal(parseArgs(["scale", "deployment", "web", "--replicas", "2"]).flags["--replicas"], "2");
});

test("`k` and the short resource names work like kubectl", () => {
  const c = ticks(cluster({ deployments: { web: { replicas: 2 } } }), 6);
  assert.equal(ok(c, "k get po"), ok(c, "kubectl get pods"));
  assert.equal(ok(c, "k get deploy"), ok(c, "kubectl get deployments"));
});

test("only kubectl commands are accepted", () => {
  const res = runKubectl(cluster(), "ls -la");
  assert.equal(res.ok, false);
  assert.match(res.output, /command not found: ls/);
});

test("`kubectl`, `kubectl help` and `kubectl --help` print the reference", () => {
  for (const cmd of ["kubectl", "kubectl help", "kubectl --help"]) {
    const out = ok(cluster(), cmd);
    assert.ok(out.includes(KUBECTL_HELP), cmd);
    assert.ok(out.includes("Simulator notes:"), cmd);
  }
});

test("an unknown command says so in kubectl's words", () => {
  const res = runKubectl(cluster(), "kubectl frobnicate pods");
  assert.equal(res.ok, false);
  assert.match(res.output, /^error: unknown command "frobnicate" for "kubectl"/);
});

test("only the default namespace exists", () => {
  const c = cluster({ deployments: { web: {} } });
  assert.equal(ok(c, "kubectl get pods -n kube-system"), "No resources found in kube-system namespace.");
  const res = runKubectl(c, "kubectl describe deployment web -n prod");
  assert.equal(res.ok, false);
  assert.match(res.output, /namespaces "prod" not found/);
});

test("get pods shows labels, and filters by the app label", () => {
  const c = ticks(cluster({ deployments: { web: {}, api: {} } }), 6);
  assert.match(ok(c, "kubectl get pods --show-labels"), /app=web/);
  const rows = ok(c, "kubectl get pods -l app=api").split("\n").slice(1);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].startsWith("api-"));
});

test("delete pod terminates it; the deployment replaces it", () => {
  const c = ticks(cluster({ deployments: { web: {} } }), 6);
  const [pod] = c.pods;
  assert.equal(ok(c, `kubectl delete pod ${pod.name}`), `pod "${pod.name}" deleted`);
  assert.equal(pod.phase, "Terminating");
  tick(c);
  assert.equal(podsOf(c, "web").length, 1);
  assert.notEqual(podsOf(c, "web")[0].uid, pod.uid);
  const res = runKubectl(c, "kubectl delete deployment web");
  assert.equal(res.ok, false);
  assert.match(res.output, /only pods can be deleted/);
});

test("set image checks the container name, then rolls out (Recreate)", () => {
  const c = ticks(cluster({ deployments: { web: { replicas: 2 } }, registry: { "web:1.0": { exists: true }, "web:2.0": { exists: true } } }), 6);
  assert.equal(runKubectl(c, "kubectl set image deployment/web nope=web:2.0").ok, false);
  const old = c.pods.map((p) => p.uid);
  ok(c, "kubectl set image deployment/web web=web:2.0");
  assert.ok(c.pods.filter((p) => old.includes(p.uid)).every((p) => p.phase === "Terminating"), "every old pod stops at once");
  ticks(c, 8);
  assert.ok(podsOf(c, "web").every((p) => p.image === "web:2.0" && p.ready));
  ok(c, "kubectl rollout undo deployment/web");
  assert.equal(c.deployments[0].image, "web:1.0");
});

test("describe service shows when it has no endpoints", () => {
  const c = ticks(cluster({ deployments: { web: {} } }), 6);
  c.services.push({ name: "web-svc", selectorApp: "wbe", port: 80 });
  const out = ok(c, "kubectl describe svc web-svc");
  assert.match(out, /Endpoints:\s+<none>/);
});

test("logs deployment/<name> reads a pod on a Ready node when there is one", () => {
  const c = cluster({
    workers: ["worker-1", "worker-2"],
    deployments: { web: { replicas: 2 } },
    registry: { "web:1.0": { exists: true, logs: ["web: serving"] } },
  });
  ticks(c, 6);
  const [first, second] = c.pods;
  assert.notEqual(first.nodeName, second.nodeName, "one pod per node");
  failNode(c, first.nodeName!);
  assert.equal(podForLogs(c, "web")?.name, second.name);
  assert.match(ok(c, "kubectl logs deployment/web"), /web: serving/);
  failNode(c, second.nodeName!);
  const none = runKubectl(c, "kubectl logs deployment/web");
  assert.equal(none.ok, false);
  assert.ok(none.output.startsWith("Error from server"));
});

test("a new pod has no logs until it starts; a crash-looping one keeps them", () => {
  const c = cluster({ deployments: { boom: {} }, registry: { "boom:1.0": { exists: true, crashes: true, logs: ["boom: out of fuses"] } } });
  tick(c);
  const [row] = podRows(c);
  assert.equal(row.status, "ContainerCreating");
  const early = runKubectl(c, `kubectl logs ${row.name}`);
  assert.equal(early.ok, false);
  assert.match(early.output, /waiting to start: ContainerCreating/);
  const pod = c.pods[0];
  let started = false;
  for (let i = 0; i < 40; i++) {
    tick(c);
    started ||= pod.phase === "Running";
    if (started) assert.match(ok(c, `kubectl logs ${pod.name}`), /out of fuses/, `logs at tick ${c.tick} (${pod.phase})`);
  }
  assert.ok(pod.restarts >= 2);
});

test("apply -f opens the file in the editor; a missing file lists what exists", () => {
  const c = cluster();
  const missing = runKubectl(c, "kubectl apply -f nope.yaml");
  assert.equal(missing.ok, false);
  assert.match(missing.output, /no files are available/);
  const files = { "web.yaml": "kind: ConfigMap\n" };
  assert.match(runKubectl(c, "kubectl apply -f nope.yaml", files).output, /Files available: web\.yaml/);
  const res = runKubectl(c, "kubectl apply -f web.yaml", files);
  assert.equal(res.ok, true);
  assert.equal(res.editor?.content, files["web.yaml"]);
  assert.equal(res.editor?.filename, "web.yaml");
});

test("top explains that only requests are simulated", () => {
  const res = runKubectl(cluster(), "kubectl top nodes");
  assert.equal(res.ok, false);
  assert.match(res.output, /metrics-server is not installed in this simulator/);
});
