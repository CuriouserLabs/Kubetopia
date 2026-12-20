# Firestore security rules — Kubetopia campaign tracking & leaderboards

> **Status (19 December 2026):** the write validation below comes from
> [CuriouserLabs/KubeQuest#23](https://github.com/CuriouserLabs/KubeQuest/pull/23)
> and is **not deployed yet**. Until it is, the live rules check only who
> writes, not what. Update this note once it's deployed.

> **Canonical copy:** `firestore.rules` in the **KubeQuest repo**
> (`CuriouserLabs/KubeQuest`). This file is a reference copy of its Kubetopia
> section; change KubeQuest's file first, then copy the change here. Deploy
> from KubeQuest with `firebase deploy --only firestore:rules` (a plain
> `firebase deploy` also deploys KubeQuest's hosting).

> ⚠️ **The Firebase project `kubequest-dd648` is shared with KubeQuest.** There
> is exactly one `firestore.rules` per project. **Never deploy a rules file
> from this repo standalone** — it would overwrite KubeQuest's rules. The
> rules go live for both apps at once, so ask the owner before deploying.

These rules back three collections:

- `kubetopia/{uid}` — the player's cloud save (private).
- `kubetopia_campaign_runs/{uid}/runs/{runId}` — a player's own run history (private, append-only).
- `kubetopia_leaderboards/{boardId}/entries/{uid}` — public campaign standings.

Each write is checked for **who** writes it (only the owner) and **what** it
holds: only the known fields, the right types, and values in range. Scores are
still reported by the browser, so a player can claim a score that passes these
checks; replaying each run on a server is the fix for that.

## Keep the limits in step with the missions

The helper functions at the top hold numbers that change whenever a mission
is added, or a mission's points or par time change:

| Helper | Holds |
|---|---|
| `kubetopiaTrackMissions()` | missions per track |
| `kubetopiaTrackMaxScore()` | the highest total score per track: the sum, over its missions, of objective points + 2 × `parTicks` (`maxMissionScore` in `src/lib/levels`) |
| `kubetopiaMissionIds()` | every mission id |

`npm test` (`tests/leaderboard.test.ts`) reads the block below and fails if
these differ from the missions in `src/lib/levels`, so update KubeQuest's
rules, this copy, and deploy, in the same change that edits a mission. A rule
that falls behind refuses the new mission's saves without any visible error:
the game ignores every Firestore write error.

KubeQuest tests the rules against the documents the game writes on the
Firestore emulator: `npm run test:rules` there.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // ---------------------------------------------------------------------
    // Kubetopia (the game at play.kubequest.org)
    //
    // The rules below check who writes and what they write. Scores are still
    // reported by the browser, so a player can claim a score that passes
    // these checks; replaying runs on a server is the fix for that.
    //
    // KEEP IN STEP WITH THE GAME: these numbers change whenever Kubetopia
    // adds a mission or changes one's points or par time. A mission's
    // maximum score is its objective points + 2 x its parTicks.
    // Kubetopia's `npm test` checks them against its reference copy in
    // docs/firestore-rules.md, so update both together.
    // ---------------------------------------------------------------------

    // Missions per track.
    function kubetopiaTrackMissions() {
      return {'cka': 7, 'ckad': 5};
    }
    // Highest possible total score per track (sum of each mission's maximum).
    function kubetopiaTrackMaxScore() {
      return {'cka': 9190, 'ckad': 6940};
    }
    // Every mission id, across both tracks.
    function kubetopiaMissionIds() {
      return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    }

    function isKubetopiaTrack(track) {
      return track in ['cka', 'ckad'];
    }
    function isIntIn(v, lo, hi) {
      return v is int && v >= lo && v <= hi;
    }
    // A progress map holds at most one key per mission.
    function isMissionMap(m) {
      return m is map && m.size() <= kubetopiaMissionIds().size();
    }

    // Cloud save, written by `saveCloudProgress` with merge, so these checks
    // apply to the merged document.
    function isValidKubetopiaSave(d) {
      return d.keys().hasOnly(['unlocked', 'bestScores', 'stars', 'bestTimes', 'cleanClears', 'updatedAt'])
        && d.get('unlocked', 1) is int
        && isMissionMap(d.get('bestScores', {}))
        && isMissionMap(d.get('stars', {}))
        && isMissionMap(d.get('bestTimes', {}))
        && isMissionMap(d.get('cleanClears', {}))
        && d.get('updatedAt', request.time) is timestamp;
    }

    // One finished mission, written by `recordCampaignRun`.
    function isValidKubetopiaRun(d) {
      let keys = ['track', 'levelId', 'levelSlug', 'missionNumber', 'score', 'stars',
                  'timeTicks', 'hintsUsed', 'cleanClear', 'commandLog', 'completedAt'];
      return d.keys().hasAll(keys) && d.keys().hasOnly(keys)
        && isKubetopiaTrack(d.track)
        && d.levelId in kubetopiaMissionIds()
        && d.levelSlug is string && d.levelSlug.size() <= 100
        && isIntIn(d.missionNumber, 1, kubetopiaTrackMissions()[d.track])
        && d.score is int && d.score >= 0
        && isIntIn(d.stars, 0, 3)
        && d.timeTicks is int && d.timeTicks >= 0
        && d.hintsUsed is int && d.hintsUsed >= 0
        && d.cleanClear is bool
        && d.commandLog is list && d.commandLog.size() <= 500 // MAX_LOGGED_COMMANDS
        && d.completedAt == request.time;
    }

    // A player's public standing, written by `recordCampaignRun` with merge.
    function isValidKubetopiaEntry(boardId, uid, d) {
      let keys = ['uid', 'displayName', 'photoURL', 'track', 'missionsCleared', 'totalStars',
                  'totalScore', 'totalTimeTicks', 'cleanClears', 'updatedAt'];
      return d.keys().hasAll(keys) && d.keys().hasOnly(keys)
        && d.uid == uid
        && isKubetopiaTrack(d.track)
        && boardId == 'campaign_' + d.track
        && d.displayName is string && d.displayName.size() >= 1 && d.displayName.size() <= 60
        && (d.photoURL == null
            || (d.photoURL is string && d.photoURL.size() <= 2048
                && d.photoURL.matches('https://lh3[.]googleusercontent[.]com/.*')))
        && isIntIn(d.missionsCleared, 0, kubetopiaTrackMissions()[d.track])
        && isIntIn(d.totalStars, 0, 3 * kubetopiaTrackMissions()[d.track])
        && isIntIn(d.cleanClears, 0, d.missionsCleared)
        && isIntIn(d.totalScore, 0, kubetopiaTrackMaxScore()[d.track])
        && d.totalTimeTicks is int && d.totalTimeTicks >= 0
        && d.updatedAt == request.time;
    }

    // Kubetopia keeps its save-games in a separate collection so it can
    // never collide with study-plan data. Each player owns exactly their own
    // document.
    match /kubetopia/{uid} {
      allow read, delete: if request.auth != null && request.auth.uid == uid;
      allow create, update: if request.auth != null && request.auth.uid == uid
                            && isValidKubetopiaSave(request.resource.data);
    }

    // Kubetopia campaign run history: private to its owner. Runs are
    // append-only from the client (nobody can edit or read anyone else's).
    match /kubetopia_campaign_runs/{uid}/runs/{runId} {
      allow read: if request.auth != null && request.auth.uid == uid;
      allow create: if request.auth != null && request.auth.uid == uid
                    && isValidKubetopiaRun(request.resource.data);
      allow update, delete: if false;
    }

    // Kubetopia campaign leaderboards: world-readable (signed in or not).
    // Each player may write ONLY their own entry, in the shape above.
    // Campaign scores are client-attested for now; competitive modes will
    // move to an API-only verified write path later.
    match /kubetopia_leaderboards/{boardId}/entries/{uid} {
      allow read: if true;
      allow delete: if request.auth != null && request.auth.uid == uid;
      allow create, update: if request.auth != null
                            && request.auth.uid == uid
                            && isValidKubetopiaEntry(boardId, uid, request.resource.data);
    }
    match /kubetopia_leaderboards/{boardId} {
      allow read: if true;
      allow write: if false; // board metadata is not client-managed
    }
  }
}
```

## Why these shapes

- **Run history is a per-user subcollection** (`{uid}/runs/...`) so ownership is
  expressed by the path — one rule guards the whole subtree, and a scalable
  write pattern (append a document) needs no fan-out.
- **Leaderboard entries are one aggregate document per player per board**, so a
  public board renders with a single bounded `orderBy(...).limit(N)` query —
  O(N) reads for the top N, never O(players).
- **Denormalised `displayName`/`photoURL`** on each entry means the board never
  has to read `kubetopia/{uid}` per row. That makes them public, so the rules
  limit them: a name of 1 to 60 characters (counted in UTF-16 units, as
  JavaScript's `.length` does), and a photo only from Google's profile image
  host (`https://lh3.googleusercontent.com/`), since any other host would see
  each visitor's IP address.
- **Writes use `setDoc(..., { merge: true })`,** so the rules check the merged
  document: a partial write can't slip in a bad value or a new field.
- **Entries already on the boards** were written before these checks. The
  board checks every row again on read (`parseLeaderboardEntry` in
  `src/lib/online/validate.ts`) and skips any that fail.
