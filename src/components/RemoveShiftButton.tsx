"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeShift } from "@/app/(app)/schedule/actions";

/** Remove one of a person's two shifts on a day (Double shifts card). */
export function RemoveShiftButton({
  employeeId,
  date,
  code,
  label,
  name,
}: {
  employeeId: string;
  date: string;
  code: string;
  label: string;
  name: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Remove ${name}'s ${label} shift on ${date}? Their other shift that day stays.`)) return;
          setError(null);
          start(async () => {
            const res = await removeShift(employeeId, date, code);
            if (res.ok) router.refresh();
            else setError(res.error);
          });
        }}
        className="rounded-[8px] px-2.5 py-1 text-[12px] font-semibold"
        style={{ border: "1px solid var(--line-strong)", color: "var(--critical)", opacity: pending ? 0.6 : 1 }}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error && (
        <span className="text-[11.5px]" style={{ color: "var(--critical)" }}>
          {error}
        </span>
      )}
    </span>
  );
}
