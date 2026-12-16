"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { cleanUpReceivedItemsNow } from "@/app/(app)/received-items/actions";

/** Manager button: delete old received photos and month-old low-stock flags now, not tonight. */
export function ReceivedItemsCleanupButton() {
  const router = useRouter();
  const [pending, start] = useTransition();

  function onClick() {
    if (
      !confirm(
        "Delete received-item photos older than 2 days, and low-stock flags older than 1 month? This can't be undone."
      )
    )
      return;
    start(async () => {
      const res = await cleanUpReceivedItemsNow();
      if (!res.ok) alert(res.error);
      else {
        alert(`Deleted ${res.photosRemoved} received photo(s) and ${res.lowStockRemoved} old low-stock flag(s).`);
        router.refresh();
      }
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="flex-none rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold border disabled:opacity-60"
      style={{ borderColor: "var(--line-strong)", color: "var(--ink-secondary)" }}
    >
      {pending ? "Cleaning up…" : "Clean up old photos now"}
    </button>
  );
}
