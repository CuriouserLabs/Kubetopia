"use client";

import { create } from "zustand";

/**
 * How the player sees the cluster: the cartoon 3D village, or Elowen's
 * Blueprint — a live architecture diagram of the very same cluster.
 * Purely presentational: switching never touches the simulation.
 */
export type ClusterView = "village" | "blueprint";

const VIEW_KEY = "kubetopia-view";
const LEGEND_KEY = "kubetopia-blueprint-legend";

function isView(v: unknown): v is ClusterView {
  return v === "village" || v === "blueprint";
}

function persist(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked — the choice just won't persist */
  }
}

interface ViewState {
  view: ClusterView;
  /** False until the saved preference has been read (after mount, SSR-safe). */
  hydrated: boolean;
  /**
   * True once the 3D village has been shown in the current mission. From then
   * on it stays mounted (hidden and paused) so switching back is instant and
   * keeps the camera. Until then three.js is never even downloaded.
   */
  villageMounted: boolean;
  /** The Blueprint's legend is expanded (remembered across visits). */
  legendOpen: boolean;
  /** Read the saved preferences. Idempotent. */
  hydrate: () => void;
  /** Called when a mission screen mounts: forget the previous mission's village. */
  resetForMission: () => void;
  setView: (view: ClusterView) => void;
  toggle: () => void;
  setLegendOpen: (open: boolean) => void;
}

export const useViewStore = create<ViewState>((set, get) => ({
  view: "village",
  hydrated: false,
  villageMounted: false,
  legendOpen: false,

  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    let saved: string | null = null;
    let legend: string | null = null;
    try {
      saved = window.localStorage.getItem(VIEW_KEY);
      legend = window.localStorage.getItem(LEGEND_KEY);
    } catch {
      /* storage blocked — fall back to the village */
    }
    const view = isView(saved) ? saved : "village";
    set({ hydrated: true, view, villageMounted: view === "village", legendOpen: legend === "open" });
  },

  resetForMission: () => set({ villageMounted: get().view === "village" }),

  setView: (view) => {
    persist(VIEW_KEY, view);
    set({ view, villageMounted: get().villageMounted || view === "village" });
  },

  toggle: () => get().setView(get().view === "village" ? "blueprint" : "village"),

  setLegendOpen: (open) => {
    persist(LEGEND_KEY, open ? "open" : "closed");
    set({ legendOpen: open });
  },
}));

/** Parse the console's `view [village|blueprint|toggle]` command. */
export function parseViewCommand(raw: string): { target: ClusterView | "toggle" } | { error: string } | null {
  const m = raw.trim().match(/^view(?:\s+(\S+))?\s*$/i);
  if (!m) return null;
  const arg = (m[1] ?? "toggle").toLowerCase();
  if (arg === "toggle") return { target: "toggle" };
  if (arg === "village" || arg === "town" || arg === "3d") return { target: "village" };
  if (arg === "blueprint" || arg === "diagram" || arg === "bp") return { target: "blueprint" };
  return { error: `view: unknown view "${m[1]}". Try "view blueprint" or "view village".` };
}
