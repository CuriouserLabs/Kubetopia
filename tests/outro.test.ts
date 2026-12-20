/**
 * Mission outro suite — run with `npm test`.
 *
 * After the last objective passes, the cluster keeps running for OUTRO_TICKS
 * so the winning command's effect plays out in the diagram, and only then
 * does the result card appear. Drives the real game store (not a copy of its
 * loop), against an in-memory localStorage and no signed-in user.
 */
import { OUTRO_TICKS, useGameStore, type EditorState } from "../src/store/gameStore";
import { readyPodsOf } from "@curiouserlabs/kube-engine";
import { LEVELS } from "../src/lib/levels";
import type { LevelDef } from "../src/lib/levels/types";

let failures = 0;
function check(cond: boolean, label: string) {
  if (!cond) {
    failures++;
    console.log(`FAIL: ${label}`);
  }
  return cond;
}
function pass(label: string) {
  console.log(`PASS: ${label}`);
}

const data = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) },
};

const store = useGameStore;
const tick = () => store.getState().stepTick();
/** Close every open pop-up (the intro story, or a mid-mission event). */
const dismissAll = () => {
  while (store.getState().dialogs.length) store.getState().dismissDialog();
};

/** Tick the first objective passes at in the forced-win variants below. */
const WIN = 3;
/** Objectives pass one per tick (only the first incomplete one is checked). */
const winTick = (level: LevelDef) => WIN + level.objectives.length - 1;

/**
 * The real mission (its cluster, nodes and scripted events), but every
 * objective passes from WIN on, plus one story event due during the outro
 * that must never fire.
 */
function forcedWin(level: LevelDef, extra: Partial<LevelDef> = {}): LevelDef {
  return {
    ...level,
    objectives: level.objectives.map((o) => ({ ...o, check: (ctx) => ctx.tick >= WIN })),
    events: [
      // Only the events the player would have seen before the win; later ones
      // are what the outro must suppress, so add one just after the win.
      ...level.events.filter((e) => e.atTick < WIN),
      {
        id: "outro-probe",
        atTick: winTick(level) + 1,
        title: "Too late",
        story: "This event is due during the outro and must not fire.",
      },
    ],
    ...extra,
  };
}

function begin(level: LevelDef) {
  store.getState().startLevel(level.id);
  store.setState({ level });
  dismissAll();
}

/** Tick until the mission is won, closing any pop-up on the way. */
function playToWin(limit = 400) {
  for (let i = 0; i < limit && !store.getState().levelComplete; i++) {
    dismissAll();
    tick();
  }
}

/* ---------- every mission: the outro holds the card, the result is final ---------- */
{
  let ok = true;
  for (const real of LEVELS) {
    const label = `[${real.id}] ${real.name}`;
    const W = winTick(real);
    begin(forcedWin(real));
    playToWin();
    let s = store.getState();
    ok = check(s.levelComplete && s.wonAtTick === W, `${label}: won at tick ${W} (got ${s.wonAtTick})`) && ok;
    ok = check(!s.showComplete, `${label}: no card on the winning tick`) && ok;
    const frozen = {
      score: s.score,
      stars: s.finalStars,
      bonus: s.timeBonus,
      completed: s.completed.length,
      fired: s.firedEvents.length,
      best: s.progress.bestScores[real.id],
      time: s.progress.bestTimes?.[real.id],
    };
    ok = check(frozen.time === W, `${label}: best time saved as the winning tick`) && ok;
    ok = check(frozen.bonus === Math.max(0, real.parTicks - W) * 2, `${label}: time bonus from the winning tick`) && ok;

    for (let i = 1; i <= OUTRO_TICKS; i++) {
      tick();
      s = store.getState();
      ok = check(s.cluster!.tick === W + i, `${label}: the cluster keeps running in the outro (tick ${s.cluster!.tick})`) && ok;
      ok = check(s.showComplete === (i === OUTRO_TICKS), `${label}: card ${i === OUTRO_TICKS ? "shows" : "waits"} ${i} tick(s) after the win`) && ok;
      ok = check(s.dialogs.length === 0 && s.firedEvents.length === frozen.fired, `${label}: no scripted event fires in the outro`) && ok;
      ok =
        check(
          s.score === frozen.score &&
            s.finalStars === frozen.stars &&
            s.timeBonus === frozen.bonus &&
            s.completed.length === frozen.completed &&
            s.wonAtTick === W &&
            s.progress.bestScores[real.id] === frozen.best &&
            s.progress.bestTimes?.[real.id] === frozen.time,
          `${label}: score, stars, bonus and best time unchanged in the outro`
        ) && ok;
    }
    for (let i = 0; i < 5; i++) tick();
    ok = check(store.getState().cluster!.tick === W + OUTRO_TICKS, `${label}: the cluster stops once the card is up`) && ok;
  }
  if (ok) pass(`every mission (${LEVELS.length}): card ${OUTRO_TICKS} ticks after the win, result frozen, no events in the outro`);
}

/* ---------- Mission 1 for real: the actual solution through runCommand ---------- */
{
  const level1 = LEVELS.find((l) => l.id === 1)!;
  begin(level1);
  const run = (cmd: string) => store.getState().runCommand(cmd);
  run("kubectl get pods");
  run("kubectl get nodes");
  const pod = store.getState().cluster!.pods.find((p) => p.owner === "bakery-web")!.name;
  run(`kubectl logs ${pod}`);
  run("kubectl rollout undo deployment/bakery-web");
  for (let i = 0; i < 200 && store.getState().completed.length < 3; i++) {
    dismissAll();
    tick();
  }
  dismissAll();
  run("kubectl scale deployment/bakery-web --replicas=3");
  playToWin();
  let s = store.getState();
  const won = s.wonAtTick;
  const score = s.score;
  const ready = () => readyPodsOf(store.getState().cluster!, "bakery-web").length;
  let ok =
    check(s.levelComplete && !s.showComplete, "mission 1: won, card not up yet") &&
    check(ready() === 3, `mission 1: three Ready pods on the winning tick (got ${ready()})`);
  // The player may still type in the outro; it can't change the result.
  run("kubectl get pods");
  run("kubectl scale deployment/bakery-web --replicas=1");
  for (let i = 0; i < OUTRO_TICKS; i++) tick();
  s = store.getState();
  ok =
    check(s.showComplete && s.cluster!.tick === won + OUTRO_TICKS, "mission 1: card up exactly OUTRO_TICKS after the win") &&
    check(s.completed.length === level1.objectives.length && s.score === score, "mission 1: commands in the outro don't touch the result") &&
    check(s.terminal.some((l) => l.text.includes("$ kubectl get pods")), "mission 1: the console still answers in the outro") &&
    ok;
  if (ok) pass("mission 1, real solution: card waits for the outro");
}

/* ---------- a pop-up landing on the winning tick pauses the outro ---------- */
{
  const W = winTick(LEVELS[0]);
  const level = forcedWin(LEVELS[0], {
    events: [{ atTick: W, title: "Same tick", story: "Arrives on the tick the mission is won." }],
  });
  begin(level);
  playToWin(W + 1); // stop at the win without dismissing it
  let s = store.getState();
  // playToWin dismisses before ticking, so the pop-up from the winning tick is still open.
  let ok = check(s.levelComplete && s.dialogs.length === 1 && s.paused, "pop-up on the winning tick: open, game paused");
  for (let i = 0; i < OUTRO_TICKS + 2; i++) tick();
  s = store.getState();
  ok = check(!s.showComplete && s.cluster!.tick === W, "pop-up open: outro waits, no card behind it") && ok;
  store.getState().dismissDialog();
  for (let i = 0; i < OUTRO_TICKS; i++) tick();
  s = store.getState();
  ok = check(s.showComplete && s.cluster!.tick === W + OUTRO_TICKS, "pop-up closed: card after the full outro") && ok;
  if (ok) pass("a pop-up on the winning tick holds the outro until it's closed");
}

/* ---------- the YAML editor pauses the outro ---------- */
{
  const W = winTick(LEVELS[0]);
  begin(forcedWin(LEVELS[0]));
  playToWin();
  tick();
  store.setState({ editor: { kind: "deployment", name: "x", content: "" } as unknown as EditorState });
  for (let i = 0; i < OUTRO_TICKS + 2; i++) tick();
  let s = store.getState();
  let ok = check(!s.showComplete && s.cluster!.tick === W + 1, "editor open: outro paused, no card over half-typed YAML");
  store.getState().closeEditor();
  for (let i = 0; i < OUTRO_TICKS - 1; i++) tick();
  s = store.getState();
  ok = check(s.showComplete && s.cluster!.tick === W + OUTRO_TICKS, "editor closed: outro finishes, card shows") && ok;
  if (ok) pass("the YAML editor pauses the outro");
}

/* ---------- leaving or replaying mid-outro never leaves a card behind ---------- */
{
  begin(forcedWin(LEVELS[0]));
  playToWin();
  tick();
  store.getState().startLevel(LEVELS[0].id);
  let s = store.getState();
  let ok = check(!s.levelComplete && !s.showComplete && s.wonAtTick === 0 && s.cluster!.tick === 0, "replay mid-outro: a fresh mission");
  dismissAll();
  for (let i = 0; i < OUTRO_TICKS + 2; i++) tick();
  ok = check(!store.getState().showComplete, "replay mid-outro: no stale card turns up later") && ok;

  begin(forcedWin(LEVELS[0]));
  playToWin();
  store.getState().exitLevel();
  s = store.getState();
  ok = check(!s.levelComplete && !s.showComplete && s.level === null, "exit mid-outro: nothing left over") && ok;

  begin(forcedWin(LEVELS[0]));
  playToWin();
  for (let i = 0; i < OUTRO_TICKS; i++) tick();
  store.getState().startLevel(LEVELS[1].id);
  s = store.getState();
  ok = check(!s.showComplete && !s.levelComplete, "next mission after the card: starts clean") && ok;
  if (ok) pass("replay, exit and next mission reset the outro");
}

if (failures) {
  console.log(`\n${failures} outro check(s) failed`);
  process.exit(1);
}
console.log("\nAll outro checks passed.");
