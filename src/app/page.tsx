import type { Metadata } from "next";
import Link from "next/link";
import enginePkg from "@curiouserlabs/kube-engine/package.json";
import AuthButton from "@/components/ui/AuthButton";
import TrackProgressBadge from "@/components/TrackProgressBadge";
import { TRACKS } from "@/lib/levels";

export const metadata: Metadata = {
  title: "Kubetopia: learn Kubernetes by saving a tiny 3D town",
  alternates: { canonical: "/" },
};

const BLOG_URL = "https://geethsandaru.com/blogs/kubetopia-kubernetes-simulation-engine";
const BLOG_TITLE = "Simulating Kubernetes From Scratch: Inside Kubetopia’s Cluster Engine";

const ENGINE_NPM_URL = `https://www.npmjs.com/package/${enginePkg.name}`;
const ENGINE_REPO_URL = "https://github.com/CuriouserLabs/kube-engine";

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "VideoGame",
  name: "Kubetopia",
  url: "https://play.kubequest.org",
  description:
    "An animated, browser-based Kubernetes simulator game. Pick your path, cluster admin (CKA-style city campaign) or app developer (CKAD-style hospital campaign), and practice kubectl debugging, node failures, rollbacks, YAML, ConfigMaps, Secrets and readiness probes across story-driven missions.",
  genre: ["Educational", "Simulation"],
  gamePlatform: "Web browser",
  applicationCategory: "EducationalApplication",
  operatingSystem: "Any (modern web browser)",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  educationalUse: "Kubernetes administration and application development practice",
  isPartOf: { "@type": "WebSite", name: "KubeQuest", url: "https://kubequest.org" },
  subjectOf: {
    "@type": "BlogPosting",
    headline: BLOG_TITLE,
    url: BLOG_URL,
    author: { "@type": "Person", name: "Geeth Sandaru" },
  },
};

const ROADMAP = [
  {
    icon: "🎲",
    name: "Challenge Mode",
    text: "“Surprise me”: seeded random incidents you can't memorize, in three difficulty tiers.",
  },
  {
    icon: "🌅",
    name: "The Daily Challenge",
    text: "One puzzle per day, the same for the whole world. Streaks, leaderboards, bragging rights.",
  },
  {
    icon: "🌩️",
    name: "The Living City",
    text: "Sign in, walk the plaza with other SREs, and when the storm hits, it hits everyone at once.",
  },
  {
    icon: "🏝️",
    name: "The Archipelago",
    text: "New districts beyond the city: the Harbor, the Observatory, the Frozen Datacenter…",
  },
];

/** Body of the fake `kubectl explain` printed on the engine write-up card. */
const ENGINE_FIELDS = [
  { name: "controlLoop", text: "reconcile → schedule → advance → reap, once every tick" },
  { name: "scheduler", text: "drops unschedulable nodes, scores the rest by free CPU" },
  { name: "podLifecycle", text: "Pending, ContainerCreating, CrashLoopBackOff, evictions" },
  { name: "kubectl", text: "a hand-written parser: get, describe, apply, rollout, drain…" },
];

/** Body of the fake `npm view` printed on the engine package card. */
const PACKAGE_EXPORTS = [
  { name: "tick()", text: "moves the whole cluster one step forward" },
  { name: "runKubectl()", text: "takes a kubectl command, returns what the console prints" },
  { name: "applyYaml()", text: "applies manifests, with the API server's validation" },
];

export default function HomePage() {
  return (
    <main className="gamefront gate">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div className="gamefront__stars" aria-hidden />

      <header className="gamefront__top">
        <span className="gate__brand">
          {/* Kubetopia's own blue mark (same asset as the favicon): keeps the
              brand consistent and distinct from KubeQuest's purple icon. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static brand icon */}
          <img src="/icon.svg" alt="" className="gate__brand-icon" width={26} height={26} />
          Kubetopia
        </span>
        <span className="gamefront__nav">
          <Link href="/leaderboard" className="gamefront__navlink">🏆 Leaderboards</Link>
          <AuthButton />
        </span>
      </header>

      <section className="gate__hero">
        <div className="gate__isle" aria-hidden>
          <span className="gate__cloud gate__cloud--1">☁️</span>
          <span className="gate__island">🏝️</span>
          <span className="gate__cloud gate__cloud--2">☁️</span>
        </div>
        <h1 className="gate__title">KUBETOPIA</h1>
        <p className="gate__tagline">
          A tiny floating world runs on Kubernetes. <strong>You keep it alive.</strong>
        </p>
        <p className="gate__sub">
          Real <code>kubectl</code> commands · real failure patterns · cartoon consequences.
          It all runs in your browser, as a live architecture diagram or a 3D town. The first mission
          of each path needs no sign-in.
        </p>
        <a href="#paths" className="gate__cta">▾ Choose your path</a>
      </section>

      <section id="paths" className="gate__paths" aria-labelledby="paths-heading">
        <h2 id="paths-heading" className="gamefront__h2">Choose your path</h2>
        <div className="portals">
          {TRACKS.map((t) => (
            <Link key={t.id} href={`/campaign/${t.slug}`} className={`portal portal--${t.id}`}>
              <span className="portal__cert">{t.cert}</span>
              <span className="portal__icon" aria-hidden>{t.icon}</span>
              <span className="portal__role">{t.role}</span>
              <span className="portal__name">{t.title}</span>
              <span className="portal__tagline">{t.tagline}</span>
              <span className="portal__skills">
                {t.skills.map((s) => (
                  <span key={s} className="portal__skill">{s}</span>
                ))}
              </span>
              <span className="portal__footer">
                <TrackProgressBadge track={t.id} />
                <span className="portal__enter">Enter ▸</span>
              </span>
            </Link>
          ))}
        </div>
        <p className="gate__paths-note">
          Both paths share one town, one console and one save file. Play them in any order.
        </p>
      </section>

      <section className="gate__roadmap" aria-labelledby="roadmap-heading">
        <h2 id="roadmap-heading" className="gamefront__h2">The island keeps growing</h2>
        <p className="gate__roadmap-note">From the roadmap: not playable yet, but the ferries are booked.</p>
        <div className="roadmap">
          {ROADMAP.map((r) => (
            <div key={r.name} className="roadmap__card">
              <span className="roadmap__icon" aria-hidden>{r.icon}</span>
              <span className="roadmap__name">{r.name}</span>
              <span className="roadmap__text">{r.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="gate__engine" aria-labelledby="engine-heading">
        <h2 id="engine-heading" className="gamefront__h2">Under the hood</h2>
        <p className="gate__engine-note">
          No cluster is hiding in a datacenter somewhere: every node, pod and error message is simulated.
        </p>
        <a className="engine-card" href={BLOG_URL} rel="noopener noreferrer" target="_blank">
          <span className="engine-card__bar" aria-hidden>
            <span className="terminal__dot" style={{ background: "#f87171" }} />
            <span className="terminal__dot" style={{ background: "#fbbf24" }} />
            <span className="terminal__dot" style={{ background: "#34d399" }} />
            <span className="terminal__title">kubetopia: engine internals</span>
          </span>
          <span className="engine-card__body">
            <span className="engine-card__line engine-card__line--cmd">$ kubectl explain kubetopia.engine</span>
            <span className="engine-card__line engine-card__line--meta">KIND:     SimulationEngine</span>
            <span className="engine-card__line engine-card__line--meta">VERSION:  kubetopia/v1</span>
            <span className="engine-card__line engine-card__line--desc">
              There is no Kubernetes behind this game. The control loop, the scheduler, the pod
              lifecycle and the console are all hand-written TypeScript: one tick a second, forever
              nudging the cluster from what it is toward what you asked for.
            </span>
            <span className="engine-card__line engine-card__line--meta">FIELDS:</span>
            {ENGINE_FIELDS.map((f) => (
              <span key={f.name} className="engine-card__field">
                <span className="engine-card__field-name">{f.name}</span>
                <span className="engine-card__field-text">{f.text}</span>
              </span>
            ))}
          </span>
          <span className="engine-card__foot">
            <span className="engine-card__prompt">$</span>
            <span className="engine-card__cta">read “{BLOG_TITLE}”</span>
            <span className="engine-card__host">geethsandaru.com · 15 min ↗</span>
          </span>
        </a>
        <a className="engine-card" href={ENGINE_NPM_URL} rel="noopener noreferrer" target="_blank">
          <span className="engine-card__bar" aria-hidden>
            <span className="terminal__dot" style={{ background: "#f87171" }} />
            <span className="terminal__dot" style={{ background: "#fbbf24" }} />
            <span className="terminal__dot" style={{ background: "#34d399" }} />
            <span className="terminal__title">kube-engine: npm package</span>
          </span>
          <span className="engine-card__body">
            <span className="engine-card__line engine-card__line--cmd">$ npm view {enginePkg.name}</span>
            <span className="engine-card__line engine-card__line--meta">
              {enginePkg.name}@{enginePkg.version} | {enginePkg.license} | deps: {Object.keys(enginePkg.dependencies).length}
            </span>
            <span className="engine-card__line engine-card__line--desc">
              Take the engine home. The simulator behind this game is an open-source npm package, so you
              can run the same cluster in your own project: plain TypeScript for browsers and Node, with
              no framework and no network.
            </span>
            <span className="engine-card__line engine-card__line--meta">EXPORTS:</span>
            {PACKAGE_EXPORTS.map((f) => (
              <span key={f.name} className="engine-card__field">
                <span className="engine-card__field-name">{f.name}</span>
                <span className="engine-card__field-text">{f.text}</span>
              </span>
            ))}
          </span>
          <span className="engine-card__foot">
            <span className="engine-card__prompt">$</span>
            <span className="engine-card__cta">npm install {enginePkg.name}</span>
            <span className="engine-card__host">npmjs.com ↗</span>
          </span>
        </a>
        <p className="gate__engine-source">
          Want to read the code or add a command? The engine lives in{" "}
          <a href={ENGINE_REPO_URL} rel="noopener noreferrer" target="_blank">CuriouserLabs/kube-engine</a> on GitHub.
        </p>
      </section>

      <section className="gate__guild">
        <div className="guild-sign">
          <span className="guild-sign__icon" aria-hidden>🗺️</span>
          <div>
            <p className="guild-sign__title">Questing toward the real CKA/CKAD?</p>
            <p className="guild-sign__text">
              The <a href="https://kubequest.org" rel="noopener noreferrer" target="_blank">KubeQuest guild hall</a>{" "}
              builds your free study plan and tracks your progress. One sign-in works for both worlds.
            </p>
          </div>
        </div>
      </section>

      <footer className="gamefront__footer">
        <p>
          Kubetopia is a learning simulator: the cluster is simulated, the incidents are real-world
          patterns. Part of{" "}
          <a href="https://kubequest.org" rel="noopener noreferrer" target="_blank">KubeQuest</a>. Pairs well with the
          official{" "}
          <a href="https://kubernetes.io/docs/home/" rel="noopener noreferrer" target="_blank">
            Kubernetes documentation
          </a>.
        </p>
      </footer>
    </main>
  );
}
