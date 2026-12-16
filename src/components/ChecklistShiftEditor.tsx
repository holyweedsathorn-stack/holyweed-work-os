"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateChecklistItem, type ChecklistSetup } from "@/app/(app)/checklists/actions";
import { SHIFT_NAME, type ShiftCode } from "@/lib/shifts";

const CODES: ShiftCode[] = ["open", "mid", "close"];

type Setup = Extract<ChecklistSetup, { checklists: unknown }>["checklists"];

/**
 * Managers choose which shifts each checklist task is on, and whether staff
 * may mark it "Not needed this shift" (for tasks that depend on guests).
 * Changes save straight away and apply from the next time staff open the
 * list; already-submitted checklists keep what they had.
 */
export function ChecklistShiftEditor({ checklists }: { checklists: Setup }) {
  const router = useRouter();
  const [data, setData] = useState(checklists);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  function patchItem(itemId: string, patch: { shifts?: ShiftCode[]; optional?: boolean }) {
    setError(null);
    const before = data;
    setData((prev) =>
      prev.map((c) => ({ ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }))
    );
    start(async () => {
      const res = await updateChecklistItem(itemId, patch);
      if (!res.ok) {
        setData(before);
        setError(res.error);
      } else router.refresh();
    });
  }

  const countFor = (code: ShiftCode) => data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code)).length, 0);
  const countRequired = (code: ShiftCode) =>
    data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code) && !it.optional).length, 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        {CODES.map((code) => (
          <div key={code} className="rounded-[10px] px-3 py-2" style={{ background: "var(--surface-2)" }}>
            <div className="text-[11.5px] font-bold text-inkMuted">{SHIFT_NAME[code].toUpperCase()}</div>
            <div className="text-[18px] font-bold num">{countFor(code)} tasks</div>
            <div className="text-[11.5px] text-inkMuted">{countRequired(code)} always · rest only if guests</div>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      {data.map((c) => {
        const open = openId === c.id;
        return (
          <div key={c.id} style={{ borderTop: "1px solid var(--line)" }} className="pt-2">
            <button
              type="button"
              onClick={() => setOpenId(open ? null : c.id)}
              className="w-full flex items-center justify-between gap-2 text-left py-1"
            >
              <span className="min-w-0">
                <span className="text-[13.5px] font-semibold block">{c.title}</span>
                <span className="text-[12px] text-inkMuted">
                  {CODES.map((code) => `${SHIFT_NAME[code]} ${c.items.filter((it) => it.shifts.includes(code)).length}`).join(" · ")}
                </span>
              </span>
              <span className="text-[12px] font-semibold flex-none" style={{ color: "var(--accent)" }}>
                {open ? "Hide ▲" : "Edit ▼"}
              </span>
            </button>

            {open && (
              <div className="flex flex-col mt-1">
                {c.items.map((it) => (
                  <div key={it.id} className="py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                    <div className="text-[13px] font-semibold">{it.title}</div>
                    <div className="text-[11.5px] text-inkMuted mb-1.5">{it.section}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {CODES.map((code) => {
                        const on = it.shifts.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={on}
                            onClick={() => {
                              const next = on ? it.shifts.filter((s) => s !== code) : [...it.shifts, code];
                              if (next.length === 0) {
                                setError("A task needs at least one shift.");
                                return;
                              }
                              patchItem(it.id, { shifts: CODES.filter((s) => next.includes(s)) });
                            }}
                            className="rounded-full px-3 py-1 text-[12px] font-semibold"
                            style={{
                              border: `1px solid ${on ? "var(--accent)" : "var(--line-strong)"}`,
                              background: on ? "var(--accent)" : "transparent",
                              color: on ? "#fff" : "var(--ink-secondary)",
                            }}
                          >
                            {on ? "✓ " : ""}
                            {SHIFT_NAME[code]}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        aria-pressed={it.optional}
                        onClick={() => patchItem(it.id, { optional: !it.optional })}
                        className="rounded-full px-3 py-1 text-[12px] font-semibold"
                        style={{
                          border: "1px dashed var(--line-strong)",
                          background: it.optional ? "var(--line)" : "transparent",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        {it.optional ? "✓ Only if guests" : "Always needed"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
