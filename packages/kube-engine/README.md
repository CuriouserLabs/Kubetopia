# @curiouserlabs/kube-engine

A tick-based Kubernetes cluster simulator with a `kubectl` console, in plain TypeScript. It runs
in browsers and in Node, with no framework and no network. It powers
[Kubetopia](https://play.kubequest.org).

> Not published yet. For now it lives in the Kubetopia repository as an npm workspace; it will
> move to its own repository and be published on npm.

## What it simulates

- **A control loop**: `tick()` advances the cluster by one step (about one second). Deployments
  are reconciled, Pending pods are scheduled by their CPU and memory requests, containers start,
  crash and restart, and pods on a NotReady node go `Unknown` and are eventually evicted.
- **A kubectl console**: `runKubectl(cluster, "kubectl get pods")` returns the text real kubectl
  would print, for a useful subset of commands (`KUBECTL_HELP` lists them).
- **YAML manifests**: `applyYaml` applies Deployments, Services, ConfigMaps and Secrets with the
  API server's validation, and the `*ToYaml` functions give the YAML views.

## Example

```ts
import { emptyCluster, makeDeployment, makeNode, runKubectl, tick } from "@curiouserlabs/kube-engine";

const cluster = emptyCluster();
cluster.nodes.push(makeNode("worker-1"));
cluster.deployments.push(makeDeployment("web", { replicas: 2 }));
cluster.registry["web:1.0"] = { exists: true };

for (let i = 0; i < 10; i++) tick(cluster);
console.log(runKubectl(cluster, "kubectl get pods").output);
```

## Tests

```sh
npm test
```

Runs the tests in `test/` with Node's built-in test runner (through `tsx`).

## Licence

[MIT](../../LICENSE). Copyright (c) 2026 CuriouserLabs.
