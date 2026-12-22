/**
 * Cloud save safety suite — run with `npm test`.
 *
 * A browser that couldn't load the player's cloud save must never overwrite it,
 * and syncing must never lower or drop anything either side already has.
 */
import { type CloudSaveDoc, mergeIntoCloudSave } from "../src/lib/firebase/progress";
import { type Progress, useGameStore } from "../src/store/gameStore";

let failures = 0;
function check(cond: boolean, label: string) {
  console.log(`${cond ? "PASS" : "FAIL"}: ${label}`);
  if (!cond) failures++;
}

const EMPTY: Progress = { unlocked: 1, bestScores: {}, stars: {} };
const CLOUD = {
  unlocked: 4,
  bestScores: { 1: 500, 2: 620, 3: 700 },
  stars: { 1: 3, 2: 2, 3: 3 },
  bestTimes: { 1: 40, 2: 90, 3: 75 },
  cleanClears: { 1: true, 2: false, 3: true },
};

/** A stand-in cloud document that records what gets written to it. */
function fakeSave(read: CloudSaveDoc["read"]) {
  const writes: Partial<Progress>[] = [];
  return { writes, save: { read, write: (f: Partial<Progress>) => void writes.push(f) } };
}

async function main() {
  // ---- a save that can't be loaded is left alone ----
  for (const [label, local] of [
    ["an empty browser", EMPTY],
    ["a browser with one new clear", { ...EMPTY, bestScores: { 1: 100 }, stars: { 1: 1 } }],
  ] as const) {
    const { writes, save } = fakeSave(() => Promise.reject(new Error("client is offline")));
    const failed = await mergeIntoCloudSave(local, save).then(() => false, () => true);
    check(failed && writes.length === 0, `a failed load writes nothing (${label})`);
  }

  // ---- a loaded save is merged, not replaced ----
  {
    const { writes, save } = fakeSave(async () => CLOUD);
    const merged = await mergeIntoCloudSave(EMPTY, save);
    check(JSON.stringify(merged) === JSON.stringify(CLOUD), "an empty browser takes on the whole cloud save");
    check(JSON.stringify(writes) === JSON.stringify([CLOUD]), "and writes the same save back, once");
  }
  {
    const worse: Progress = {
      unlocked: 2,
      bestScores: { 1: 100, 4: 300 },
      stars: { 1: 1, 4: 2 },
      bestTimes: { 1: 200, 4: 60 },
      cleanClears: { 1: false, 4: true },
    };
    const { writes, save } = fakeSave(async () => CLOUD);
    await mergeIntoCloudSave(worse, save);
    const w = writes[0];
    check(
      w.unlocked === 4 && w.bestScores?.[1] === 500 && w.stars?.[1] === 3 && w.bestTimes?.[1] === 40 && w.cleanClears?.[1] === true,
      "a worse replay never lowers the cloud save"
    );
    check(w.bestScores?.[3] === 700 && w.bestScores?.[4] === 300, "missions from both sides are kept");
  }

  // ---- a player with no save yet gets one ----
  {
    const local: Progress = { ...EMPTY, unlocked: 2, bestScores: { 1: 450 }, stars: { 1: 3 } };
    const { writes, save } = fakeSave(async () => undefined);
    await mergeIntoCloudSave(local, save);
    check(writes.length === 1 && writes[0].bestScores?.[1] === 450, "a first sign-in uploads local progress");
  }

  // ---- a clear made while a sync was in flight survives it ----
  {
    useGameStore.setState({ progress: { ...EMPTY, bestScores: { 5: 800 }, stars: { 5: 3 } } });
    useGameStore.getState().adoptProgress(CLOUD);
    const p = useGameStore.getState().progress;
    check(p.bestScores[5] === 800 && p.bestScores[1] === 500, "adopting a sync keeps newer local clears");
  }

  console.log(failures === 0 ? "\nAll cloud save checks passed." : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
