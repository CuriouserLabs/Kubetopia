import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { getDb, getFirebaseAuth } from "@/lib/firebase/client";
import { missionNumber, trackOf } from "@/lib/levels";
import type { LevelDef, TrackId } from "@/lib/levels/types";
import type { Progress } from "@/store/gameStore";
import { campaignBoardId, campaignStanding, LEADERBOARDS_COLLECTION } from "./leaderboard";
import type { CampaignRun, LeaderboardEntry, LoggedCommand } from "./types";
import { entryDisplayName, entryPhotoURL } from "./validate";

/** Per-player run history. Subcollection so a player owns their whole subtree
 *  in the security rules: `kubetopia_campaign_runs/{uid}/runs/{runId}`. */
const RUNS_COLLECTION = "kubetopia_campaign_runs";

/** Never let a pathological run bloat a Firestore document. The Firestore
 *  rules refuse a run with more (docs/firestore-rules.md). */
export const MAX_LOGGED_COMMANDS = 500;

export interface CampaignRunInput {
  level: LevelDef;
  score: number;
  stars: number;
  timeTicks: number;
  hintsUsed: number;
  commandLog: LoggedCommand[];
}

/**
 * Fire-and-forget: append a completed campaign mission to the player's run
 * history. No-op when signed out (the first mission is playable without an
 * account and simply isn't tracked) or when Firestore is unreachable — local
 * progress is already saved by the caller.
 */
export function recordCampaignRun(input: CampaignRunInput): void {
  const uid = getFirebaseAuth()?.currentUser?.uid;
  const db = getDb();
  if (!db || !uid) return;

  const { level, score, stars, timeTicks, hintsUsed, commandLog } = input;

  const run: CampaignRun & { completedAt: unknown } = {
    track: trackOf(level),
    levelId: level.id,
    levelSlug: level.slug,
    missionNumber: missionNumber(level),
    score,
    stars,
    timeTicks,
    hintsUsed,
    cleanClear: hintsUsed === 0,
    commandLog: commandLog.slice(0, MAX_LOGGED_COMMANDS),
    completedAt: serverTimestamp(),
  };

  addDoc(collection(db, RUNS_COLLECTION, uid, "runs"), run).catch(() => {
    /* offline or rules missing — local progress still saved */
  });
}

/**
 * Fire-and-forget: recompute and upsert the signed-in player's leaderboard
 * standing for a track. `progress` must already include the cloud save (see
 * `syncCloudProgress`), or a browser that never loaded it would lower the entry.
 */
export function updateCampaignStanding(track: TrackId, progress: Progress): void {
  const user = getFirebaseAuth()?.currentUser;
  const db = getDb();
  if (!db || !user) return;

  const standing = campaignStanding(track, progress);
  const entry: LeaderboardEntry & { updatedAt: unknown } = {
    uid: user.uid,
    // Shaped to pass the rules: 1–60 characters, Google profile images only.
    displayName: entryDisplayName(user.displayName),
    photoURL: entryPhotoURL(user.photoURL),
    track,
    ...standing,
    updatedAt: serverTimestamp(),
  };
  setDoc(
    doc(db, LEADERBOARDS_COLLECTION, campaignBoardId(track), "entries", user.uid),
    entry,
    { merge: true }
  ).catch(() => {
    /* offline or rules missing — standing will refresh on the next clear */
  });
}
