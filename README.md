# ☸️ Kubetopia — an animated Kubernetes simulator game

Kubetopia is a browser game for practicing **Kubernetes** the way Cisco Packet Tracer lets you
practice networking. You play the on-call engineer for **Kubetopia**, a cartoon 3D island town
where every building is a node and every glowing crate is a pod. Real `kubectl` commands drive a
**simulated cluster** — when workloads fail, the townsfolk get unhappy (the happiness meter tracks
how much of the town is really being served), and it's on you to fix things fast: stars are awarded
on the mission clock. There is no "game over" — a slow fix just earns fewer stars.

Play it at **[play.kubequest.org](https://play.kubequest.org)**. It's a companion to
**[KubeQuest](https://kubequest.org)** (CKA/CKAD study plans) and shares one Google sign-in —
but the game is fully playable signed-out, with progress saved to `localStorage`.

- 🎮 **Two campaigns, 12 story-driven missions** — a cluster-admin track and an app-developer
  track, each with its own cast, town and failure modes.
- ⌨️ **A real `kubectl` console** — `get` / `describe` / `logs` / `scale` / `set image` /
  `rollout` / `cordon` / `drain` / `patch` / `apply -f` / `edit`, with aliases (`po`, `deploy`,
  `svc`, `k`), command history and built-in `help` and `hint`.
- 🧩 **A live YAML editor** — `kubectl apply -f` and `kubectl edit` open real manifests that are
  parsed and validated like the API server does (integer `replicas`, selector/label invariants).
- 🏗️ **A 3D town that reacts** — pods appear as crates on node-buildings, traffic flies from the
  gateway to healthy pods, and buildings catch fire when a node goes `NotReady`.
- 📐 **…or the Blueprint** — the same cluster as a live architecture diagram: control plane,
  nodes, pods, Services and their wiring. Every command you type is drawn travelling through the
  api-server, and hovering any object shows what `kubectl describe` would say.
- 🎯 **Objectives are predicates, not scripts** — a mission advances only when the cluster
  genuinely reaches a healthy state, so "fix it" can't be faked by typing a magic command.
- ⭐ **Scoring & progression** — points per objective plus a speed bonus (1–3 stars); missions
  unlock as you win, and signed-in players sync progress across devices via Firestore.

## The campaigns

### 🏙️ The City Campaign — *Path of the Cluster Admin* (CKA-style)

| # | Mission | What you practice |
|---|---------|-------------------|
| 1 | **First Shift at Kubetopia** | `get`/`describe`/`logs`, fixing a `CrashLoopBackOff` (bad image), scaling a Deployment |
| 2 | **The Grand Festival Fiasco** | Services & label selectors (a selector typo = outage), fixing `ImagePullBackOff`, surge scaling |
| 3 | **Blackout at Midnight** | Node `NotReady` failures, pod eviction, the `cordon`→`drain`→`uncordon` cycle, reading events |
| 4 | **The Cursed Deploy** | `rollout undo` rollbacks, resource-request capacity math, unschedulable `Pending` pods |
| 5 | **Storm Over Kubetopia** | Cascading node failures, triage under scarce capacity, prioritizing critical workloads |
| 6 | **The Grand Library** | Writing & fixing **YAML manifests**, `kubectl apply -f`, selector/label invariants |
| 7 | **The Cloud Queen's Inspection** | **ConfigMaps** (crash on a missing key), **readiness probes** (Running ≠ Ready), `kubectl edit` |

### 🏥 The Hospital Campaign — *Path of the App Developer* (CKAD-style)

| # | Mission | What you practice |
|---|---------|-------------------|
| 1 | **Code Blue at Admissions** | Building an app from YAML, `kubectl apply -f`, Deployments & Services |
| 2 | **The Pharmacy Formulary** | ConfigMaps & env vars, **Secrets** & `secretKeyRef`, debugging `CrashLoopBackOff` |
| 3 | **The Heartbeat Monitors** | Readiness probes, Running vs Ready, diagnosing with logs / events / `describe` |
| 4 | **The Records Rollout** | Shipping a release, `rollout undo` under pressure, landing a hotfix, `rollout status` |
| 5 | **Outbreak Protocol** | Multi-fault incident response: Secrets, a broken Service selector, capacity triage |

Each mission opens with a short story told by portrait characters (Mayor Beatrix, Old Sal the
retired SRE, Dr. Iris, the Cloud Queen…), reveals objectives one at a time, and fires scripted
incidents mid-run — a node dies, marketing ships a bad deploy, the storm arrives.

## Two ways to see the cluster

The toggle in the HUD (or `view blueprint` / `view village` in the console) switches between two
views of the **same** simulated cluster. Switching never touches the simulation, the mission clock
keeps running, and your choice is remembered.

- **The village** is the cartoon 3D town: buildings are nodes, crates are pods, fire means trouble.
- **The Blueprint** is Elowen's architecture diagram, for players who prefer the technical picture:
  - the **control plane** (etcd, api-server, controller-manager, scheduler) with its scheduling
    queue, the **registry**, your **kubectl** console, **Deployments**, **ConfigMaps & Secrets**;
  - **Services** wired to the pods they select (teal = serving, red = wrong `targetPort`,
    `∅` = the selector matches nothing) and **worker nodes** with CPU/memory requests and their pods,
    each a hexagon coloured by phase;
  - **your commands animate**: a read travels to etcd and back, a write lands in etcd and then the
    cluster visibly reacts (controller pulses, the scheduler binding pods through the api-server,
    rollouts sweeping across pods), and a
    request the api-server refuses bounces back red. The kubectl card traces each hop and lights
    one only when the cluster's own events prove it happened;
  - **hover, tap or Tab** to any pod, node, Service, Deployment or ConfigMap/Secret for a live card
    with what `kubectl describe` would show (hovering a Deployment or Service also spotlights its
    pods). A collapsible **legend** explains the colours and wires.

Both views follow one rule: they show only what `kubectl` would show you. The Blueprint never
reveals a hidden failure before the console could, so it's a different lens on each puzzle, not a
spoiler.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js (App Router) + TypeScript |
| 3D | Three.js via react-three-fiber / drei |
| Diagram | Hand-built SVG + CSS animations (no charting library) |
| State | Zustand |
| Auth | Firebase Authentication (Google sign-in, optional) |
| Database | Cloud Firestore (progress sync for signed-in players) |
| Hosting | Firebase App Hosting |

The entire cluster simulation runs **client-side** — there is no backend to the game itself.
The landing, campaign and mission pages are statically generated; the WebGL scene and the Blueprint
are each loaded as a `dynamic(..., { ssr: false })` island so the game never blocks rendering, and
three.js is only downloaded once the village is actually shown.

## Getting started

Requires Node.js 24.12 or later on the 24.x line (`engines.node` in `package.json`; the Firebase SDK
needs it).

```bash
npm install
npm run dev      # http://localhost:3000
```

The game runs fully without any configuration — Firebase is optional and only powers cross-device
progress sync. `NEXT_PUBLIC_SITE_URL` controls canonical URLs, sitemap and robots (defaults to
`https://play.kubequest.org`). To point a fork at your own Firebase project, set the
`NEXT_PUBLIC_FIREBASE_*` env vars (see [src/lib/firebase/client.ts](src/lib/firebase/client.ts));
game saves live in a `kubetopia/{uid}` collection.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next dev server |
| `npm run build` | Production build (all mission pages statically generated) |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | The simulator's own tests (`packages/kube-engine/test/`), then the mission completability suite (plays every mission headlessly, at both prompt and worst-case timing), then the Blueprint suites: layout invariants at every width, what the diagram may show, and command/event animation planning against the real simulator |
| `npx tsx scripts/generate-brand-assets.tsx` | Regenerate the icons and social share card in `public/` |

## How the simulation works

The simulator is its own package, `@curiouserlabs/kube-engine`, in
[packages/kube-engine/](packages/kube-engine/): plain TypeScript with no React, DOM or network, which
the game imports like any other dependency. Its `engine.ts` runs a tiny **reconciliation loop**, one `tick()` ≈ one second, mirroring the
real kube controllers:

1. **Deployment reconciliation** — create/delete pods to match desired replicas.
2. **Scheduler** — bind `Pending` pods to a `Ready`, uncordoned node with free CPU/memory
   (requests are real; over-commit ⇒ pods stay `Pending`, exactly like the real thing).
3. **Pod lifecycle** — `Pending`→`ContainerCreating`→`Running`/`ImagePullBackOff`, crash loops
   (`Running`→`CrashLoopBackOff`→`Running`: the kubelet restarts the container in place) with
   exponential-ish backoff, and pods on a dead node going `Unknown` before being evicted after a
   long grace period (which is why `drain` matters).
4. **Reaping** — terminated pods are removed.

Failure modes are **data**: an image in the simulated registry can be missing
(`ImagePullBackOff`) or `crashes: true` (`CrashLoopBackOff`); a Deployment can reference a
ConfigMap/Secret key that doesn't exist; a readiness probe can point at the wrong port; a Service
selector can be mistyped; a node can be failed by a scripted event.

### Where the simulator differs from a real cluster (on purpose)

Kubetopia is honest about its shortcuts — each one is visible in the console rather than hidden:

- **One rollout strategy: `Recreate`.** Changing a pod template stops every old pod, then starts new
  ones, so a bad release is a full outage. Real Deployments default to `RollingUpdate`, which keeps
  old pods serving. The YAML view and `kubectl describe deployment` both say `Recreate`.
- **One container per pod, one label (`app`), one namespace (`default`).** No ReplicaSets are shown;
  pods are owned directly by their Deployment.
- **Requests only.** Scheduling uses CPU/memory *requests*, exactly like the real scheduler; there are
  no limits and no live usage, so `kubectl top` reports that metrics-server is not installed.
- **`containerPort` is documentation**, as in real Kubernetes. The port an app listens on belongs to
  its image (`ImageInfo.listenPort`); readiness probes and a Service's `targetPort` must match *that*.
- **Missing ConfigMap/Secret references behave like the real kubelet:** a plain reference blocks the
  container (`CreateContainerConfigError`, no logs, 0 restarts); `optional: true` lets the container
  start, and an app that needs the value then crash-loops and says so in its logs.
- **`kubectl edit secret` shows `stringData`** (plain text) for readability; `kubectl get secret
  <name> -o yaml` shows the authentic base64 `data`.

## Project structure

The design keeps the **simulation** (a separate, framework-free TypeScript package), the **content** (mission
definitions), the **state glue** (a Zustand store) and the **presentation** (React + Three.js) in
separate layers, so you can add missions or commands without touching the renderer.

```
packages/
└── kube-engine/                  # THE SIMULATOR — @curiouserlabs/kube-engine, no React, no DOM
    ├── src/index.ts              #   the public API: the only module the game imports
    ├── src/types.ts              #   Cluster / Node / Pod / Deployment / Service models
    ├── src/engine.ts             #   tick()-based control loop: reconcile, schedule, evict
    ├── src/kubectl.ts            #   forgiving kubectl parser returning terminal output
    ├── src/manifest.ts           #   YAML apply/edit with API-server-style validation
    └── test/                     #   its own tests (node:test), run first by `npm test`

src/
├── app/                          # App Router: routing and metadata
│   ├── page.tsx                  #   landing page (track portals)
│   ├── campaign/[track]/page.tsx #   mission select for a campaign
│   ├── play/[slug]/page.tsx      #   a mission (SSG via generateStaticParams)
│   ├── sitemap.ts robots.ts
│   └── globals.css               #   all styling (cartoon UI + terminal + 3D labels)
│
├── lib/
│   ├── diagram/                  # THE BLUEPRINT'S BRAIN — pure, unit-tested
│   │   ├── model.ts              #   cluster → plain view model (only what kubectl would show)
│   │   ├── layout.ts             #   view model + width → where every panel, pod and wire goes
│   │   ├── activity.ts           #   commands & events → animations and the kubectl trace
│   │   ├── inspect.ts            #   hover cards, field for field with kubectl describe
│   │   └── palette.ts geometry.ts #   shared phase colours (village too), SVG path helpers
│   ├── levels/                   # THE CONTENT — each mission is data + objective predicates
│   │   ├── types.ts helpers.ts index.ts   # index.ts also defines the campaign tracks
│   │   ├── level1..7.ts           #   city campaign (CKA-style)
│   │   └── ckad1..5.ts            #   hospital campaign (CKAD-style)
│   └── firebase/                 # optional auth + progress sync
│
├── store/
│   ├── gameStore.ts              # owns the cluster, runs the tick loop, evaluates objectives
│   ├── viewStore.ts              # village ⇄ Blueprint choice and legend state (remembered)
│   └── authStore.ts
│
└── components/
    ├── three/                    # react-three-fiber scene
    │   ├── ClusterScene.tsx      #   canvas, lighting/mood driven by happiness
    │   ├── NodeBuilding.tsx      #   a node as a building; pods as crates; fire when down
    │   ├── Traffic.tsx           #   request-packets flying gateway→healthy pods
    │   └── Scenery.tsx Townsfolk.tsx
    ├── diagram/                  # the Blueprint: one SVG scene of memoised chips
    │   ├── BlueprintScene.tsx    #   composes it; sizes it to the scene below the HUD
    │   ├── ControlPlane NodeCard PodChip ServiceLane Panels Wires
    │   ├── Effects.tsx useBlueprintActivity.ts   # command/event animations
    │   └── Inspector.tsx Legend.tsx              # hover/focus cards, legend
    ├── ui/                       # HUD (with the view toggle), ObjectivesPanel, Terminal, YamlEditor, modals, toasts
    ├── game/GameView.tsx         # composes scene + sidebar, owns the 1s tick interval
    └── MissionGrid.tsx           # mission grid with unlock state and stars
```

## Contributing

**Adding a mission.** Create `src/lib/levels/<name>.ts` exporting a `LevelDef` (`buildCluster`,
`objectives`, scripted `events`, story text, `parTicks`, and a `track`) and add it to `LEVELS` in
[src/lib/levels/index.ts](src/lib/levels/index.ts). Routing, metadata, the sitemap and the mission
grid pick it up automatically.

Objective `check` functions are predicates over cluster state **and** command history. Two things
to keep in mind, both learned the hard way:

- Make checks **durable**. If a scripted event later heals the thing you're checking for (a node
  recovering, say), a check that requires the broken state *right now* becomes impossible to
  satisfy and the player is stuck forever.
- Match commands with `ranCommand`, which normalises the `k` alias to `kubectl` — write your regex
  against `kubectl ...`. Only commands kubectl *accepted* count; a typo or a NotFound never ticks
  an objective.
- Don't make fast players wait. A scripted event that the next objective depends on should name the
  objective it follows (`afterObjective`, optional `afterDelay`): it then fires a few ticks after the
  player gets there, with `atTick` as the latest possible time. Give such an event an `id` and test
  `ctx.firedEvents.includes(id)` instead of comparing `ctx.tick` with a constant.
- Never describe something that has not happened yet. Objective text is shown the moment the
  previous objective completes, which may be before the event it talks about.
- Check capacity puzzles with the test suite: assert that the "wrong" plan really leaves pods
  `Pending`, not just that the intended plan works.

Then add the mission to the completability suite ([tests/missions.test.ts](tests/missions.test.ts))
in **both** timing profiles and run `npm test` — the slow-player profile is what catches
objectives that a later scripted event can render impossible.

**Adding a `kubectl` command.** Extend the `switch` in
[packages/kube-engine/src/kubectl.ts](packages/kube-engine/src/kubectl.ts), add it to `KUBECTL_HELP`,
and, if needed, add a mutation helper in `engine.ts`. Test it in `packages/kube-engine/test/`.
The terminal and objective checks need no changes. Game-only console commands (`ls`, `hint`,
`view`) live in `src/store/gameStore.ts`, never in the engine.

---

Kubetopia is a **learning simulator**: the cluster is simulated, but the incidents are real
patterns you'll meet in production. Pair it with the official
[Kubernetes documentation](https://kubernetes.io/docs/home/).

## Licence

The source code is released under the [MIT License](LICENSE). Copyright (c) 2026 CuriouserLabs.

The licence does not cover the Kubetopia name or logo, including the brand images in
[`public/`](public/) (the icons and the social sharing image). They remain the property of
CuriouserLabs. Please do not use them in a way that suggests your project is Kubetopia or is
endorsed by CuriouserLabs. Forks are welcome under a different name.
