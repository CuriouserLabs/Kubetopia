import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { getDb, getFirebaseAuth } from "./client";
import { getLevel } from "@/lib/levels";
import type { Progress } from "@/store/gameStore";

/**
 * Cloud save for Kubetopia. Lives in its own top-level collection
 * (`kubetopia/{uid}`) so it can never collide with KubeQuest's study-plan
 * data in `users/{uid}` — both apps share the Firebase project.
 */
const COLLECTION = "kubetopia";

export function mergeProgress(a: Progress, b: Progress): Progress {
  const merged: Progress = {
    unlocked: Math.max(a.unlocked, b.unlocked),
    bestScores: { ...a.bestScores },
    stars: { ...a.stars },
    bestTimes: { ...a.bestTimes },
    cleanClears: { ...a.cleanClears },
  };
  for (const [k, v] of Object.entries(b.bestScores)) {
    const key = Number(k);
    merged.bestScores[key] = Math.max(merged.bestScores[key] ?? 0, v);
  }
  for (const [k, v] of Object.entries(b.stars)) {
    const key = Number(k);
    merged.stars[key] = Math.max(merged.stars[key] ?? 0, v);
  }
  // Fastest time wins (lower is better).
  for (const [k, v] of Object.entries(b.bestTimes ?? {})) {
    const key = Number(k);
    const existing = merged.bestTimes![key];
    merged.bestTimes![key] = existing === undefined ? v : Math.min(existing, v);
  }
  // A clean clear anywhere counts as a clean clear.
  for (const [k, v] of Object.entries(b.cleanClears ?? {})) {
    const key = Number(k);
    merged.cleanClears![key] = merged.cleanClears![key] || v;
  }
  return merged;
}

export async function loadCloudProgress(uid: string): Promise<Progress | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, COLLECTION, uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      unlocked: typeof d.unlocked === "number" ? d.unlocked : 1,
      bestScores: d.bestScores ?? {},
      stars: d.stars ?? {},
      bestTimes: d.bestTimes ?? {},
      cleanClears: d.cleanClears ?? {},
    };
  } catch {
    return null; // offline / rules not deployed yet — play continues locally
  }
}

/** Only the entries keyed by a mission that exists. */
function knownMissions<T>(map: Record<number, T>): Record<number, T> {
  return Object.fromEntries(Object.entries(map).filter(([k]) => getLevel(Number(k)) !== undefined));
}

/**
 * The document a cloud save writes: only the fields the Firestore rules allow,
 * and only keys for real missions, whatever an older local save carried.
 */
export function cloudSaveFields(progress: Progress): Partial<Progress> {
  const fields: Partial<Progress> = {
    unlocked: progress.unlocked,
    bestScores: knownMissions(progress.bestScores),
    stars: knownMissions(progress.stars),
  };
  if (progress.bestTimes) fields.bestTimes = knownMissions(progress.bestTimes);
  if (progress.cleanClears) fields.cleanClears = knownMissions(progress.cleanClears);
  return fields;
}

/** Fire-and-forget save; only writes when someone is signed in. */
export function saveCloudProgress(progress: Progress): void {
  const auth = getFirebaseAuth();
  const db = getDb();
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return;
  setDoc(
    doc(db, COLLECTION, uid),
    { ...cloudSaveFields(progress), updatedAt: serverTimestamp() },
    { merge: true }
  ).catch(() => {
    /* offline or rules missing — local progress still saved */
  });
}
