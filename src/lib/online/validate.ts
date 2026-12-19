import { levelsForTrack, maxMissionScore } from "@/lib/levels";
import type { TrackId } from "@/lib/levels/types";
import { compareStandings } from "./leaderboard";
import type { LeaderboardEntry } from "./types";

/**
 * The shape a public leaderboard entry must have. The Firestore rules check
 * the same limits on every write (docs/firestore-rules.md), and the board
 * checks them again on read, because entries written before those rules
 * were never checked. Kept free of Firebase so it can be tested headlessly.
 */

/** Name shown when a Google account has none. */
export const FALLBACK_DISPLAY_NAME = "Anonymous SRE";
/** Longest name an entry may carry. The rules' `string.size()` counts UTF-16
 *  units, as JavaScript's `.length` does, so 🚀 counts as 2. */
export const DISPLAY_NAME_MAX = 60;
/** The only image host an avatar is loaded from: Google's profile images. */
export const GOOGLE_PHOTO_PREFIX = "https://lh3.googleusercontent.com/";
/** Longest photo URL an entry may carry. */
export const PHOTO_URL_MAX = 2048;

export function isGooglePhotoURL(url: unknown): url is string {
  return typeof url === "string" && url.length <= PHOTO_URL_MAX && url.startsWith(GOOGLE_PHOTO_PREFIX);
}

/** The name to write on an entry: trimmed, never empty, and at most 60 UTF-16
 *  units, cut between characters (never through an emoji). */
export function entryDisplayName(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return FALLBACK_DISPLAY_NAME;
  let out = "";
  for (const ch of trimmed) {
    if (out.length + ch.length > DISPLAY_NAME_MAX) break;
    out += ch;
  }
  return out.trimEnd();
}

/** The photo to write on an entry: a Google profile image, or none. */
export function entryPhotoURL(url: string | null | undefined): string | null {
  return isGooglePhotoURL(url) ? url : null;
}

/** Per-track limits an entry's totals must stay within. */
export interface TrackLimits {
  missions: number;
  maxStars: number;
  maxScore: number;
}

export function trackLimits(track: TrackId): TrackLimits {
  const levels = levelsForTrack(track);
  return {
    missions: levels.length,
    maxStars: 3 * levels.length,
    maxScore: levels.reduce((sum, l) => sum + maxMissionScore(l), 0),
  };
}

function intIn(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

/**
 * Read one leaderboard document defensively. Returns a clean entry with only
 * the known fields, or `null` when a field is missing, has the wrong type, or
 * is out of range, so one bad row can't break the page or top the board.
 * A photo from any other host is dropped (the letter avatar shows instead),
 * since the image host would see every visitor's IP address.
 */
export function parseLeaderboardEntry(data: unknown, track: TrackId, docId: string): LeaderboardEntry | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  const lim = trackLimits(track);

  if (d.uid !== docId || typeof d.uid !== "string") return null;
  if (d.track !== track) return null;
  if (typeof d.displayName !== "string") return null;
  if (d.displayName.length < 1 || d.displayName.length > DISPLAY_NAME_MAX) return null;
  if (!intIn(d.missionsCleared, 0, lim.missions)) return null;
  if (!intIn(d.totalStars, 0, lim.maxStars)) return null;
  if (!intIn(d.cleanClears, 0, d.missionsCleared)) return null;
  if (!intIn(d.totalScore, 0, lim.maxScore)) return null;
  if (!intIn(d.totalTimeTicks, 0, Number.MAX_SAFE_INTEGER)) return null;

  return {
    uid: d.uid,
    displayName: d.displayName,
    photoURL: isGooglePhotoURL(d.photoURL) ? d.photoURL : null,
    track,
    missionsCleared: d.missionsCleared,
    totalStars: d.totalStars,
    totalScore: d.totalScore,
    totalTimeTicks: d.totalTimeTicks,
    cleanClears: d.cleanClears,
  };
}

/** A board's documents as Firestore returns them: id and data. */
export interface BoardDoc {
  id: string;
  data: unknown;
}

/** The rows a board shows: every valid entry, best first; bad ones skipped. */
export function boardRows(docs: BoardDoc[], track: TrackId): LeaderboardEntry[] {
  return docs
    .map((d) => parseLeaderboardEntry(d.data, track, d.id))
    .filter((r): r is LeaderboardEntry => r !== null)
    .sort(compareStandings);
}
