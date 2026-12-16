"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestLineShare } from "@/components/ShareToLine";
import { makeSummaryNow, type DailySummary } from "@/app/(app)/assistant/actions";

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Claude's nightly summaries: the latest open, older ones folded. Share any of them to LINE. */
export function DailySummaries({
  items,
  error,
  disabled,
}: {
  items: DailySummary[];
  error: string | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  function makeNow() {
    setMsg(null);
    start(async () => {
      const res = await makeSummaryNow();
      if (!res.ok) setMsg(res.error);
      else router.refresh();
    });
  }

  return (
    <section className="card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-bold m-0">Daily summary</h2>
          <p className="text-[12px] text-inkMuted m-0">Claude writes yesterday&apos;s summary every morning at 07:30.</p>
        </div>
        <button
          type="button"
          onClick={makeNow}
          disabled={disabled || pending}
          className="flex-none rounded-full px-3 py-1.5 text-[12px] font-semibold border disabled:opacity-50"
          style={{ borderColor: "var(--line-strong)" }}
        >
          {pending ? "Writing… (about 30s)" : "Write yesterday's now"}
        </button>
      </div>

      {(error || msg) && (
        <div className="rounded-[9px] px-3 py-2 text-[12.5px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {msg ?? error}
        </div>
      )}

      {items.length === 0 && !error && <p className="text-[13px] text-inkMuted m-0">No summaries yet.</p>}

      {items.map((s, i) => (
        <details key={s.date} open={i === 0} className="rounded-[10px] border px-3 py-2" style={{ borderColor: "var(--line)" }}>
          <summary className="cursor-pointer text-[13px] font-semibold">{dayLabel(s.date)}</summary>
          <pre className="whitespace-pre-wrap text-[12.5px] leading-relaxed m-0 mt-2" style={{ fontFamily: "inherit" }}>
            {s.body}
          </pre>
          <button
            type="button"
            onClick={() =>
              requestLineShare({ files: [], text: s.body, title: "Send the daily summary to the LINE group." })
            }
            className="mt-2 w-full rounded-[10px] text-[13px] font-bold text-white"
            style={{ background: "#06C755", minHeight: 40 }}
          >
            Share to LINE
          </button>
        </details>
      ))}
    </section>
  );
}
