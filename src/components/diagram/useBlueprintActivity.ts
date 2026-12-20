"use client";

import { useCallback, useEffect, useState } from "react";
import {
  admitEffects,
  advanceTrace,
  classifyCommand,
  classifyEvent,
  clusterLookup,
  planEffects,
  reactionDelay,
  startApplyTrace,
  startTrace,
  WRITE_LANDS_MS,
  type EffectSpec,
  type Trace,
} from "@/lib/diagram/activity";
import type { ClusterEvent } from "@curiouserlabs/kube-engine";
import { useGameStore, type GameState } from "@/store/gameStore";

export type LiveEffect = EffectSpec & { id: number };

/** Most effects alive at once (see admitEffects). */
const EFFECT_CAP = 24;

/**
 * Watches the game store for NEW activity (commands, cluster events, scripted
 * incidents) and turns it into effects and the kubectl trace.
 *
 * Everything that already happened when the Blueprint mounts is marked as
 * seen, so opening the Blueprint mid-mission never replays history:
 *  - commands by count (the log only grows during a run);
 *  - events by object identity (the engine trims the array at 60 entries,
 *    so indices are unreliable, but each event object is created once);
 *  - incidents by the length of `firedEvents`.
 * A new run (a fresh events array, or shorter logs) re-seeds silently.
 */
export function useBlueprintActivity() {
  const [effects, setEffects] = useState<LiveEffect[]>([]);
  const [trace, setTrace] = useState<Trace | null>(null);

  useEffect(() => {
    const seen = new WeakSet<ClusterEvent>();
    let events: ClusterEvent[] | null = null;
    let commandCount = 0;
    let firedCount = 0;
    let nextId = 1;
    let seq = 0;
    let current: Trace | null = null;
    // When the latest write reaches etcd (performance.now() ms). The engine
    // ticks every second, so the cluster's reaction usually arrives while the
    // write packet is still travelling: it waits until then.
    let writeLandsAt = 0;

    const seed = (s: GameState) => {
      events = s.cluster?.events ?? null;
      events?.forEach((e) => seen.add(e));
      commandCount = s.commands.length;
      firedCount = s.firedEvents.length;
    };
    seed(useGameStore.getState());

    return useGameStore.subscribe((s, prev) => {
      const cluster = s.cluster;
      if (!cluster) return;
      if (cluster.events !== events || s.commands.length < commandCount || s.firedEvents.length < firedCount) {
        seed(s);
        current = null;
        setTrace(null);
        setEffects([]);
        return;
      }

      const newCommands = s.commands.slice(commandCount);
      commandCount = s.commands.length;
      const fresh = cluster.events.filter((e) => !seen.has(e));
      fresh.forEach((e) => seen.add(e));
      const newFired = s.firedEvents.slice(firedCount);
      firedCount = s.firedEvents.length;
      if (newCommands.length === 0 && fresh.length === 0 && newFired.length === 0) return;

      const lookup = clusterLookup(cluster);
      // runCommand appends the command's output as the console's last line.
      const last = s.terminal[s.terminal.length - 1];
      const lastOutput = last && (last.kind === "out" || last.kind === "err") ? last.text : undefined;
      const commands = newCommands.map((c, i) => classifyCommand(c.raw, c.ok !== false, i === newCommands.length - 1 ? lastOutput : undefined));
      const evs = fresh.map(classifyEvent);
      const incidents = newFired
        .map((i) => s.level?.events[i])
        .filter((ev) => ev?.mutate)
        .map((ev) => ev?.title ?? "Incident");
      const applied = !!prev.editor && !s.editor && evs.some((e) => e.kind === "applied");
      const now = performance.now();
      const batch = { commands, events: evs, incidents, applied, reactAfter: Math.max(0, writeLandsAt - now) };
      const hold = reactionDelay(batch);
      if (applied || commands.some((c) => c.cls === "write")) writeLandsAt = now + WRITE_LANDS_MS;

      const specs = planEffects(batch, lookup).map((spec) => ({ ...spec, id: nextId++ }));
      if (specs.length > 0) {
        setEffects((list) => {
          const admitted = admitEffects(list.length, specs, EFFECT_CAP);
          return admitted.length > 0 ? [...list, ...admitted] : list;
        });
      }

      let next = current;
      const lastCommand = commands[commands.length - 1];
      if (lastCommand) next = startTrace(++seq, lastCommand, lookup);
      if (applied && prev.editor) next = startApplyTrace(++seq, prev.editor.title, evs);
      if (next && evs.length > 0) next = advanceTrace(next, evs, lookup, hold);
      if (next !== current) {
        current = next;
        setTrace(next);
      }
    });
  }, []);

  const done = useCallback((id: number) => setEffects((list) => list.filter((e) => e.id !== id)), []);
  return { effects, trace, done };
}
