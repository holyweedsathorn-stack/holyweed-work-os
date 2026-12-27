"use client";

import { useState, useTransition } from "react";
import { loadBistroSalesPhotos } from "@/app/clock/bistro-sales-actions";

/** A day's photos, downloaded only when someone taps to see them. */
export function BistroSalesPhotos({ id, count }: { id: string; count: number }) {
  const [urls, setUrls] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (urls) {
    return (
      <div className="flex gap-1.5 flex-wrap mt-1.5">
        {urls.map((u, i) => (
          <a key={u} href={u} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt={`Photo ${i + 1}`} className="w-20 h-20 rounded-[9px] object-cover" />
          </a>
        ))}
      </div>
    );
  }
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          setError(null);
          const r = await loadBistroSalesPhotos(id);
          if (r.ok) setUrls(r.urls);
          else setError(r.error);
        })
      }
      className="text-[12px] font-semibold mt-1 py-1"
      style={{ color: error ? "var(--critical)" : "var(--accent)" }}
    >
      {pending ? "Loading…" : error ? `${error} Tap to try again.` : `📷 View ${count === 1 ? "photo" : `${count} photos`}`}
    </button>
  );
}
