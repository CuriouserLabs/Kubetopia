"use client";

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

/** Segmented pill in the HUD that switches how the cluster is drawn. */
export default function ViewToggle() {
  const view = useViewStore((s) => s.view);
  const setView = useViewStore((s) => s.setView);
  return (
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
  );
}
