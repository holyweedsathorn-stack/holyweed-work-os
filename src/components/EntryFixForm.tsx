"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fixEntryTimes } from "@/app/(app)/hours/actions";

/**
 * Manager control on the Hours page: clock someone out who forgot, or fix a
 * shift's clock-in / clock-out time. Times are Bangkok, "YYYY-MM-DDTHH:MM".
 */
export function EntryFixForm({
  entryId,
  name,
  clockIn,
  clockOut,
  suggestedOut,
  suggestedLabel,
  mode,
}: {
  entryId: string;
  name: string;
  clockIn: string;
  clockOut: string | null;
  /** Pre-filled clock-out for a shift still open: the rostered end, or now. */
  suggestedOut: string;
  suggestedLabel: string;
  mode: "clock-out" | "fix";
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const inputStyle = {
    border: "1px solid var(--line-strong)",
    background: "var(--surface)",
    color: "var(--ink)",
  } as const;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setError(null);
        }}
        className="rounded-[8px] px-2.5 py-1 text-[12px] font-semibold"
        style={
          mode === "clock-out"
            ? { background: "var(--accent)", color: "#fff" }
            : { border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }
        }
      >
        {mode === "clock-out" ? "Clock out" : "Fix times"}
      </button>
    );
  }

  return (
    <form
      className="w-full rounded-[10px] p-3 mt-2 flex flex-col gap-2.5"
      style={{ background: "var(--surface-2)" }}
      action={(fd) => {
        setError(null);
        start(async () => {
          const res = await fixEntryTimes(fd);
          if (res.ok) {
            setOpen(false);
            router.refresh();
          } else setError(res.error);
        });
      }}
    >
      <input type="hidden" name="entryId" value={entryId} />
      <div className="text-[12.5px] font-semibold">
        {mode === "clock-out" ? `Clock out ${name}` : `Fix ${name}'s times`}
      </div>
      <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-2">
        <label className="text-[11.5px] text-inkMuted flex flex-col gap-1">
          Clock in
          <input type="datetime-local" name="clockIn" defaultValue={clockIn} required className="rounded-[8px] px-2 py-1.5 text-[13px]" style={inputStyle} />
        </label>
        <label className="text-[11.5px] text-inkMuted flex flex-col gap-1">
          Clock out {clockOut == null && <span>({suggestedLabel})</span>}
          <input
            type="datetime-local"
            name="clockOut"
            defaultValue={clockOut ?? suggestedOut}
            required={mode === "clock-out" || clockOut != null}
            className="rounded-[8px] px-2 py-1.5 text-[13px]"
            style={inputStyle}
          />
        </label>
      </div>
      <label className="text-[11.5px] text-inkMuted flex flex-col gap-1">
        Reason
        <input
          name="note"
          required
          maxLength={300}
          placeholder={mode === "clock-out" ? "Forgot to clock out, left at the end of the shift" : "e.g. clocked in late because the phone was flat"}
          className="rounded-[8px] px-2 py-1.5 text-[13px]"
          style={inputStyle}
        />
      </label>
      {error && (
        <p className="text-[12.5px] m-0" style={{ color: "var(--critical)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold"
          style={{ background: "var(--accent)", color: "#fff", opacity: pending ? 0.6 : 1 }}
        >
          {pending ? "Saving…" : mode === "clock-out" ? "Clock out" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold"
          style={{ border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
