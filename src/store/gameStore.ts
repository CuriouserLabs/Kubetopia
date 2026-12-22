"use client";

import { create } from "zustand";
import {
  applyYaml,
  type Cluster,
  type EditorRequest,
  KUBECTL_HELP,
  ManifestError,
  runKubectl,
  serviceHealth,
  SIMULATOR_NOTES,
  tick as engineTick,
} from "@curiouserlabs/kube-engine";
import { getLevel, levelsForTrack, TIME_BONUS_PER_TICK, trackOf } from "@/lib/levels";
import { eventDue } from "@/lib/levels/helpers";
import type { CommandEntry, LevelDef, SpeakerId } from "@/lib/levels/types";
import { mergeProgress, syncCloudProgress } from "@/lib/firebase/progress";
import { recordCampaignRun, updateCampaignStanding } from "@/lib/online/campaignRuns";
import { parseViewCommand, useViewStore } from "./viewStore";

/** The console's `help`: the engine's kubectl reference plus the game's own commands. */
const HELP_TEXT = `Kubetopia console — supported commands
${KUBECTL_HELP}
  ls        — list blueprint files in this mission
  cat <file> — print a blueprint file
  hint      — nudge for the current objective
  view blueprint|village — switch between the architecture diagram and the town
  clear     — clear the console
  help      — this text
Tip: "k" works as a shortcut for "kubectl". Press Tab to complete names.
${SIMULATOR_NOTES}`;

export interface TerminalLine {
  kind: "cmd" | "out" | "err" | "sys";
  text: string;
}

export interface Dialog {
  title: string;
  body: string;
  speaker?: SpeakerId;
}

export interface Notice {
  id: number;
  text: string;
}

export interface Progress {
  unlocked: number;
  bestScores: Record<number, number>;
  stars: Record<number, number>;
  /** Fastest clear per level, in sim ticks (lower is better). */
  bestTimes?: Record<number, number>;
  /** Levels cleared at least once without using any hints. */
  cleanClears?: Record<number, boolean>;
}

const PROGRESS_KEY = "kubequest-progress-v1";

function loadProgress(): Progress {
  if (typeof window === "undefined") return { unlocked: 1, bestScores: {}, stars: {} };
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (raw) return { unlocked: 1, bestScores: {}, stars: {}, ...JSON.parse(raw) };
  } catch {
    /* corrupted progress — start fresh */
  }
  return { unlocked: 1, bestScores: {}, stars: {} };
}

function saveProgress(p: Progress) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    /* storage full/blocked — progress just won't persist */
  }
}

/** Town happiness target (0..1): how well services are actually serving. */
function happinessTarget(cluster: Cluster): number {
  if (cluster.services.length === 0) return 1;
  let weight = 0;
  let sum = 0;
  for (const svc of cluster.services) {
    const critical = cluster.deployments.some(
      (d) => d.app === svc.selectorApp && d.critical
    );
    const w = critical ? 2 : 1;
    weight += w;
    sum += serviceHealth(cluster, svc.name) * w;
  }
  return weight === 0 ? 1 : sum / weight;
}

let noticeId = 0;

export interface EditorState extends EditorRequest {
  error?: string;
}

export interface GameState {
  level: LevelDef | null;
  cluster: Cluster | null;
  commands: CommandEntry[];
  terminal: TerminalLine[];
  completed: string[];
  /** Tick at which each objective was completed (drives early scripted events). */
  completedAt: Record<string, number>;
  firedEvents: number[];
  score: number;
  happiness: number;
  dialogs: Dialog[];
  notices: Notice[];
  levelComplete: boolean;
  /** Tick the mission was won at: the score, stars and clock stop here. */
  wonAtTick: number;
  /** The result card is up. It waits OUTRO_TICKS after the win (see stepTick). */
  showComplete: boolean;
  finalStars: number;
  timeBonus: number;
  paused: boolean;
  progress: Progress;
  /** How many times the player asked for a hint this run (tracked per level). */
  hintsUsed: number;
  /** Blueprint files available to apply/cat in the current level. */
  files: Record<string, string>;
  /** Open YAML editor modal, if any. */
  editor: EditorState | null;

  startLevel: (id: number) => void;
  stepTick: () => void;
  /** Fold synced progress into the local save (never loses a newer local clear). */
  adoptProgress: (p: Progress) => void;
  runCommand: (raw: string) => void;
  applyEditor: (content: string) => void;
  closeEditor: () => void;
  dismissDialog: () => void;
  expireNotice: (id: number) => void;
  exitLevel: () => void;
}

/**
 * Seconds the cluster keeps running after a win before the result card shows:
 * long enough for a pod to finish terminating and the diagram to settle.
 */
export const OUTRO_TICKS = 4;

/** Happiness eases toward how well services are serving. */
function easeHappiness(current: number, cluster: Cluster): number {
  const target = happinessTarget(cluster) * 100;
  return Math.max(0, Math.min(100, current + (target - current) * 0.08));
}

export const useGameStore = create<GameState>((set, get) => ({
  level: null,
  cluster: null,
  commands: [],
  terminal: [],
  completed: [],
  completedAt: {},
  firedEvents: [],
  score: 0,
  happiness: 80,
  dialogs: [],
  notices: [],
  levelComplete: false,
  wonAtTick: 0,
  showComplete: false,
  finalStars: 0,
  timeBonus: 0,
  paused: true,
  progress: loadProgress(),
  hintsUsed: 0,
  files: {},
  editor: null,

  startLevel: (id) => {
    const level = getLevel(id);
    if (!level) return;
    set({
      level,
      cluster: level.buildCluster(),
      commands: [],
      terminal: [
        { kind: "sys", text: `── ${level.name} ──` },
        { kind: "sys", text: 'Type "help" for the command reference, "hint" if you get stuck.' },
      ],
      completed: [],
      completedAt: {},
      firedEvents: [],
      score: 0,
      happiness: 80,
      dialogs: level.story.map((page, i) => ({
        title: page.title ?? (i === 0 ? level.name : "…"),
        body: page.text,
        speaker: page.speaker,
      })),
      notices: [],
      levelComplete: false,
      wonAtTick: 0,
      showComplete: false,
      finalStars: 0,
      timeBonus: 0,
      paused: true, // unpaused when intro dialogs are dismissed
      hintsUsed: 0,
      files: { ...(level.files ?? {}) },
      editor: null,
    });
  },

  stepTick: () => {
    const s = get();
    // The clock stops while the YAML editor is open: reading a manifest is not
    // a race, and a story pop-up must never land on top of half-typed YAML.
    if (!s.cluster || !s.level || s.paused || s.showComplete || s.editor) return;
    const cluster = s.cluster;
    engineTick(cluster);

    // Outro: the mission is won and its score is final, but the cluster keeps
    // running a few more seconds so the winning command's effect can play out
    // (old pods terminating, traffic moving) before the result card covers it.
    // No scripted events or objectives here.
    if (s.levelComplete) {
      set({
        cluster: { ...cluster },
        happiness: easeHappiness(s.happiness, cluster),
        showComplete: cluster.tick >= s.wonAtTick + OUTRO_TICKS,
      });
      return;
    }

    // Scripted events — at their tick, or early once their objective is done.
    const dialogs = [...s.dialogs];
    const firedEvents = [...s.firedEvents];
    const terminal = [...s.terminal];
    s.level.events.forEach((ev, i) => {
      if (!firedEvents.includes(i) && eventDue(ev, cluster.tick, s.completedAt)) {
        firedEvents.push(i);
        ev.mutate?.(cluster);
        if (ev.story) {
          dialogs.push({ title: ev.title ?? "Event", body: ev.story, speaker: ev.speaker });
          // Keep a copy in the console so a dismissed pop-up can be re-read.
          terminal.push({ kind: "sys", text: `📟 ${ev.title ?? "Event"} — ${ev.story}` });
        }
      }
    });

    // Objectives (sequential: an objective can only complete after all before it)
    const completed = [...s.completed];
    const completedAt = { ...s.completedAt };
    const notices = [...s.notices];
    let score = s.score;
    const ctx = {
      cluster,
      commands: s.commands,
      tick: cluster.tick,
      firedEvents: firedEvents
        .map((i) => s.level!.events[i].id)
        .filter((id): id is string => id !== undefined),
    };
    for (const obj of s.level.objectives) {
      if (completed.includes(obj.id)) continue;
      if (obj.check(ctx)) {
        completed.push(obj.id);
        completedAt[obj.id] = cluster.tick;
        score += obj.points;
        notices.push({ id: ++noticeId, text: `✅ ${obj.title}  (+${obj.points})` });
      }
      break; // only the first incomplete objective is evaluated
    }

    const happiness = easeHappiness(s.happiness, cluster);

    // Level completion
    let levelComplete: boolean = s.levelComplete;
    let { wonAtTick, finalStars, timeBonus, progress } = s;
    if (!levelComplete && completed.length === s.level.objectives.length) {
      levelComplete = true;
      wonAtTick = cluster.tick;
      timeBonus = Math.max(0, s.level.parTicks - cluster.tick) * TIME_BONUS_PER_TICK;
      score += timeBonus;
      finalStars = cluster.tick <= s.level.parTicks ? 3 : cluster.tick <= s.level.parTicks * 1.6 ? 2 : 1;
      progress = { ...progress };
      // The legacy `unlocked` counter only tracks the original city campaign;
      // other tracks unlock from their stars/bestScores (see isLevelUnlocked).
      if (trackOf(s.level) === "cka") {
        const maxCkaId = Math.max(...levelsForTrack("cka").map((l) => l.id));
        progress.unlocked = Math.max(progress.unlocked, Math.min(maxCkaId, s.level.id + 1));
      }
      progress.bestScores = { ...progress.bestScores, [s.level.id]: Math.max(progress.bestScores[s.level.id] ?? 0, score) };
      progress.stars = { ...progress.stars, [s.level.id]: Math.max(progress.stars[s.level.id] ?? 0, finalStars) };
      // Fastest clear (lower is better) and best-ever hint-free clear.
      const prevBestTime = progress.bestTimes?.[s.level.id];
      progress.bestTimes = {
        ...progress.bestTimes,
        [s.level.id]: prevBestTime === undefined ? cluster.tick : Math.min(prevBestTime, cluster.tick),
      };
      progress.cleanClears = {
        ...progress.cleanClears,
        [s.level.id]: (progress.cleanClears?.[s.level.id] ?? false) || s.hintsUsed === 0,
      };
      saveProgress(progress);
      // Track this attempt against the player's account.
      recordCampaignRun({
        level: s.level,
        score,
        stars: finalStars,
        timeTicks: cluster.tick,
        hintsUsed: s.hintsUsed,
        commandLog: s.commands,
      }); // no-op when signed out
      // Sync first: the leaderboard standing must count the whole cloud save,
      // not just what this browser knows. Resolves to null when signed out.
      const track = trackOf(s.level);
      void syncCloudProgress(progress).then((synced) => {
        if (!synced) return;
        get().adoptProgress(synced);
        updateCampaignStanding(track, synced);
      });
    }

    set({
      cluster: { ...cluster },
      dialogs,
      firedEvents,
      terminal,
      completed,
      completedAt,
      notices,
      score,
      happiness,
      levelComplete,
      wonAtTick,
      finalStars,
      timeBonus,
      progress,
      paused: dialogs.length > 0 ? true : s.paused,
    });
  },

  runCommand: (raw) => {
    const s = get();
    if (!s.cluster || !s.level) return;
    const trimmed = raw.trim();
    if (!trimmed) return;

    const terminal: TerminalLine[] = [...s.terminal, { kind: "cmd", text: `$ ${trimmed}` }];

    if (trimmed === "clear") {
      set({ terminal: [] });
      return;
    }
    if (["help", "kubectl help", "kubectl --help", "k help", "k --help"].includes(trimmed)) {
      set({ terminal: [...terminal, { kind: "out", text: HELP_TEXT }] });
      return;
    }
    if (trimmed === "hint") {
      const next = s.level.objectives.find((o) => !s.completed.includes(o.id));
      set({
        // Count hints even after all objectives are done — a hint is a hint;
        // the leaderboard rewards clean, hint-free clears.
        hintsUsed: s.hintsUsed + 1,
        terminal: [
          ...terminal,
          { kind: "sys", text: next ? `💡 ${next.hint}` : "💡 All objectives complete — enjoy the view!" },
        ],
      });
      return;
    }
    // `view …` switches between the village and the Blueprint. It is a console
    // convenience, not kubectl: never recorded in `commands`, so it can't
    // affect objectives.
    const viewCmd = parseViewCommand(trimmed);
    if (viewCmd) {
      if ("error" in viewCmd) {
        set({ terminal: [...terminal, { kind: "err", text: viewCmd.error }] });
        return;
      }
      const views = useViewStore.getState();
      const next = viewCmd.target === "toggle" ? (views.view === "village" ? "blueprint" : "village") : viewCmd.target;
      views.setView(next);
      set({
        terminal: [
          ...terminal,
          {
            kind: "sys",
            text: next === "blueprint" ? "📐 Blueprint view: Elowen's architecture diagram of the cluster." : "🏝️ Village view: back to the town.",
          },
        ],
      });
      return;
    }
    if (trimmed === "ls") {
      const names = Object.keys(s.files);
      set({
        terminal: [...terminal, { kind: "out", text: names.length > 0 ? names.join("\n") : "(no blueprint files in this mission)" }],
      });
      return;
    }
    if (trimmed.startsWith("cat ")) {
      const name = trimmed.slice(4).trim();
      const content = s.files[name];
      set({
        terminal: [
          ...terminal,
          content !== undefined
            ? { kind: "out", text: content }
            : { kind: "err", text: `cat: ${name}: No such file. Try "ls".` },
        ],
      });
      return;
    }

    const result = runKubectl(s.cluster, trimmed, s.files);
    // Record whether kubectl accepted it: a rejected command (typo, NotFound)
    // must not tick off a "run this command" objective.
    const commands = [...s.commands, { raw: trimmed, tick: s.cluster.tick, ok: result.ok }];
    terminal.push({ kind: result.ok ? "out" : "err", text: result.output });
    if (terminal.length > 200) terminal.splice(0, terminal.length - 200);
    set({
      terminal,
      commands,
      cluster: { ...s.cluster },
      editor: result.editor ? { ...result.editor } : s.editor,
    });
  },

  applyEditor: (content) => {
    const s = get();
    if (!s.cluster || !s.editor) return;
    try {
      const output = applyYaml(s.cluster, content, s.editor.resource);
      const files = s.editor.filename ? { ...s.files, [s.editor.filename]: content } : s.files;
      set({
        cluster: { ...s.cluster },
        files,
        editor: null,
        terminal: [...s.terminal, { kind: "out", text: output }],
      });
    } catch (e) {
      if (e instanceof ManifestError) {
        set({ editor: { ...s.editor, content, error: e.message } });
      } else {
        set({ editor: { ...s.editor, content, error: "unexpected error applying manifest" } });
      }
    }
  },

  closeEditor: () => {
    const s = get();
    set({
      editor: null,
      terminal: [...s.terminal, { kind: "sys", text: "Edit cancelled — no changes applied." }],
    });
  },

  adoptProgress: (p) => {
    const progress = mergeProgress(get().progress, p);
    saveProgress(progress);
    set({ progress });
  },

  dismissDialog: () => {
    const s = get();
    const dialogs = s.dialogs.slice(1);
    set({ dialogs, paused: dialogs.length > 0 });
  },

  expireNotice: (id) => {
    set({ notices: get().notices.filter((n) => n.id !== id) });
  },

  exitLevel: () => {
    set({
      level: null,
      cluster: null,
      paused: true,
      levelComplete: false,
      showComplete: false,
      dialogs: [],
      notices: [],
    });
  },
}));
