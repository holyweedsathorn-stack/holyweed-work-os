"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveSalesTarget } from "@/app/(app)/shop/target-actions";
import type { TargetSuggestion } from "@/lib/sales-targets";

type Row = { branchId: string; name: string; month: string; amount: number | null; suggestion?: TargetSuggestion | null };

const baht = (v: number) => `฿${v.toLocaleString("en-US")}`;

const monthLabel = (m: string) =>
  new Date(`${m}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Managers set each shop's monthly target, for this month and next. */
export function TargetEditor({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(rows.map((r) => [`${r.branchId}|${r.month}`, r.amount ? String(Math.round(r.amount)) : ""]))
  );
  const [msg, setMsg] = useState<{ key: string; text: string; ok: boolean } | null>(null);

  const save = (r: Row) => {
    const key = `${r.branchId}|${r.month}`;
    start(async () => {
      const res = await saveSalesTarget({ branchId: r.branchId, month: r.month, amount: values[key] ?? "" });
      setMsg({ key, ok: res.ok, text: res.ok ? "Saved" : res.error });
      if (res.ok) router.refresh();
    });
  };

  const months = [...new Set(rows.map((r) => r.month))];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {months.map((m) => (
        <div key={m}>
          <div className="text-[12px] font-semibold text-inkMuted mb-1.5">{monthLabel(m)}</div>
          {rows
            .filter((r) => r.month === m)
            .map((r) => {
              const key = `${r.branchId}|${r.month}`;
              const sg = r.suggestion;
              const use = (v: number) => setValues((x) => ({ ...x, [key]: String(v) }));
              return (
                <div key={key} className="mb-3">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] w-36 shrink-0 truncate">{r.name}</span>
                  <input
                    inputMode="numeric"
                    placeholder="No target"
                    value={values[key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                    className="flex-1 min-w-0 rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent num text-right"
                    style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 40 }}
                  />
                  <button type="button" disabled={working}
                    className="rounded-[9px] px-3.5 text-[13px] font-semibold text-white disabled:opacity-50"
                    style={{ background: "var(--accent)", minHeight: 40 }} onClick={() => save(r)}>
                    Save
                  </button>
                  {msg?.key === key && (
                    <span className="text-[12px]" style={{ color: msg.ok ? "var(--good)" : "var(--critical)" }}>
                      {msg.text}
                    </span>
                  )}
                </div>
                {sg && (
                  <div className="mt-1.5 rounded-[9px] px-2.5 py-2 text-[12px]" style={{ background: "var(--surface-2)" }}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-inkMuted">Suggested</span>
                      {[
                        { label: "Pace", v: sg.pace },
                        { label: "Recommended", v: sg.recommended, main: true },
                        { label: "Stretch", v: sg.stretch },
                      ].map((o) => (
                        <button key={o.label} type="button" onClick={() => use(o.v)}
                          className="rounded-full px-2.5 py-1 num"
                          style={{
                            border: `1px solid ${o.main ? "var(--accent)" : "var(--line-strong)"}`,
                            color: o.main ? "var(--accent)" : "inherit",
                            fontWeight: o.main ? 600 : 400,
                          }}>
                          {o.label} {baht(o.v)}
                        </button>
                      ))}
                    </div>
                    <p className="text-inkMuted mt-1.5 mb-0 leading-snug">{sg.why}</p>
                  </div>
                )}
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}
