"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

/** Reloads the page's data from the server without leaving the app. */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
      disabled={pending}
      aria-label="Refresh"
      title="Load the latest data"
      className="flex-none flex items-center gap-1.5 text-[12.5px] rounded-full px-3.5 py-2 font-semibold"
      style={{ border: "1px solid var(--line)", background: "var(--surface)", color: "var(--ink)" }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={pending ? "animate-spin" : undefined}
        aria-hidden="true"
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
      {pending ? "Refreshing…" : "Refresh"}
    </button>
  );
}
