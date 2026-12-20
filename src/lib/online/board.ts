import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { getDb } from "@/lib/firebase/client";
import type { TrackId } from "@/lib/levels/types";
import { campaignBoardId, LEADERBOARDS_COLLECTION } from "./leaderboard";
import type { LeaderboardEntry } from "./types";
import { boardRows, trackLimits } from "./validate";

/** How many rows a public board fetches. Bounded so reads stay O(N), and the
 *  campaign is finite anyway — nobody scrolls past a couple hundred names. */
const BOARD_LIMIT = 200;

/**
 * Public read of a campaign leaderboard. Anyone (signed in or not) can call
 * it. Firestore orders by the headline metric (stars) to bound the fetch;
 * the full tiebreak ordering is applied in-memory by `compareStandings` so
 * the displayed rank matches the ranking rules exactly.
 *
 * Every document is checked by `boardRows`, and a malformed one is
 * skipped rather than trusted. The range filter keeps the fetch to numeric
 * star counts in range: Firestore sorts other value types above every number,
 * so without it a few bad entries could fill the whole fetch.
 *
 * Returns `[]` when Firestore is unreachable or the board is empty — the page
 * shows an empty/offline state rather than failing.
 */
export async function fetchCampaignBoard(track: TrackId): Promise<LeaderboardEntry[]> {
  const db = getDb();
  if (!db) return [];
  try {
    const entries = collection(db, LEADERBOARDS_COLLECTION, campaignBoardId(track), "entries");
    const { maxStars } = trackLimits(track);
    const snap = await getDocs(
      query(
        entries,
        where("totalStars", ">=", 0),
        where("totalStars", "<=", maxStars),
        orderBy("totalStars", "desc"),
        limit(BOARD_LIMIT)
      )
    );
    return boardRows(snap.docs.map((d) => ({ id: d.id, data: d.data() })), track);
  } catch {
    return [];
  }
}
