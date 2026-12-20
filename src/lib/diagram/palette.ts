/**
 * Shared colour vocabulary for every view of the cluster — the 3D village's
 * pod crates and the Blueprint's pod chips use the same table, so a red pod
 * means CrashLoopBackOff wherever you look. Pure data, no React.
 */
import type { PodPhase } from "@curiouserlabs/kube-engine";

export interface PodVisual {
  color: string;
  /** Short human label, e.g. "Ready" or "CrashLoop". */
  label: string;
  /** Pulses to draw the eye (something is in progress or wrong). */
  pulse: boolean;
}

export function podVisual(phase: PodPhase, ready: boolean): PodVisual {
  if (phase === "Running" && ready) return { color: "#22c55e", label: "Ready", pulse: false };
  if (phase === "Running") return { color: "#fbbf24", label: "Not ready", pulse: true };
  if (phase === "ContainerCreating") return { color: "#38bdf8", label: "Creating", pulse: true };
  if (phase === "Pending") return { color: "#94a3b8", label: "Pending", pulse: true };
  if (phase === "CrashLoopBackOff") return { color: "#ef4444", label: "CrashLoop", pulse: true };
  if (phase === "ImagePullBackOff") return { color: "#a855f7", label: "ImagePull", pulse: true };
  if (phase === "CreateContainerConfigError") return { color: "#f97316", label: "ConfigError", pulse: true };
  if (phase === "Terminating") return { color: "#6b7280", label: "Terminating", pulse: false };
  return { color: "#475569", label: "Unknown", pulse: true };
}

/** Blueprint chrome, taken from the game-front pages and the console. */
export const BP = {
  ink: "#020617",
  panel: "rgba(9, 18, 38, 0.86)",
  panelSolid: "#0b162c",
  panelBorder: "#1e3a5f",
  panelShadow: "#020617",
  title: "#e0f2fe",
  text: "#cbd5e1",
  muted: "#94a3b8",
  faint: "#64748b",
  k8s: "#326ce5",
  k8sDark: "#1e40af",
  sky: "#7dd3fc",
  amber: "#fbbf24",
  amberDeep: "#f59e0b",
  teal: "#5eead4",
  tealDeep: "#0d9488",
  green: "#4ade80",
  red: "#f87171",
  redText: "#fca5a5",
  violet: "#a855f7",
  orange: "#f97316",
} as const;

/**
 * Pastel hues that tell Deployments apart (monogram ring). Deliberately soft so
 * the pod's phase fill stays the loudest signal.
 */
export const DEPLOYMENT_HUES = ["#93c5fd", "#f9a8d4", "#c4b5fd", "#99f6e4", "#fde68a", "#fdba74", "#a5b4fc", "#bef264"];
