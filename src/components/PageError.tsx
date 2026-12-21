"use client";

import { useEffect } from "react";

/**
 * Shown when a page fails to load (a dropped connection, Supabase briefly
 * down) instead of a blank crash screen. "Try again" re-runs the page
 * without losing the rest of the app.
 */
export function PageError({ error, reset, home }: { error: Error & { digest?: string }; reset: () => void; home: string }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex-1 flex items-center justify-center px-4 py-10" style={{ background: "var(--bg)", minHeight: "60vh" }}>
      <div className="card w-full max-w-sm text-center">
        <div className="text-[30px]" aria-hidden>
          ⚠️
        </div>
        <h2 className="font-display text-[17px] font-semibold mt-2 mb-1">This page didn&apos;t load</h2>
        <p className="text-[13px] text-inkMuted m-0">
          Usually the internet dropped for a moment.
          <br />
          Check your connection, then try again.
        </p>
        <div className="flex flex-col gap-2 mt-4">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-[10px] px-4 py-3 text-[14px] font-semibold text-white"
            style={{ background: "var(--accent)" }}
          >
            Try again
          </button>
          <a href={home} className="text-[13px] font-semibold" style={{ color: "var(--accent)" }}>
            Go to the start page
          </a>
        </div>
        {error.digest && <p className="text-[11px] text-inkMuted mt-3 mb-0">Error code: {error.digest}</p>}
      </div>
    </div>
  );
}
