/**
 * View store suite — run with `npm test`.
 *
 * Which view a mission starts in, and the first-mission hint at the view
 * switch, against an in-memory localStorage (one fresh "browser" per case).
 */
import { useViewStore } from "../src/store/viewStore";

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

const initial = useViewStore.getState();

/** A fresh page load: the given localStorage contents, and an unhydrated store. */
function freshLoad(saved: Record<string, string>, blocked = false): Map<string, string> {
  const data = new Map(Object.entries(saved));
  const storage = {
    getItem: (k: string) => {
      if (blocked) throw new Error("SecurityError");
      return data.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (blocked) throw new Error("SecurityError");
      data.set(k, v);
    },
  };
  (globalThis as unknown as { window: unknown }).window = { localStorage: storage };
  useViewStore.setState(initial, true);
  return data;
}

{
  const ok =
    check(initial.view === "blueprint" && !initial.villageMounted, "before hydrating, the store is on the Blueprint, village unmounted");
  if (ok) pass("initial view");
}
{
  freshLoad({});
  useViewStore.getState().hydrate();
  const s = useViewStore.getState();
  const ok =
    check(s.hydrated && s.view === "blueprint", "nothing saved → blueprint") &&
    check(!s.villageMounted, "nothing saved → three.js stays unloaded");
  if (ok) pass("hydrate with nothing saved");
}
{
  freshLoad({ "kubetopia-view": "village" });
  useViewStore.getState().hydrate();
  const s = useViewStore.getState();
  const ok = check(s.view === "village" && s.villageMounted, '"village" saved → village, mounted');
  freshLoad({ "kubetopia-view": "blueprint" });
  useViewStore.getState().hydrate();
  const ok2 = check(useViewStore.getState().view === "blueprint", '"blueprint" saved → blueprint');
  freshLoad({ "kubetopia-view": "garbage" });
  useViewStore.getState().hydrate();
  const ok3 = check(useViewStore.getState().view === "blueprint", "an unknown saved value → blueprint");
  if (ok && ok2 && ok3) pass("hydrate honours a saved view");
}
{
  freshLoad({}, true);
  useViewStore.getState().hydrate();
  const s = useViewStore.getState();
  const ok = check(s.hydrated && s.view === "blueprint" && !s.hintDismissed, "blocked storage → blueprint, hint shown");
  s.dismissHint();
  const ok2 = check(useViewStore.getState().hintDismissed, "blocked storage → the hint still closes for this visit");
  if (ok && ok2) pass("blocked storage");
}
{
  const data = freshLoad({});
  useViewStore.getState().hydrate();
  const ok = check(!useViewStore.getState().hintDismissed, "hint flag unset → show the hint");
  useViewStore.getState().dismissHint();
  const ok2 =
    check(useViewStore.getState().hintDismissed, "dismissing hides it") &&
    check(data.get("kubetopia-view-hint") === "seen", "dismissing saves kubetopia-view-hint = seen");
  // Reload with that storage.
  freshLoad(Object.fromEntries(data));
  useViewStore.getState().hydrate();
  const ok3 = check(useViewStore.getState().hintDismissed, "after hydrating again, the hint stays hidden");
  // A later mission on the same page load.
  useViewStore.getState().resetForMission();
  const ok4 = check(useViewStore.getState().hintDismissed, "a later mission doesn't bring it back");
  if (ok && ok2 && ok3 && ok4) pass("hint flag: show, dismiss, stays dismissed");
}
{
  const data = freshLoad({});
  useViewStore.getState().hydrate();
  useViewStore.getState().setView("village");
  const ok =
    check(useViewStore.getState().hintDismissed, "using the switch dismisses the hint") &&
    check(data.get("kubetopia-view-hint") === "seen" && data.get("kubetopia-view") === "village", "both choices are saved");
  freshLoad({ "kubetopia-view": "blueprint" });
  useViewStore.getState().hydrate();
  const ok2 = check(useViewStore.getState().hintDismissed, "a player who already saved a view has found the switch");
  if (ok && ok2) pass("using the switch counts as dismissing");
}

if (failures > 0) {
  console.log(`\n${failures} VIEW CHECK(S) FAILED`);
  process.exit(1);
}
console.log("\nALL VIEW CHECKS PASSED");
