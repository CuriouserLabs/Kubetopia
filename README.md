# ☸️ Kubetopia: an animated Kubernetes simulator game

Kubetopia is a browser game for practising **Kubernetes** the way Cisco Packet Tracer lets you
practise networking. You are the on-call engineer for a cartoon island town that runs on a cluster.
You type `kubectl` commands, a **simulated cluster** responds, and you fix whatever breaks: crash
loops, dead nodes, bad releases, mistyped selectors.

**Play it at [play.kubequest.org](https://play.kubequest.org).** It is free and there is nothing to
install. The first mission of each campaign needs no account. The other missions need a Google
sign-in, which is shared with [KubeQuest](https://kubequest.org), the companion site for CKA and
CKAD study plans.

- **Two campaigns, 12 missions.** One follows a cluster administrator, the other an app developer.
- **A `kubectl` console.** `get`, `describe`, `logs`, `scale`, `set image`, `rollout`, `cordon`,
  `drain`, `patch`, `delete pod`, `apply -f` and `edit`, with resource aliases (`po`, `deploy`,
  `svc`), `k` for `kubectl`, Tab completion and command history.
- **A YAML editor.** `kubectl apply -f` and `kubectl edit` open manifests that are validated the way
  the API server does it, such as integer `replicas` and matching selectors and labels.
- **Two views of one cluster.** The Blueprint is a live architecture diagram. The village is a 3D
  town where nodes are buildings and pods are crates.
- **Objectives that check the cluster.** A repair counts when the cluster is really healthy, not when
  you type a particular command.
- **Stars and leaderboards.** Each campaign has a [public leaderboard](https://play.kubequest.org/leaderboard).

The simulator is also available on its own, as the npm package
[`@curiouserlabs/kube-engine`](https://www.npmjs.com/package/@curiouserlabs/kube-engine).
See [The simulation engine](#the-simulation-engine).

## The campaigns

Each mission opens with a short story, reveals its objectives one at a time, and brings scripted
incidents along the way: a node dies, marketing ships a bad deploy, a storm arrives.

### 🏙️ The City Campaign: Path of the Cluster Admin (CKA-style)

| # | Mission | What you practise |
|---|---------|-------------------|
| 1 | **First Shift at Kubetopia** | `get`, `describe` and `logs`, fixing a `CrashLoopBackOff`, scaling a Deployment |
| 2 | **The Grand Festival Fiasco** | Services and label selectors, fixing an `ImagePullBackOff`, capacity for traffic surges |
| 3 | **Blackout at Midnight** | Node failures and pod eviction, `cordon`, `drain` and `uncordon`, reading events |
| 4 | **The Cursed Deploy** | Rollbacks with `rollout undo`, resource requests and capacity, unschedulable `Pending` pods |
| 5 | **Storm Over Kubetopia** | Cascading node failures, triage under scarce capacity, prioritising critical workloads |
| 6 | **The Grand Library** | Writing and fixing YAML manifests, `kubectl apply -f`, selectors and labels |
| 7 | **The Cloud Queen's Inspection** | ConfigMaps, readiness probes, `kubectl edit` on live resources |

### 🏥 The Hospital Campaign: Path of the App Developer (CKAD-style)

| # | Mission | What you practise |
|---|---------|-------------------|
| 1 | **Code Blue at Admissions** | Building an app from YAML, `kubectl apply -f`, Deployments and Services |
| 2 | **The Pharmacy Formulary** | ConfigMaps, Secrets and `secretKeyRef`, `CrashLoopBackOff` vs `CreateContainerConfigError` |
| 3 | **The Heartbeat Monitors** | Readiness probes, Running vs Ready, diagnosing with logs, events and `describe` |
| 4 | **The Records Rollout** | Shipping a release, rolling it back under pressure, landing a hotfix, `rollout status` |
| 5 | **Outbreak Protocol** | An incident with several faults: Secrets, a broken Service selector, capacity triage |

### Scoring and progress

- **Stars come from the mission clock.** Finish within the mission's par time for 3 stars, within
  1.6 times par for 2, or later for 1. You cannot lose a mission. The clock stops during story
  pop-ups and while the YAML editor is open.
- **Points** come from objectives, plus 2 for every second under par.
- **Missions unlock in order** within a campaign. The two campaigns are independent.
- **The happiness meter** shows how much of the town's traffic is being served. It sets the mood of
  the village and does not affect your stars.
- **Progress** is saved in the browser. When you sign in, it is merged with your cloud save, keeping
  the best of both.
- **Leaderboards** rank signed-in players by stars, then missions cleared without hints, then score,
  then time.

## Two ways to see the cluster

Switch views with the toggle at the top of the screen, or type `view blueprint` or `view village` in
the console. Switching does not touch the simulation, and your choice is remembered.

**The Blueprint** is where new players start. It draws:

- the control plane (etcd, api-server, controller-manager and scheduler), the image registry,
  Deployments, ConfigMaps and Secrets;
- worker nodes with their CPU and memory requests, and their pods coloured by phase;
- Services wired to the pods they select, including wrong target ports and selectors that match
  nothing.

Your commands are animated. A read travels through the api-server to etcd and back, a write lands in
etcd and the cluster reacts, and a refused request comes back red. Hover, tap or Tab to an object to
see what `kubectl describe` would say about it.

**The village** is the cartoon 3D town. Requests fly from the gateway to buildings with ready pods,
a building catches fire when its node goes `NotReady`, and the townsfolk hang their heads during an
outage.

The Blueprint only shows what `kubectl` could show you, so it never gives a puzzle away.

## The simulation engine

[![npm version](https://img.shields.io/npm/v/%40curiouserlabs%2Fkube-engine)](https://www.npmjs.com/package/@curiouserlabs/kube-engine)

There is no Kubernetes behind the game. The cluster is simulated in the browser by
**`@curiouserlabs/kube-engine`**, which began as part of this repository and is now a separate
open-source package, developed in
[CuriouserLabs/kube-engine](https://github.com/CuriouserLabs/kube-engine).

| | |
|---|---|
| **What it does** | Runs the control loop, answers `kubectl` commands, and applies and validates YAML manifests |
| **Built with** | Plain TypeScript, with no framework, DOM or network access. Its only dependency is `yaml` |
| **Runs in** | Modern browsers (through a bundler) and Node.js 22 or later, as an ES module |
| **Releases** | Published from GitHub Actions with npm provenance, which links a version to its commit |
| **Stability** | Below 1.0, so the API can still change between minor versions |
| **Licence** | MIT |

To use it in your own project:

```bash
npm install @curiouserlabs/kube-engine
```

Its [README](https://github.com/CuriouserLabs/kube-engine#readme) has code examples. For the design
behind it, read
[Simulating Kubernetes From Scratch](https://geethsandaru.com/blogs/kubetopia-kubernetes-simulation-engine).

Kubetopia pins an exact engine version in [package.json](package.json). The engine knows nothing
about missions, scores or the town: those live in this repository.

### How it works

The game calls the engine's `tick()` once a second. Each tick moves the cluster one step closer to
the desired state, much like the real controllers:

1. **Reconcile Deployments.** Create or remove pods to match the desired replicas.
2. **Schedule.** Bind each `Pending` pod to a `Ready`, uncordoned worker with enough unrequested CPU
   and memory. Critical workloads go first, and the least loaded node by CPU wins. If nothing fits,
   the pod stays `Pending`.
3. **Advance pods.** Containers are created, start, pass their readiness probes, or fail. A crashing
   container restarts in place after a back-off that grows with each restart. Pods on a dead node
   become `Unknown` and are evicted after a grace period, which is why `drain` matters.
4. **Remove** pods that have finished terminating.

Failures are data. An image can be missing from the simulated registry (`ImagePullBackOff`) or marked
as crashing (`CrashLoopBackOff`), a Deployment can refer to a ConfigMap or Secret key that does not
exist, a readiness probe can use the wrong port, a Service selector can have a typo, and a scripted
event can take a node down.

### Where it differs from a real cluster

These shortcuts are deliberate. The engine's
[README](https://github.com/CuriouserLabs/kube-engine#where-the-simulator-differs-from-a-real-cluster-on-purpose)
explains each one.

- **Every rollout uses `Recreate`.** Old pods stop before new ones start, so a bad release is a full
  outage. Real Deployments default to `RollingUpdate`.
- **One container per pod, one label (`app`) and one namespace (`default`).** ReplicaSets are not
  shown.
- **Requests only.** There are no limits and no live usage, so `kubectl top` reports that
  metrics-server is not installed.
- **The listening port belongs to the image.** As in real Kubernetes, `containerPort` is only
  documentation. Readiness probes and a Service's `targetPort` must match the port the app really uses.
- **`kubectl edit secret` shows plain text** (`stringData`) so it is easier to read.
  `kubectl get secret <name> -o yaml` shows the usual base64.

## Getting started

You need Node.js 24.12 or a later 24.x version.

```bash
npm install
npm run dev      # http://localhost:3000
```

No configuration is needed to run the game, but two things are worth knowing:

- **Signing in uses the live project by default.** The built-in Firebase settings are the ones
  play.kubequest.org uses. If you sign in locally, clearing a mission updates your real save and
  leaderboard entry.
- **Forks should use their own Firebase project.** Set the `NEXT_PUBLIC_FIREBASE_*` variables listed
  in [src/lib/firebase/client.ts](src/lib/firebase/client.ts), enable Google sign-in, and add rules
  based on [docs/firestore-rules.md](docs/firestore-rules.md).

`NEXT_PUBLIC_SITE_URL` sets the canonical URLs, sitemap and robots file. It defaults to
`https://play.kubequest.org`.

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Build for production |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm test` | Run every test suite in `tests/` |
| `npx tsx scripts/generate-brand-assets.tsx` | Regenerate the icons and social image in `public/` |

The tests play every mission from start to finish without a browser. They also check the Blueprint's
layout, animations and hover cards against the real engine, and cover the view switch, the mission
ending, the leaderboard and cloud saves.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Simulation | [`@curiouserlabs/kube-engine`](https://www.npmjs.com/package/@curiouserlabs/kube-engine) |
| 3D village | Three.js with react-three-fiber and drei |
| Blueprint | Hand-built SVG and CSS animations |
| State | Zustand |
| Sign-in | Firebase Authentication (Google) |
| Cloud saves and leaderboards | Cloud Firestore |
| Hosting | Firebase App Hosting |

The simulation runs entirely in the browser, and the game has no server of its own. The landing,
campaign and mission pages are statically generated. Three.js is only downloaded when a player opens
the village.

Scores are reported by the browser. The Firestore rules check who writes an entry and that its values
are in range, but they cannot prove that a run was really played.

## Project structure

The simulation (the npm package), the missions, the game state and the interface are separate layers,
so you can add a mission without touching the renderer.

```
src/
├── app/                    # Routes: landing page, campaign/[track], play/[slug], leaderboard
├── lib/
│   ├── levels/             # Missions as data, with objective checks
│   │   ├── level1..7.ts    #   city campaign
│   │   ├── ckad1..5.ts     #   hospital campaign
│   │   └── index.ts        #   mission list, campaigns, unlocking, sign-in rule
│   ├── diagram/            # Blueprint logic without React: model, layout, animations, hover cards
│   ├── online/             # Run history and leaderboards
│   ├── firebase/           # Firebase setup and cloud saves
│   └── three/              # Helpers for the 3D scene
├── store/
│   ├── gameStore.ts        # Holds the cluster, runs each tick, checks objectives, console commands
│   ├── viewStore.ts        # Blueprint or village
│   └── authStore.ts        # Sign-in state
└── components/
    ├── game/GameView.tsx   # The mission screen, its sign-in gate and the one-second timer
    ├── diagram/            # The Blueprint
    ├── three/              # The village
    └── ui/                 # HUD, console, YAML editor, objectives, dialogs
tests/                      # Test suites, run by npm test
docs/firestore-rules.md     # Reference copy of the Firestore rules
```

## Contributing

Open pull requests against `development`. CI runs the tests, a type check, ESLint and a production
build. Merges into `main` are deployed to play.kubequest.org.

### Adding a mission

1. Create `src/lib/levels/<name>.ts` exporting a `LevelDef`, and add it to `LEVELS` in
   [src/lib/levels/index.ts](src/lib/levels/index.ts). The routes, metadata, sitemap and mission grid
   pick it up from there.
2. Add it to [tests/missions.test.ts](tests/missions.test.ts) in both timing profiles: a prompt
   player, and a slow player for whom every scripted event fires first.
3. Update the limits in the Firestore rules, as described in
   [docs/firestore-rules.md](docs/firestore-rules.md). The same applies when you change a mission's
   points or par time. `npm test` fails if the reference copy is out of step, and live rules that
   fall behind refuse players' saves without an error.

Objective checks read the cluster state and the command history. Some rules learned the hard way:

- **Make checks durable.** If a later event can undo what a check looks for, such as a node
  recovering, the player can get stuck.
- **Match commands with `ranCommand`**, and write the pattern against `kubectl ...`. It handles the
  `k` alias and ignores commands that `kubectl` rejected.
- **Do not make fast players wait.** Give an event `afterObjective` so that it fires soon after that
  objective is done, with `atTick` as the latest time. To test whether it has happened, give it an
  `id` and check `ctx.firedEvents`.
- **Do not describe what has not happened yet.** An objective's text appears as soon as the previous
  one is complete, which may be before the event it mentions.
- **Test capacity puzzles both ways.** Check that the wrong plan really leaves pods `Pending`.

### Changing the simulator or adding a `kubectl` command

1. Make and test the change in [CuriouserLabs/kube-engine](https://github.com/CuriouserLabs/kube-engine),
   following its `AGENTS.md`.
2. Release it, following its `RELEASING.md`.
3. Update the exact version in this repository's `package.json`, in a pull request with any game
   changes that need it. A new command also needs an entry in
   [src/lib/diagram/activity.ts](src/lib/diagram/activity.ts) if the Blueprint should animate it.

To try an unreleased engine, run `npm pack` in your `kube-engine` checkout and then
`npm install <path to the .tgz>` here. Do not commit that change. `npm link` does not work, because
Turbopack does not follow a symlink outside the project.

Commands that belong to the game (`help`, `hint`, `ls`, `cat`, `view` and `clear`) live in
[src/store/gameStore.ts](src/store/gameStore.ts), not in the engine.

## Licence

The source code is released under the [MIT License](LICENSE). Copyright (c) 2026 CuriouserLabs.

The licence does not cover the Kubetopia name or logo, including the brand images in
[`public/`](public/) (the icons and the social sharing image). They remain the property of
CuriouserLabs. Please do not use them in a way that suggests your project is Kubetopia or is
endorsed by CuriouserLabs. Forks are welcome under a different name.
