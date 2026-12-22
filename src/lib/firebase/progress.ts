import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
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

/** A stored cloud save as progress, with defaults for fields it lacks. */
function parseCloudSave(d: Record<string, unknown>): Progress {
  return {
    unlocked: typeof d.unlocked === "number" ? d.unlocked : 1,
    bestScores: (d.bestScores ?? {}) as Progress["bestScores"],
    stars: (d.stars ?? {}) as Progress["stars"],
    bestTimes: (d.bestTimes ?? {}) as Progress["bestTimes"],
    cleanClears: (d.cleanClears ?? {}) as Progress["cleanClears"],
  };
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

/** The player's cloud document, as one transaction sees it. */
export interface CloudSaveDoc {
  /** The stored fields, or undefined when there is no save yet. Rejects when it can't be read. */
  read: () => Promise<Record<string, unknown> | undefined>;
  write: (fields: Partial<Progress>) => void;
}

/**
 * Fold local progress into the cloud save and return the result. A failed read
 * rejects before anything is written: "couldn't load the save" must never be
 * taken for "there is no save", or an empty browser would erase a real one.
 */
export async function mergeIntoCloudSave(local: Progress, save: CloudSaveDoc): Promise<Progress> {
  const stored = await save.read();
  const merged = stored ? mergeProgress(local, parseCloudSave(stored)) : local;
  save.write(cloudSaveFields(merged));
  return merged;
}

/**
 * Two-way sync for the signed-in player: keeps the best of `local` and the
 * cloud save, and resolves to it. Resolves to null, with the cloud save
 * untouched, when signed out or when it can't be read or written (offline, or
 * rules missing). Local progress is kept either way, and the next sync catches up.
 */
export async function syncCloudProgress(local: Progress): Promise<Progress | null> {
  const auth = getFirebaseAuth();
  const db = getDb();
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return null;
  const ref = doc(db, COLLECTION, uid);
  try {
    // A transaction always reads from the server, and commits only if the save
    // hasn't changed since (another tab or device).
    const merged = await runTransaction(db, (tx) =>
      mergeIntoCloudSave(local, {
        read: async () => (await tx.get(ref)).data(),
        write: (fields) => {
          tx.set(ref, { ...fields, updatedAt: serverTimestamp() }, { merge: true });
        },
      })
    );
    // Signed out or switched account meanwhile: this isn't the current player's.
    return auth.currentUser?.uid === uid ? merged : null;
  } catch {
    return null;
  }
}
