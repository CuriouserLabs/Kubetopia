"use client"; // Error boundaries must be Client Components

import Link from "next/link";
import { useEffect } from "react";

/**
 * Shown when the leaderboard fails to render, in place of a broken page.
 * Rows are validated before they render (see `parseLeaderboardEntry`), so
 * this is the last line of defence, not the usual path.
 */
export default function LeaderboardError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="gamefront leaderboard-page">
      <div className="gamefront__stars" aria-hidden />

      <header className="gamefront__top">
        <Link href="/" className="gamefront__back">⬅ The Gateway</Link>
      </header>

      <section className="lb-hero" role="alert">
        <div className="lb-hero__trophy" aria-hidden>🏆</div>
        <h1 className="lb-hero__title">The scoreboard blew a fuse</h1>
        <p className="lb-hero__sub">
          Something went wrong while tallying the standings. Your progress is safe. Try again, or
          head back to the Gateway and keep playing.
        </p>
        <p className="lb__status">
          <button className="btn btn--primary" onClick={() => retry()}>↻ Try again</button>
        </p>
      </section>
    </main>
  );
}
