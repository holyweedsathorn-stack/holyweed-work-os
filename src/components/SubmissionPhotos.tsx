"use client";

import { useState, useTransition } from "react";
import { loadSubmissionPhotos } from "@/app/(app)/checklists/actions";

/**
 * A submission's photos, loaded only when the manager taps to see them, so
 * opening the Checklists page doesn't download every photo of the month.
 */
export function SubmissionPhotos({ id, count, ticked }: { id: string; count: number; ticked: number }) {
  const [urls, setUrls] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (count === 0) {
    return (
      <div className="w-14 h-14 rounded-[9px] flex-none flex items-center justify-center text-[10px] text-inkMuted text-center leading-tight" style={{ background: "var(--line)" }}>
        {ticked === 0 ? "No photos" : "Photo in LINE"}
      </div>
    );
  }
  if (!urls) {
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await loadSubmissionPhotos(id);
            if (r.ok) setUrls(r.urls);
            else setError(r.error);
          })
        }
        className="w-14 h-14 rounded-[9px] flex-none flex flex-col items-center justify-center text-[10.5px] font-semibold leading-tight text-center"
        style={{ background: "var(--line)", color: error ? "var(--critical)" : "var(--ink)" }}
      >
        {pending ? "Loading…" : error ? "Try again" : (
          <>
            <span className="text-[15px]">{count}</span>
            {count === 1 ? "photo" : "photos"}
          </>
        )}
      </button>
    );
  }
  return (
    <div className="flex gap-1.5 flex-wrap max-w-[220px]">
      {urls.map((u) => (
        <a key={u} href={u} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={u} alt="" loading="lazy" className="w-14 h-14 rounded-[9px] object-cover" />
        </a>
      ))}
    </div>
  );
}
