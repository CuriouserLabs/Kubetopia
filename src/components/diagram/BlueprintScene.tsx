"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useGameStore } from "@/store/gameStore";
import { buildBlueprintModel, describeModel } from "@/lib/diagram/model";
import { parseInspectKey, spotlight } from "@/lib/diagram/inspect";
import { layoutBlueprint } from "@/lib/diagram/layout";
import BlueprintDefs from "./BlueprintDefs";
import { ControlPlane } from "./ControlPlane";
import { NodeCard } from "./NodeCard";
import { EffectsLayer } from "./Effects";
import { InspectTip, useInspectTarget } from "./Inspector";
import { Legend } from "./Legend";
import { ConfigShelf, EventTicker, KubectlCard, RegistryChip, TrafficChip, WorkloadDesk } from "./Panels";
import { PodChip } from "./PodChip";
import { NoServices, ServicePill } from "./ServiceLane";
import { useBlueprintActivity } from "./useBlueprintActivity";
import { BackWires, KubectlWire, SelectorWires, TrafficArcs } from "./Wires";

/** Never shrink the diagram below this to fit the height; scroll instead. */
const MIN_FIT = 0.8;

interface Size {
  width: number;
  height: number;
  /** Bottom of the HUD, relative to the top of the scene. */
  topInset: number;
}

/** Track the scene's size and how much of its top the HUD covers. */
function useSceneSize(ref: React.RefObject<HTMLDivElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scene = el.parentElement?.closest(".game__scene") ?? el.parentElement;
    const hud = scene?.querySelector(".hud") ?? null;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      const hudBottom = hud ? hud.getBoundingClientRect().bottom - top : 64;
      setSize((prev) => {
        // client* sizes exclude the (always reserved) scrollbar gutter.
        const next = { width: el.clientWidth, height: el.clientHeight, topInset: Math.max(0, Math.round(hudBottom)) };
        return prev && prev.width === next.width && prev.height === next.height && prev.topInset === next.topInset ? prev : next;
      });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (hud) ro.observe(hud);
    measure();
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Warm amber when the town is happy, cold slate when it is not. */
function moodColor(happiness: number): string {
  const t = Math.max(0, Math.min(1, happiness / 100));
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${mix(100, 251)}, ${mix(116, 191)}, ${mix(139, 36)})`;
}

/**
 * Elowen's Blueprint: the live cluster as an architecture diagram. Rebuilt
 * from the store on every tick; nothing here touches the simulation.
 */
export default function BlueprintScene() {
  const cluster = useGameStore((s) => s.cluster);
  const happiness = useGameStore((s) => s.happiness);
  const paused = useGameStore((s) => s.paused);
  const ref = useRef<HTMLDivElement>(null);
  const size = useSceneSize(ref);
  const { effects, trace, done } = useBlueprintActivity();
  const { active, handlers } = useInspectTarget();
  // The tick when this Blueprint was opened: only pods and events newer than
  // it animate in, so the first paint (and every switch from the village)
  // shows the cluster as it is, without replaying history.
  const [bootTick] = useState(() => useGameStore.getState().cluster?.tick ?? 0);

  const model = useMemo(() => (cluster ? buildBlueprintModel(cluster) : null), [cluster]);
  const layout = useMemo(
    () => (model && size ? layoutBlueprint(model, { width: size.width, topInset: size.topInset, height: size.height }) : null),
    [model, size]
  );

  // Shrink a little to avoid a scrollbar; if it would still scroll at MIN_FIT,
  // keep full size (crisp text) and scroll.
  const ratio = layout && size ? size.height / layout.height : 1;
  const fitScale = ratio >= 1 || ratio < MIN_FIT ? 1 : ratio;
  const servingServices = model ? model.services.filter((s) => s.serving.length > 0).length : 0;
  // Hovering a Deployment or Service spotlights its pods; the rest dims.
  const activeRef = parseInspectKey(active?.key);
  const spot = model ? spotlight(model, activeRef) : null;
  const spotPods = new Set(spot?.pods ?? []);
  const summary = model ? describeModel(model) : "";
  // A fixed DOM order (by creation) so React never moves a pod's element: a
  // moved element would drop its in-flight position transition.
  const pods = useMemo(
    () =>
      model
        ? [...model.pending, ...model.workers.flatMap((n) => n.pods)].sort(
            (a, b) => a.createdAtTick - b.createdAtTick || (a.uid < b.uid ? -1 : 1)
          )
        : [],
    [model]
  );

  return (
    <div className={`bp ${paused ? "bp--paused" : ""}`} ref={ref} style={{ "--bp-mood": moodColor(happiness) } as React.CSSProperties}>
      <div className="bp__stars" aria-hidden />
      <div className="bp__aurora" aria-hidden />
      {/* The same summary, announced when it changes (a node fails, a Service goes dark). */}
      <p className="bp__sr" aria-live="polite">
        {summary}
      </p>
      {model && layout && cluster && (
        <div className="bp__stage" style={{ width: layout.width * fitScale, height: layout.height * fitScale }}>
          <svg
            className={`bp__svg bp__svg--${layout.mode} ${spot ? "bp__svg--spot" : ""}`}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            width={layout.width * fitScale}
            height={layout.height * fitScale}
            role="group"
            aria-roledescription="cluster diagram"
            aria-label={summary}
            {...handlers}
          >
            <BlueprintDefs />
            <BackWires layout={layout} model={model} />

            <RegistryChip box={layout.registry} {...model.registry} />
            <KubectlCard box={layout.kubectl} pointRight={layout.mode === "wide"} trace={trace} />
            <WorkloadDesk layout={layout} model={model} lit={activeRef?.kind === "deployment" ? activeRef.name : null} />
            <ConfigShelf layout={layout} model={model} />
            <ControlPlane
              layout={layout}
              nodeName={model.controlPlane?.name ?? null}
              ready={model.controlPlane?.ready ?? true}
              objectCount={model.objectCount}
              queued={model.pending.length}
              queueOverflow={Math.max(0, model.pending.length - layout.queue.capacity)}
              reconciling={model.reconciling}
            />
            <KubectlWire layout={layout} />

            <TrafficArcs layout={layout} model={model} />
            <TrafficChip box={layout.traffic} up={servingServices} total={model.services.length} />
            {model.services.length === 0 ? (
              <NoServices lane={layout.servicesLane} />
            ) : (
              model.services.map((s, i) => (
                <ServicePill key={s.name} box={layout.services[i]} s={s} lit={activeRef?.kind === "service" && activeRef.name === s.name} />
              ))
            )}

            {model.workers.map((n, i) => (
              <NodeCard
                key={n.name}
                box={layout.nodes[i]}
                ready={n.ready}
                cordoned={n.cordoned}
                cpuRequested={n.cpuRequested}
                cpuCap={n.cpuCap}
                memRequested={n.memRequested}
                memCap={n.memCap}
                silentFor={n.silentFor}
                evictIn={n.evictIn}
                pressure={n.pressure}
                podCount={n.pods.length}
              />
            ))}
            <SelectorWires layout={layout} spot={spot} />

            {/* Pods last, in one layer keyed by uid: moving between the queue and
                a node is a CSS transition of the same element. */}
            <g className="bp-pods">
              {pods.map((p) => {
                const pos = layout.pods[p.uid];
                if (!pos) return null;
                return (
                  <PodChip
                    key={p.uid}
                    name={p.name}
                    x={pos.x}
                    y={pos.y}
                    hidden={pos.hidden}
                    appear={p.createdAtTick > bootTick}
                    phase={p.phase}
                    ready={p.ready}
                    restarts={p.restarts}
                    color={p.color}
                    label={p.label}
                    pulse={p.pulse}
                    monogram={p.monogram}
                    hue={p.hue}
                    nodeName={p.nodeName}
                    image={p.image}
                    reason={p.reason}
                    dim={!!spot && !spotPods.has(p.uid)}
                    lit={!!spot && spotPods.has(p.uid)}
                  />
                );
              })}
            </g>

            {layout.ticker && <EventTicker box={layout.ticker} events={model.events} sinceTick={bootTick} />}
            <EffectsLayer effects={effects} layout={layout} model={model} onDone={done} />
          </svg>
          <InspectTip target={active} cluster={cluster} model={model} layout={layout} scale={fitScale} topInset={size?.topInset ?? 0} />
          <Legend box={layout.legend} scale={fitScale} stageW={layout.width * fitScale} />
        </div>
      )}
    </div>
  );
}
