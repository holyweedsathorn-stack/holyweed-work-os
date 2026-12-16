"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { resetChecklistSubmission, resetRecentChecklistSubmissions } from "@/app/(app)/checklists/actions";

/**
 * Manager-only reset for shift checklist submissions: one submission, or
 * everything from the last 24 hours. Deletes the submission and its photo so
 * the shift can submit that checklist again — handy while testing.
 */
export function ChecklistResetButton({ submissionId }: { submissionId?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const all = !submissionId;

  function onClick() {
    const msg = all
      ? "Reset ALL checklist submissions from the last 24 hours? Staff will be able to submit them again. This can't be undone."
      : "Reset this submission? The shift will be able to submit this checklist again. This can't be undone.";
    if (!confirm(msg)) return;
    start(async () => {
      const res = all ? await resetRecentChecklistSubmissions() : await resetChecklistSubmission(submissionId!);
      if (!res.ok) alert(res.error);
      else {
        if (all) alert(`Reset ${res.removed} submission${res.removed === 1 ? "" : "s"}.`);
        router.refresh();
      }
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className={`rounded-[7px] font-semibold disabled:opacity-60 ${all ? "px-3 py-1.5 text-[12.5px]" : "px-2 py-0.5 text-[11px] mt-1"}`}
      style={{ border: "1px solid var(--line-strong)", color: "var(--critical)" }}
    >
      {pending ? "Resetting…" : all ? "Reset last 24h" : "Reset"}
    </button>
  );
}
