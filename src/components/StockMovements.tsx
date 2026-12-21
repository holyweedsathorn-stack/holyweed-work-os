"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addStockMovement, deleteStockCount, deleteStockMovement } from "@/app/(app)/stock/actions";
import { fmtDate } from "@/lib/dates";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 40 };
const inputClass = "rounded-[9px] border px-3 text-[13.5px] outline-none focus:border-accent";

const KINDS: { id: string; label: string }[] = [
  { id: "delivery", label: "Delivery in" },
  { id: "transfer_in", label: "From the other shop" },
  { id: "transfer_out", label: "To the other shop" },
  { id: "waste", label: "Waste / sample / damaged" },
];

export type MovementRow = { id: string; on: string; shop: string; item: string; kind: string; grams: number; note: string | null; by: string };

/** Manager: log a movement for any shop and date, and remove a wrong one. */
export function StockMovements({
  rows,
  branches,
  items,
  today,
}: {
  rows: MovementRow[];
  branches: { id: string; name: string }[];
  items: { id: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ branchId: branches[0]?.id ?? "", itemId: "", kind: "delivery", grams: "", movedOn: today, note: "" });

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Something went wrong.");
      after?.();
      router.refresh();
    });
  }

  return (
    <div>
      <div className="grid gap-2 grid-cols-2 md:grid-cols-[1fr_1.4fr_1.4fr_90px_140px_auto] items-end">
        <select value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} className={inputClass} style={inputStyle}>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })} className={inputClass} style={inputStyle}>
          <option value="">Strain…</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className={inputClass} style={inputStyle}>
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
        <input value={f.grams} onChange={(e) => setF({ ...f, grams: e.target.value })} inputMode="decimal" placeholder="grams" className={inputClass} style={inputStyle} />
        <input type="date" value={f.movedOn} max={today} onChange={(e) => setF({ ...f, movedOn: e.target.value })} className={inputClass} style={inputStyle} />
        <button
          type="button"
          disabled={working}
          onClick={() => run(() => addStockMovement(f), () => setF({ ...f, grams: "", note: "" }))}
          className="rounded-[9px] px-4 text-[13px] font-semibold text-white disabled:opacity-60 col-span-2 md:col-span-1"
          style={{ background: "var(--accent)", minHeight: 40 }}
        >
          Add
        </button>
      </div>
      <input
        value={f.note}
        onChange={(e) => setF({ ...f, note: e.target.value })}
        placeholder="Note (supplier, reason for waste…)"
        className={`${inputClass} w-full mt-2`}
        style={inputStyle}
      />
      {error && <p className="text-[12.5px] mt-2" style={{ color: "var(--critical)" }}>{error}</p>}

      {rows.length === 0 ? (
        <p className="text-[13px] text-inkMuted mt-3">Nothing logged in the last 30 days.</p>
      ) : (
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-[12.8px]">
            <thead>
              <tr className="text-[11.5px] text-inkMuted text-left">
                <th className="pb-1.5 pr-2 font-semibold">Date</th>
                <th className="pb-1.5 pr-2 font-semibold">Shop</th>
                <th className="pb-1.5 pr-2 font-semibold">Strain</th>
                <th className="pb-1.5 pr-2 font-semibold">What</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Grams</th>
                <th className="pb-1.5 pr-2 font-semibold">By</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={{ borderTop: "1px solid var(--line)" }}>
                  <td className="py-1.5 pr-2 whitespace-nowrap">{fmtDate(r.on)}</td>
                  <td className="py-1.5 pr-2">{r.shop}</td>
                  <td className="py-1.5 pr-2">{r.item}</td>
                  <td className="py-1.5 pr-2">
                    {r.kind}
                    {r.note && <div className="text-[11.5px] text-inkMuted">{r.note}</div>}
                  </td>
                  <td className="py-1.5 pr-2 text-right num">{r.grams}</td>
                  <td className="py-1.5 pr-2">{r.by}</td>
                  <td className="py-1.5 text-right">
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => confirm("Delete this entry?") && run(() => deleteStockMovement(r.id))}
                      className="text-[12px] font-semibold"
                      style={{ color: "var(--critical)" }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Remove a count entered by mistake (the next one is then compared with the one before). */
export function DeleteCountButton({ id }: { id: string }) {
  const router = useRouter();
  const [working, start] = useTransition();
  return (
    <button
      type="button"
      disabled={working}
      onClick={() => {
        if (!confirm("Delete this count? Use this only for a count entered by mistake.")) return;
        start(async () => {
          const res = await deleteStockCount(id);
          if (!res.ok) alert(res.error);
          router.refresh();
        });
      }}
      className="text-[12px] font-semibold"
      style={{ color: "var(--critical)" }}
    >
      Delete count
    </button>
  );
}
