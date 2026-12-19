"use client";

import { useLayoutEffect, useRef } from "react";
import { useGameStore } from "@/store/gameStore";
import { useViewStore, type ClusterView } from "@/store/viewStore";

const OPTIONS: { view: ClusterView; icon: string; label: string; title: string }[] = [
  { view: "village", icon: "🏝️", label: "Village", title: "Village: the cartoon 3D town (console: view village)" },
  {
    view: "blueprint",
    icon: "📐",
    label: "Blueprint",
    title: "Blueprint: Elowen's architecture diagram of the same cluster (console: view blueprint)",
  },
];

/**
 * Segmented pill in the HUD that switches how the cluster is drawn, with a
 * one-time hint under it on the player's first mission.
 */
export default function ViewToggle() {
  const view = useViewStore((s) => s.view);
  const setView = useViewStore((s) => s.setView);
  const hydrated = useViewStore((s) => s.hydrated);
  const hintDismissed = useViewStore((s) => s.hintDismissed);
  const dismissHint = useViewStore((s) => s.dismissHint);
  // Wait for the intro story to be closed, so the hint isn't hidden behind it.
  const storyOpen = useGameStore((s) => s.dialogs.length > 0);
  const showHint = hydrated && !hintDismissed && !storyOpen;

  // Report the open hint's height to the HUD as --view-hint-h. A HUD that
  // wraps onto two rows uses it to move its second row (the clock, score and
  // Sign in) below the hint; see `.hud:has(.view-hint)` in globals.css.
  const hintRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const hint = hintRef.current;
    const hud = hint?.closest<HTMLElement>(".hud");
    if (!hint || !hud) return;
    const report = () => hud.style.setProperty("--view-hint-h", `${hint.offsetHeight}px`);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(hint);
    return () => {
      ro.disconnect();
      hud.style.removeProperty("--view-hint-h");
    };
  }, [showHint]);

  return (
    <div className="view-toggle-wrap">
      <div className="view-toggle" role="group" aria-label="Cluster view">
        {OPTIONS.map((o) => (
          <button
            key={o.view}
            type="button"
            className={`view-toggle__btn ${view === o.view ? "view-toggle__btn--active" : ""}`}
            aria-pressed={view === o.view}
            title={o.title}
            onClick={() => setView(o.view)}
          >
            <span aria-hidden>{o.icon}</span>
            <span className="view-toggle__label">{o.label}</span>
          </button>
        ))}
      </div>
      {/* The live region stays mounted so the hint is announced when it appears. */}
      <div className="view-hint-region" role="status">
        {showHint && (
          <div className="view-hint" ref={hintRef}>
            <p className="view-hint__text">
              {view === "blueprint" ? (
                <>📐 You&apos;re looking at Elowen&apos;s Blueprint. Switch to the 🏝️ Village (or back) here any time, or type </>
              ) : (
                <>🏝️ You&apos;re looking at the Village. Switch to Elowen&apos;s 📐 Blueprint (or back) here any time, or type </>
              )}
              <code>view {view === "blueprint" ? "village" : "blueprint"}</code> in the console.
            </p>
            <button type="button" className="view-hint__close" aria-label="Close hint" onClick={dismissHint}>
              ✕
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
