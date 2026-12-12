import { memo } from "react";
import { gearPath, type Pt } from "@/lib/diagram/geometry";
import type { BlueprintLayout } from "@/lib/diagram/layout";
import { BP } from "@/lib/diagram/palette";
import { Panel } from "./Panels";

interface Props {
  layout: BlueprintLayout;
  nodeName: string | null;
  ready: boolean;
  objectCount: number;
  queued: number;
  queueOverflow: number;
  reconciling: boolean;
}

function OrganLabel({ at, r, name, sub, subClass = "" }: { at: Pt; r: number; name: string; sub: string; subClass?: string }) {
  return (
    <>
      <text x={at.x} y={at.y + r + 17} textAnchor="middle" className="bp-t-organ">
        {name}
      </text>
      <text x={at.x} y={at.y + r + 31} textAnchor="middle" className={`bp-t-small ${subClass}`}>
        {sub}
      </text>
    </>
  );
}

/** etcd: a stack of glowing discs (the cluster's key-value store). */
function Etcd({ at, r, objects }: { at: Pt; r: number; objects: number }) {
  const w = r * 1.5;
  const h = r * 1.7;
  const top = at.y - h / 2;
  const ry = r * 0.32;
  return (
    <g className="bp-organ bp-organ--etcd">
      <title>{`etcd: the cluster's database. Every object the api-server accepts is stored here (${objects} objects).`}</title>
      <ellipse cx={at.x} cy={at.y} rx={r * 1.15} ry={r * 1.15} fill={BP.amber} opacity={0.08} />
      <path
        d={`M${at.x - w / 2},${top} L${at.x - w / 2},${top + h} A${w / 2},${ry} 0 0 0 ${at.x + w / 2},${top + h} L${at.x + w / 2},${top}`}
        className="bp-etcd__body"
      />
      {[0.36, 0.68].map((f) => (
        <path key={f} d={`M${at.x - w / 2},${top + h * f} A${w / 2},${ry} 0 0 0 ${at.x + w / 2},${top + h * f}`} className="bp-etcd__band" />
      ))}
      <ellipse cx={at.x} cy={top} rx={w / 2} ry={ry} className="bp-etcd__lid" />
    </g>
  );
}

/** kube-apiserver: the hub every component (and kubectl) talks to. */
function ApiServer({ at, r }: { at: Pt; r: number }) {
  return (
    <g className="bp-organ bp-organ--api">
      <title>kube-apiserver: the front door. kubectl, the scheduler, controllers and every kubelet talk only to it.</title>
      <circle cx={at.x} cy={at.y} r={r + 6} className="bp-api__ring" />
      <circle cx={at.x} cy={at.y} r={r} fill="url(#bp-api-fill)" stroke="#93c5fd" strokeWidth={2} />
      <text x={at.x} y={at.y + r * 0.36} textAnchor="middle" className="bp-api__wheel" fontSize={r * 1.15}>
        ☸
      </text>
    </g>
  );
}

/** kube-controller-manager: gears that turn while it reconciles. */
function Controllers({ at, r, busy }: { at: Pt; r: number; busy: boolean }) {
  return (
    <g className={`bp-organ bp-organ--ctrl ${busy ? "bp-organ--busy" : ""}`}>
      <title>{`kube-controller-manager: keeps actual state matching desired state (e.g. creates pods until a Deployment has its replicas). ${busy ? "Reconciling now." : "In sync."}`}</title>
      <circle cx={at.x} cy={at.y} r={r} fill="#0b2a2a" stroke={BP.tealDeep} strokeWidth={2} />
      <g transform={`translate(${at.x - r * 0.22} ${at.y - r * 0.12})`}>
        <path d={gearPath(r * 0.5, r * 0.36, 8)} className="bp-gear bp-gear--big" />
        <circle r={r * 0.15} fill="#0b2a2a" />
      </g>
      <g transform={`translate(${at.x + r * 0.42} ${at.y + r * 0.38})`}>
        <path d={gearPath(r * 0.3, r * 0.2, 6)} className="bp-gear bp-gear--small" />
      </g>
    </g>
  );
}

/** kube-scheduler: a radar that sweeps while pods wait for a node. */
function Scheduler({ at, r, busy }: { at: Pt; r: number; busy: boolean }) {
  return (
    <g className={`bp-organ bp-organ--sched ${busy ? "bp-organ--busy" : ""}`}>
      <title>{`kube-scheduler: picks a node with free CPU/memory for every unscheduled pod. ${busy ? "Pods are waiting." : "Queue empty."}`}</title>
      <circle cx={at.x} cy={at.y} r={r} fill="url(#bp-radar-fill)" stroke="#818cf8" strokeWidth={2} />
      <circle cx={at.x} cy={at.y} r={r * 0.55} className="bp-radar__ring" />
      <path d={`M${at.x - r},${at.y} H${at.x + r} M${at.x},${at.y - r} V${at.y + r}`} className="bp-radar__ring" />
      <g className="bp-radar__sweep" style={{ transformOrigin: `${at.x}px ${at.y}px` }}>
        <path d={`M${at.x},${at.y} L${at.x + r},${at.y} A${r},${r} 0 0 0 ${at.x + r * Math.cos(-0.9)},${at.y + r * Math.sin(-0.9)} Z`} fill="url(#bp-sweep)" />
      </g>
      <circle cx={at.x} cy={at.y} r={2.5} fill="#c7d2fe" />
    </g>
  );
}

export const ControlPlane = memo(function ControlPlane({ layout, nodeName, ready, objectCount, queued, queueOverflow, reconciling }: Props) {
  const { controlPlane: box, organs, queue } = layout;
  const r = organs.r;
  const compact = layout.mode === "compact" || box.w < 420;
  return (
    <g>
      {/* scheduling queue hangs under the scheduler */}
      <path d={layout.wires.bus.queue} className="bp-wire bp-wire--bus" />
      <Panel box={queue} radius={14} accent="#4338ca" dashed className="bp-queue">
        <title>Scheduling queue: pods that exist but have no node yet (phase Pending)</title>
        <text x={queue.x + 14} y={queue.y + 21} className="bp-t-chip bp-t-lavender">
          ⏳ queue
        </text>
        <text x={queue.x + 14} y={queue.y + 37} className="bp-t-small">
          {queued === 0 ? "empty" : `${queued} waiting`}
        </text>
        {queueOverflow > 0 && (
          <text x={queue.overflowAt.x} y={queue.overflowAt.y + 4} textAnchor="middle" className="bp-t-count bp-t-lavender">
            +{queueOverflow}
          </text>
        )}
      </Panel>

      <Panel box={box} radius={20} accent={BP.k8s} className="bp-cp">
        {/* Title, node and LED stay on the left: the kubectl line enters top-right. */}
        <circle cx={box.x + 22} cy={box.y + 19} r={5} className={`bp-led ${ready ? "bp-led--ok" : "bp-led--bad"}`}>
          <title>{ready ? "control-plane node Ready" : "control-plane node NotReady"}</title>
        </circle>
        <text x={box.x + 34} y={box.y + 23} className="bp-t-title bp-t-cp">
          CONTROL PLANE
          {!compact && nodeName && (
            <tspan className="bp-t-subtitle" dx={8}>
              {nodeName}
            </tspan>
          )}
        </text>

        {/* bus: everything talks to the api-server */}
        <path d={layout.wires.bus.etcd} className="bp-wire bp-wire--bus" />
        <path d={layout.wires.bus.controllers} className="bp-wire bp-wire--bus" />
        <path d={layout.wires.bus.scheduler} className="bp-wire bp-wire--bus" />

        <Etcd at={organs.etcd} r={r} objects={objectCount} />
        <OrganLabel at={organs.etcd} r={r} name="etcd" sub={`${objectCount} objects`} />
        {/* Short labels so neighbours never collide; tooltips carry the full names. */}
        <ApiServer at={organs.apiserver} r={r} />
        <OrganLabel at={organs.apiserver} r={r} name="api-server" sub="serving" subClass="bp-t-ok" />
        <Controllers at={organs.controllers} r={r} busy={reconciling} />
        <OrganLabel
          at={organs.controllers}
          r={r}
          name="controllers"
          sub={reconciling ? "reconciling" : "in sync"}
          subClass={reconciling ? "bp-t-teal" : ""}
        />
        <Scheduler at={organs.scheduler} r={r} busy={queued > 0} />
        <OrganLabel at={organs.scheduler} r={r} name="scheduler" sub={queued > 0 ? `${queued} queued` : "idle"} subClass={queued > 0 ? "bp-t-lavender" : ""} />
      </Panel>
    </g>
  );
});
