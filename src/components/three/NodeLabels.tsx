"use client";

import { useCallback, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useGameStore } from "@/store/gameStore";
import type { K8sNode } from "@curiouserlabs/kube-engine";

/**
 * Node name/status labels for the village.
 *
 * The labels are plain DOM in the page's own React tree, laid over the canvas
 * and moved every frame to where each building's label anchor projects. They
 * used to be drei `<Html>`, which gives every label its own React root and
 * unmounts it synchronously inside the 3D reconciler's commit. Switching
 * missions in-app swapped the buildings mid-commit and that teardown threw a
 * `removeChild` NotFoundError (issue #65). One overlay means no extra roots.
 */
export interface LabelRegistry {
  /** Where each node's label sits in the scene, keyed by node name. */
  anchors: Map<string, THREE.Object3D>;
  /** Each node's label element in the overlay, keyed by node name. */
  elements: Map<string, HTMLDivElement>;
}

/** One registry per scene, shared by the buildings, the projector and the overlay. */
export function useLabelRegistry(): LabelRegistry {
  const [registry] = useState<LabelRegistry>(() => ({ anchors: new Map(), elements: new Map() }));
  return registry;
}

/** Ref callback that keeps `map[key]` pointing at the mounted instance. */
function useRegister<T>(map: Map<string, T>, key: string) {
  return useCallback(
    (instance: T | null) => {
      if (!instance) return;
      map.set(key, instance);
      return () => {
        if (map.get(key) === instance) map.delete(key);
      };
    },
    [map, key]
  );
}

/** An invisible point in a building where its label is pinned. */
export function LabelAnchor({
  registry,
  name,
  position,
}: {
  registry: LabelRegistry;
  name: string;
  position: [number, number, number];
}) {
  const ref = useRegister<THREE.Object3D>(registry.anchors, name);
  return <object3D ref={ref} position={position} />;
}

/** Labels keep their on-screen size at this camera distance (as drei's `distanceFactor`). */
const DISTANCE_FACTOR = 14;

const anchorPos = new THREE.Vector3();
const cameraPos = new THREE.Vector3();
const cameraDir = new THREE.Vector3();
const toAnchor = new THREE.Vector3();
const projected = new THREE.Vector3();

/** Move every overlay label to where its anchor projects on screen this frame. */
function projectLabels(registry: LabelRegistry, camera: THREE.Camera, size: { width: number; height: number }) {
  camera.updateMatrixWorld();
  cameraPos.setFromMatrixPosition(camera.matrixWorld);
  camera.getWorldDirection(cameraDir);
  const fov = (camera as THREE.PerspectiveCamera).isPerspectiveCamera
    ? ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 180
    : null;

  for (const [name, el] of registry.elements) {
    const anchor = registry.anchors.get(name);
    if (!anchor) {
      el.style.display = "none";
      continue;
    }
    anchor.updateWorldMatrix(true, false);
    anchorPos.setFromMatrixPosition(anchor.matrixWorld);
    toAnchor.subVectors(anchorPos, cameraPos);
    if (toAnchor.dot(cameraDir) <= 0) {
      el.style.display = "none";
      continue;
    }
    const dist = toAnchor.length();
    projected.copy(anchorPos).project(camera);
    const x = (projected.x + 1) * 0.5 * size.width;
    const y = (1 - projected.y) * 0.5 * size.height;
    const scale = fov === null ? 1 : DISTANCE_FACTOR / (2 * Math.tan(fov / 2) * dist);
    el.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
    // Nearer labels on top.
    el.style.zIndex = String(Math.max(0, Math.round(10000 - dist * 100)));
    el.style.display = "block";
  }
}

/** Lives inside the Canvas: re-projects the overlay labels every frame. */
export function LabelProjector({ registry }: { registry: LabelRegistry }) {
  useFrame(({ camera, size }) => projectLabels(registry, camera, size));
  return null;
}

function statusText(node: K8sNode): string {
  if (node.status === "NotReady") return "🔥 NotReady";
  if (node.cordoned) return "🚧 cordoned";
  return node.roles === "control-plane" ? "🧠 control" : "✅ Ready";
}

function NodeLabel({ registry, node }: { registry: LabelRegistry; node: K8sNode }) {
  const ref = useRegister<HTMLDivElement>(registry.elements, node.name);
  const down = node.status === "NotReady";
  return (
    <div ref={ref} className="node-label-anchor">
      <div className={`node-label ${down ? "node-label--down" : ""}`}>
        <span className="node-label__name">{node.name}</span>
        <span className="node-label__status">{statusText(node)}</span>
      </div>
    </div>
  );
}

/** Lives outside the Canvas, over it: one label per node of the current cluster. */
export function NodeLabelOverlay({ registry }: { registry: LabelRegistry }) {
  // Subscribe to the cluster itself: the engine mutates nodes in place and
  // publishes each change as a new (shallow-copied) cluster object.
  const cluster = useGameStore((s) => s.cluster);
  if (!cluster) return null;
  return (
    <div className="node-labels">
      {cluster.nodes.map((node) => (
        <NodeLabel key={node.name} registry={registry} node={node} />
      ))}
    </div>
  );
}
