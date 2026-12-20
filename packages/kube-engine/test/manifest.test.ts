/** YAML apply and edit, with the API server's validation. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyYaml, deploymentToYaml, ManifestError, runKubectl, serviceHealth } from "../src/index";
import { cluster, podsOf, ticks } from "./helpers";

const deployment = (extra = "") => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: web:1.0
${extra}`;

/** The error message applyYaml throws, or "" when it succeeds. */
function applyError(c: ReturnType<typeof cluster>, yaml: string, mustMatch?: { kind: string; name: string }): string {
  try {
    applyYaml(c, yaml, mustMatch);
    return "";
  } catch (e) {
    assert.ok(e instanceof ManifestError, `a ManifestError, not ${String(e)}`);
    return e.message;
  }
}

test("apply creates a Deployment, then re-applying configures it", () => {
  const c = cluster({ registry: { "web:1.0": { exists: true } } });
  assert.equal(applyYaml(c, deployment()), "deployment.apps/web created");
  ticks(c, 6);
  assert.equal(podsOf(c, "web").filter((p) => p.ready).length, 2);
  assert.equal(applyYaml(c, deployment()), "deployment.apps/web configured");
});

test("several documents apply in one go", () => {
  const c = cluster();
  const out = applyYaml(c, `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  theme: dark
---
apiVersion: v1
kind: Secret
metadata:
  name: db
stringData:
  password: hunter2
`);
  assert.equal(out, "configmap/settings created\nsecret/db created");
  assert.equal(c.secrets[0].data.password, "hunter2");
});

test("the API server's validation is enforced", () => {
  const c = cluster();
  assert.match(applyError(c, deployment().replace("apps/v1", "v1")), /no matches for kind "Deployment"/);
  assert.match(applyError(c, "apiVersion: v1\nkind: Secret\nmetadata:\n  name: s1\ndata:\n  password: not base64!!\n"), /illegal base64/);
  assert.match(applyError(c, "apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\n"), /doesn't support kind "Pod"/);
  assert.match(applyError(c, "kind: [unclosed\n"), /error parsing YAML/);
  assert.match(
    applyError(c, deployment().replace("  replicas: 2\n", "  replicas: 2\n  strategy:\n    type: RollingUpdate\n")),
    /always use Recreate/
  );
});

test("a live Deployment's selector is immutable", () => {
  const c = cluster({ deployments: { web: {} } });
  const d = c.deployments[0];
  const msg = applyError(c, deploymentToYaml(d).replace(/app: web/g, "app: wbe"), { kind: "Deployment", name: "web" });
  assert.match(msg, /field is immutable/);
});

test("kubectl edit cannot change the kind or the name", () => {
  const c = cluster({ deployments: { web: {} } });
  const yaml = deploymentToYaml(c.deployments[0]).replace("name: web\n", "name: other\n");
  assert.match(applyError(c, yaml, { kind: "Deployment", name: "web" }), /may not change the kind or name/);
});

test("editing only replicas keeps the running pods", () => {
  const c = ticks(cluster({ deployments: { web: { replicas: 2 } } }), 6);
  const before = podsOf(c, "web").map((p) => p.uid);
  applyYaml(c, deploymentToYaml(c.deployments[0]).replace("replicas: 2", "replicas: 3"), { kind: "Deployment", name: "web" });
  ticks(c, 2);
  const after = podsOf(c, "web").map((p) => p.uid);
  assert.equal(after.length, 3);
  assert.ok(before.every((uid) => after.includes(uid)));
});

test("the YAML view applies back without changes", () => {
  const c = ticks(cluster({ deployments: { web: { replicas: 2 } } }), 6);
  const before = deploymentToYaml(c.deployments[0]);
  const pods = podsOf(c, "web").map((p) => p.uid);
  applyYaml(c, before, { kind: "Deployment", name: "web" });
  ticks(c, 2);
  // Defaults the view showed (container name, port) become explicit; nothing else changes.
  assert.equal(deploymentToYaml(c.deployments[0]), before);
  assert.deepEqual(podsOf(c, "web").map((p) => p.uid), pods, "no rollout");
});

test("a required Secret that does not exist blocks the container", () => {
  const c = cluster({ registry: { "web:1.0": { exists: true } } });
  applyYaml(c, deployment(`          env:
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: db
                  key: password
`));
  ticks(c, 10);
  const pods = podsOf(c, "web");
  assert.ok(pods.every((p) => p.phase === "CreateContainerConfigError" && p.restarts === 0));
  assert.equal(runKubectl(c, `kubectl logs ${pods[0].name}`).ok, false, "no logs: the container never started");
  assert.match(runKubectl(c, `kubectl describe pod ${pods[0].name}`).output, /secret "db" not found/);
  applyYaml(c, "apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\nstringData:\n  password: hunter2\n");
  ticks(c, 6);
  assert.ok(podsOf(c, "web").every((p) => p.ready), "the pods start by themselves once the Secret exists");
});

test("a Service applied without targetPort forwards to its own port", () => {
  const c = ticks(cluster({ deployments: { web: {} } }), 6);
  applyYaml(c, "apiVersion: v1\nkind: Service\nmetadata:\n  name: web-svc\nspec:\n  selector:\n    app: web\n  ports:\n    - port: 80\n");
  assert.equal(c.services[0].targetPort, 80);
  assert.equal(serviceHealth(c, "web-svc"), 0, "the app listens on 8080");
  applyYaml(c, "apiVersion: v1\nkind: Service\nmetadata:\n  name: web-svc\nspec:\n  selector:\n    app: web\n  ports:\n    - port: 80\n      targetPort: 8080\n");
  assert.equal(serviceHealth(c, "web-svc"), 1);
});
