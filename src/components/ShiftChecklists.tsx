"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { submitShiftChecklist, type MyShiftChecklists, type ShiftChecklistView } from "@/app/clock/shift-checklist-actions";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { fmtTimeBKK } from "@/lib/types";

/**
 * The shift checklists (shop floor, toilet, hostel check-in, hostel
 * cleaning) that used to be a photo posted in the LINE group. Tick what you
 * did, attach the photo, submit once for the whole shift. The photo is
 * required — that is the proof, and it is what the KPI counts.
 */
export function ShiftChecklists({ data }: { data: MyShiftChecklists }) {
  if (!data.shift || data.checklists.length === 0) return null;
  const done = data.checklists.filter((c) => c.submission).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="px-1">
        <h2 className="font-display text-[15px] font-semibold m-0">Shift checklists</h2>
        <p className="text-[12px] text-inkMuted m-0 mt-0.5">
          {data.shift.label} · {done} of {data.checklists.length} done — tick the tasks, attach the photo, submit.
        </p>
      </div>
      {data.checklists.map((c) => (
        <CollapsibleSection
          key={c.id}
          title={c.title}
          subtitle={
            c.submission
              ? `Done by ${c.submission.byName} · ${fmtTimeBKK(c.submission.at)}`
              : "Not submitted yet"
          }
        >
          <ChecklistForm checklist={c} />
        </CollapsibleSection>
      ))}
    </div>
  );
}

function ChecklistForm({ checklist }: { checklist: ShiftChecklistView }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const sub = checklist.submission;

  if (sub) {
    return (
      <div className="card text-[13px]">
        <div className="font-semibold" style={{ color: "var(--accent)" }}>
          Submitted with photo — {sub.ticked} of {sub.total} tasks ticked
        </div>
        <div className="text-inkMuted text-[12px] mt-1">
          By {sub.byName} at {fmtTimeBKK(sub.at)}. One submission covers the whole shift.
        </div>
      </div>
    );
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await submitShiftChecklist(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="card flex flex-col gap-4">
      <input type="hidden" name="checklist_id" value={checklist.id} />
      {checklist.sections.map((sec) => (
        <div key={sec.name}>
          <div className="text-[11.5px] font-bold text-inkMuted mb-2">{sec.name.toUpperCase()}</div>
          <div className="flex flex-col gap-2.5">
            {sec.items.map((it) => (
              <label key={it.id} className="flex items-start gap-2.5 text-[13px] cursor-pointer">
                <input type="checkbox" name="ticked" value={it.id} className="mt-1 w-[18px] h-[18px] flex-none" />
                <span>
                  <span className="font-semibold block">{it.title}</span>
                  {it.standard && <span className="text-inkMuted text-[12px] block">{it.standard}</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
      ))}

      <label className="text-[12px] font-semibold text-inkSecondary block">
        Photo (required)
        <input name="photo" type="file" accept="image/*" capture="environment" className="block w-full text-[13px] mt-1.5" />
      </label>

      <label className="text-[12px] font-semibold text-inkSecondary block">
        Notes (optional)
        <input
          name="note"
          maxLength={500}
          placeholder="Damaged fixtures, low supplies…"
          className="w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5"
          style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 44 }}
        />
      </label>

      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-[10px] text-[13.5px] font-bold text-white disabled:opacity-60"
        style={{ background: "var(--accent)", minHeight: 46 }}
      >
        {pending ? "Submitting…" : "Submit checklist"}
      </button>
    </form>
  );
}
