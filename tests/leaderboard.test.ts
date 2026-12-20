/**
 * Leaderboard safety suite — run with `npm test`.
 *
 * 1. The board skips malformed entries instead of trusting them.
 * 2. What the game writes is always what the board (and the rules) accept.
 * 3. The limits in the Firestore rules (reference copy: docs/firestore-rules.md)
 *    match the missions, so adding or retuning a mission can't silently stop
 *    every save: the game ignores write errors.
 */
import { readFileSync } from "node:fs";
import { LEVELS, levelsForTrack, maxMissionScore, TRACKS } from "../src/lib/levels";
import type { TrackId } from "../src/lib/levels/types";
import { campaignStanding } from "../src/lib/online/leaderboard";
import { MAX_LOGGED_COMMANDS } from "../src/lib/online/campaignRuns";
import { cloudSaveFields } from "../src/lib/firebase/progress";
import {
  boardRows,
  DISPLAY_NAME_MAX,
  entryDisplayName,
  entryPhotoURL,
  FALLBACK_DISPLAY_NAME,
  isGooglePhotoURL,
  parseLeaderboardEntry,
  PHOTO_URL_MAX,
  trackLimits,
} from "../src/lib/online/validate";
import type { Progress } from "../src/store/gameStore";

let failures = 0;
function check(cond: boolean, label: string) {
  console.log(`${cond ? "PASS" : "FAIL"}: ${label}`);
  if (!cond) failures++;
}

const GOOGLE_PHOTO = "https://lh3.googleusercontent.com/a/ACg8ocJ-example=s96-c";

function row(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    id: uid,
    data: {
      uid,
      displayName: `Player ${uid}`,
      photoURL: GOOGLE_PHOTO,
      track: "cka",
      missionsCleared: 3,
      totalStars: 8,
      totalScore: 3000,
      totalTimeTicks: 400,
      cleanClears: 2,
      updatedAt: { seconds: 1, nanoseconds: 0 },
      ...overrides,
    } as Record<string, unknown>,
  };
}

// --- 1. Malformed rows are skipped -----------------------------------------

{
  const docs = [
    row("good-1", { totalStars: 12 }),
    row("bad-name", { displayName: 42 }),
    row("bad-stars", { totalStars: "999" }),
    row("evil-photo", { photoURL: "https://evil.example/pixel.png", totalStars: 10 }),
    row("good-2", { photoURL: null, totalStars: 9 }),
  ];
  const rows = boardRows(docs, "cka");
  const ids = rows.map((r) => r.uid);
  check(!ids.includes("bad-name"), "a displayName that is not a string is skipped");
  check(!ids.includes("bad-stars"), "a totalStars that is a string is skipped");
  check(ids.includes("evil-photo"), "a row with a photo on another host is kept");
  check(rows.find((r) => r.uid === "evil-photo")?.photoURL === null, "...but its photo is dropped (letter avatar)");
  check(rows.find((r) => r.uid === "good-1")?.photoURL === GOOGLE_PHOTO, "a Google profile photo is kept");
  check(ids.join(",") === "good-1,evil-photo,good-2", `valid rows are ranked best-first (got ${ids.join(",")})`);
  check(!("updatedAt" in rows[0]), "rows carry only the known fields");
}

{
  const bad: [string, Record<string, unknown>][] = [
    ["uid that doesn't match the document", { uid: "someone-else" }],
    ["entry from the other track", { track: "ckad" }],
    ["empty name", { displayName: "" }],
    ["name over 60 characters", { displayName: "x".repeat(DISPLAY_NAME_MAX + 1) }],
    ["name that is an object", { displayName: { toString: "x" } }],
    ["stars above 3 per mission", { totalStars: 3 * levelsForTrack("cka").length + 1 }],
    ["negative stars", { totalStars: -1 }],
    ["fractional stars", { totalStars: 7.5 }],
    ["more missions than the track has", { missionsCleared: levelsForTrack("cka").length + 1 }],
    ["more clean clears than clears", { missionsCleared: 2, cleanClears: 3 }],
    ["score above the track's maximum", { totalScore: trackLimits("cka").maxScore + 1 }],
    ["time that is a string", { totalTimeTicks: "fast" }],
    ["missing a field", { cleanClears: undefined }],
  ];
  for (const [label, o] of bad) {
    check(parseLeaderboardEntry(row("p", o).data, "cka", "p") === null, `skipped: ${label}`);
  }
  check(parseLeaderboardEntry(null, "cka", "p") === null, "skipped: a document that is null");
  check(parseLeaderboardEntry("hello", "cka", "p") === null, "skipped: a document that is a string");
  check(parseLeaderboardEntry(row("p").data, "cka", "p") !== null, "a well-formed entry is accepted");
}

{
  check(!isGooglePhotoURL("https://lh3.googleusercontent.com.evil.example/a"), "a look-alike photo host is refused");
  check(!isGooglePhotoURL("http://lh3.googleusercontent.com/a"), "a plain-http photo is refused");
  check(!isGooglePhotoURL(GOOGLE_PHOTO + "x".repeat(PHOTO_URL_MAX)), "an over-long photo URL is refused");
  check(!isGooglePhotoURL(42), "a photo URL that is not a string is refused");
}

// --- 2. What the game writes is accepted -----------------------------------

{
  check(entryDisplayName(null) === FALLBACK_DISPLAY_NAME, "no name → the fallback name");
  check(entryDisplayName("   ") === FALLBACK_DISPLAY_NAME, "a blank name → the fallback name");
  check(entryDisplayName("  Ada Lovelace ") === "Ada Lovelace", "names are trimmed");
  check(entryDisplayName("x".repeat(90)).length === DISPLAY_NAME_MAX, "a long name is cut to 60");
  check(entryDisplayName("x".repeat(59) + " yz") === "x".repeat(59), "a cut name doesn't end in a space");
  const rockets = entryDisplayName("🚀".repeat(40));
  check(rockets === "🚀".repeat(30), "an emoji name is cut to 60 UTF-16 units, never through an emoji");
  check(entryPhotoURL("https://avatars.example/me.png") === null, "a non-Google photo is not written");
  check(entryPhotoURL(GOOGLE_PHOTO) === GOOGLE_PHOTO, "a Google photo is written");
  check(entryPhotoURL(undefined) === null, "no photo is written as null");
}

for (const track of TRACKS.map((t) => t.id as TrackId)) {
  const levels = levelsForTrack(track);
  // A legacy save from before par times were tightened: scores above what a
  // mission can earn today, and more than 3 stars.
  const progress: Progress = {
    unlocked: 99,
    bestScores: Object.fromEntries(levels.map((l) => [l.id, 999_999])),
    stars: Object.fromEntries(levels.map((l) => [l.id, 5])),
    bestTimes: Object.fromEntries(levels.map((l) => [l.id, 50])),
    cleanClears: Object.fromEntries(levels.map((l) => [l.id, true])),
  };
  const standing = campaignStanding(track, progress);
  check(standing.totalScore === trackLimits(track).maxScore, `${track}: an old over-max score is capped at today's maximum`);
  check(standing.totalStars === 3 * levels.length, `${track}: stars are capped at 3 per mission`);
  const written = {
    uid: "me",
    displayName: entryDisplayName("A".repeat(100)),
    photoURL: entryPhotoURL("https://example.com/me.png"),
    track,
    ...standing,
  };
  check(parseLeaderboardEntry(written, track, "me") !== null, `${track}: the best possible entry the game writes is accepted`);
}

{
  const legacy = {
    unlocked: 4,
    bestScores: { 1: 700, 2: 900, 404: 1 },
    stars: { 1: 3, 2: 2, 404: 3 },
    bestTimes: { 1: 80 },
    cleanClears: { 1: true },
    oldField: "from an earlier version",
  } as unknown as Progress;
  const fields = cloudSaveFields(legacy) as Record<string, unknown>;
  check(
    Object.keys(fields).sort().join(",") === "bestScores,bestTimes,cleanClears,stars,unlocked",
    "a cloud save writes only the fields the rules allow"
  );
  check(!("404" in (fields.stars as object)) && !("404" in (fields.bestScores as object)), "a cloud save drops keys for missions that don't exist");
  const fresh = cloudSaveFields({ unlocked: 1, bestScores: {}, stars: {} }) as Record<string, unknown>;
  check(!("bestTimes" in fresh) && !("cleanClears" in fresh), "a save without the optional maps doesn't invent them");
}

// --- 3. The rules' limits match the missions -------------------------------

{
  const doc = readFileSync("docs/firestore-rules.md", "utf8");
  /** The object or list a rules helper returns, e.g. `{'cka': 7, 'ckad': 5}`. */
  function returned(fn: string): unknown {
    const m = doc.match(new RegExp(`function ${fn}\\(\\)\\s*\\{\\s*return\\s*([\\[{][^\\]}]*[\\]}]);`));
    if (!m) throw new Error(`docs/firestore-rules.md has no function ${fn}()`);
    return JSON.parse(m[1].replace(/'/g, '"'));
  }

  const missions = returned("kubetopiaTrackMissions") as Record<string, number>;
  const maxScores = returned("kubetopiaTrackMaxScore") as Record<string, number>;
  const ids = returned("kubetopiaMissionIds") as number[];

  const tracks = TRACKS.map((t) => t.id);
  check(
    Object.keys(missions).sort().join(",") === [...tracks].sort().join(","),
    "the rules know every track, and only those"
  );
  check(doc.includes(`track in [${tracks.map((t) => `'${t}'`).join(", ")}]`), "isKubetopiaTrack lists every track");
  for (const track of tracks) {
    const levels = levelsForTrack(track);
    const max = levels.reduce((s, l) => s + maxMissionScore(l), 0);
    check(missions[track] === levels.length, `${track}: the rules allow ${missions[track]} missions; the game has ${levels.length}`);
    check(maxScores[track] === max, `${track}: the rules cap the score at ${maxScores[track]}; the maximum is ${max}`);
  }
  const gameIds = LEVELS.map((l) => l.id).sort((a, b) => a - b);
  check(ids.join(",") === gameIds.join(","), `the rules list mission ids ${ids.join(",")}; the game has ${gameIds.join(",")}`);
  check(doc.includes(`d.commandLog.size() <= ${MAX_LOGGED_COMMANDS}`), `the rules cap the command log at MAX_LOGGED_COMMANDS (${MAX_LOGGED_COMMANDS})`);
  check(doc.includes(`d.displayName.size() <= ${DISPLAY_NAME_MAX}`), `the rules cap names at DISPLAY_NAME_MAX (${DISPLAY_NAME_MAX})`);
  check(doc.includes(`d.photoURL.size() <= ${PHOTO_URL_MAX}`), `the rules cap photo URLs at PHOTO_URL_MAX (${PHOTO_URL_MAX})`);
  check(doc.includes("d.photoURL.matches('https://lh3[.]googleusercontent[.]com/.*')"), "the rules allow only Google profile photos");
}

if (failures > 0) {
  console.log(`\n${failures} leaderboard check(s) failed.`);
  process.exit(1);
}
console.log("\nAll leaderboard checks passed.");
