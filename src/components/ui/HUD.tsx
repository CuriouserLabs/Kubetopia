"use client";

import Link from "next/link";
import { missionNumber, trackOf } from "@/lib/levels";
import { useGameStore } from "@/store/gameStore";
import AuthButton from "./AuthButton";
import ViewToggle from "./ViewToggle";

function happinessFace(h: number): string {
  if (h >= 80) return "😄";
  if (h >= 60) return "🙂";
  if (h >= 40) return "😟";
  if (h >= 20) return "😢";
  return "😱";
}

export default function HUD() {
  const level = useGameStore((s) => s.level);
  const cluster = useGameStore((s) => s.cluster);
  const score = useGameStore((s) => s.score);
  const happiness = useGameStore((s) => s.happiness);
  const levelComplete = useGameStore((s) => s.levelComplete);
  const wonAtTick = useGameStore((s) => s.wonAtTick);
  if (!level || !cluster) return null;

  // The mission clock stops at the win, while the cluster plays out its outro.
  const elapsed = levelComplete ? wonAtTick : cluster.tick;
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toString().padStart(2, "0")}`;
  const overPar = elapsed > level.parTicks;

  return (
    <div className="hud">
      <Link
        href={`/campaign/${trackOf(level)}`}
        className="hud__back"
        title="Back to the mission select"
      >
        ⬅ Missions
      </Link>
      <div className="hud__level">
        <span className="hud__level-num">Mission {missionNumber(level)}</span>
        <span className="hud__level-name">{level.name}</span>
      </div>
      <ViewToggle />
      <div className="hud__stats">
        <div
          className="hud__stat"
          title={`Mission clock. Finish by ${clock(level.parTicks)} for 3 stars, by ${clock(Math.floor(level.parTicks * 1.6))} for 2. The clock stops during story pop-ups and while the YAML editor is open.`}
        >
          ⏱ {mins}:{secs.toString().padStart(2, "0")}
          <span style={{ opacity: 0.7 }}> / {overPar ? "★★ " : "★★★ "}{clock(overPar ? Math.floor(level.parTicks * 1.6) : level.parTicks)}</span>
        </div>
        <div className="hud__stat" title="Score">
          ⭐ {score}
        </div>
        <div className="hud__stat hud__happiness" title="Town happiness — follows how many of your Services are actually serving. It sets the town's mood; stars come from the clock.">
          <span className="hud__face">{happinessFace(happiness)}</span>
          <div className="hud__meter">
            <div
              className="hud__meter-fill"
              style={{
                width: `${happiness}%`,
                background: happiness >= 60 ? "#4ade80" : happiness >= 35 ? "#fbbf24" : "#f87171",
              }}
            />
          </div>
        </div>
        <div className="hud__stat hud__auth">
          <AuthButton compact />
        </div>
      </div>
    </div>
  );
}
