"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { logStockMovement, submitStockCount, type StockCountForm } from "@/app/clock/stock-actions";
import { fmtDate } from "@/lib/dates";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 44 };
const inputClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent";

const KINDS: { id: string; label: string }[] = [
  { id: "delivery", label: "Delivery in" },
  { id: "transfer_in", label: "From the other shop" },
  { id: "transfer_out", label: "To the other shop" },
  { id: "waste", label: "Waste / sample / damaged" },
];

/**
 * Staff side of the flower stock count. The count is blind: staff only see
 * the strains, never what the app expects, so the number can't be made to
 * fit. Deliveries and waste are logged here as they happen.
 */
export function StockCount({ form }: { form: StockCountForm }) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [open, setOpen] = useState(form.due && !form.doneToday);
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const [mv, setMv] = useState({ itemId: "", kind: "delivery", grams: "", note: "" });
  const [mvError, setMvError] = useState<string | null>(null);
  const [mvSaved, setMvSaved] = useState<string | null>(null);

  if (form.items.length === 0) {
    return (
      <div className="card">
        <h2 className="font-display text-[16px] font-semibold m-0">Flower stock count</h2>
        <p className="text-[12.5px] text-inkMuted mt-1 mb-0">No strains set up yet. A manager adds them on the Stock page.</p>
      </div>
    );
  }

  const filled = form.items.filter((i) => (values[i.id] ?? "").trim() !== "").length;

  function submit() {
    setError(null);
    setSaved(null);
    start(async () => {
      const res = await submitStockCount({ lines: form.items.map((i) => ({ itemId: i.id, grams: values[i.id] ?? "" })), note });
      if (!res.ok) return setError(res.error);
      setValues({});
      setNote("");
      setOpen(false);
      setSaved("Count saved. Thank you!");
      router.refresh();
    });
  }

  function logMove() {
    setMvError(null);
    setMvSaved(null);
    start(async () => {
      const res = await logStockMovement(mv);
      if (!res.ok) return setMvError(res.error);
      setMv({ itemId: "", kind: mv.kind, grams: "", note: "" });
      setMvSaved("Saved.");
      router.refresh();
    });
  }

  return (
    <>
      <div className="card">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-[16px] font-semibold m-0">Flower stock count</h2>
          <span className="text-[12px] text-inkMuted">{form.branchName}</span>
        </div>
        {form.due && !form.doneToday ? (
          <p className="text-[12.5px] font-semibold mt-1.5 mb-0" style={{ color: "var(--warning)" }}>
            Weekly count due
            {form.lastCountedOn ? ` (last one ${fmtDate(form.lastCountedOn)})` : ""}.
          </p>
        ) : (
          <p className="text-[12.5px] text-inkMuted mt-1.5 mb-0">
            {form.doneToday ? "Done for today." : `Last count ${form.lastCountedOn ? fmtDate(form.lastCountedOn) : "—"}. Next one is due weekly.`}
          </p>
        )}
        {saved && <p className="text-[12.5px] mt-2 mb-0" style={{ color: "var(--good)" }}>✓ {saved}</p>}

        {!open ? (
          <button type="button" onClick={() => setOpen(true)} className="mt-3 text-[13px] font-semibold" style={{ color: "var(--accent)" }}>
            {form.doneToday ? "Redo today's count" : "Start the count"} ›
          </button>
        ) : (
          <div className="flex flex-col gap-2.5 mt-3">
            <p className="text-[12px] text-inkMuted m-0">
              Weigh each strain on the scale, including open jars.
              <br />
              Enter grams. Put 0 if there&apos;s none. Count at closing, after any delivery is in.
            </p>
            {form.items.map((i) => (
              <label key={i.id} className="flex items-center gap-2.5">
                <span className="flex-1 text-[13.5px] font-medium">{i.name}</span>
                <span className="relative w-[120px]">
                  <input
                    inputMode="decimal"
                    value={values[i.id] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [i.id]: e.target.value }))}
                    placeholder="0"
                    className={`${inputClass} pr-7 text-right`}
                    style={inputStyle}
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-inkMuted">g</span>
                </span>
              </label>
            ))}
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={inputClass} style={inputStyle} />
            {error && <p className="text-[12.5px] m-0" style={{ color: "var(--critical)" }}>{error}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={working}
                onClick={submit}
                className="flex-1 rounded-[10px] py-3 text-[14px] font-semibold text-white disabled:opacity-60"
                style={{ background: "var(--accent)" }}
              >
                {working ? "Saving…" : `Save count (${filled}/${form.items.length})`}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="px-4 text-[13px] font-semibold text-inkMuted">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="font-display text-[16px] font-semibold m-0">Flower in or out</h2>
        <p className="text-[12px] text-inkMuted mt-1 mb-3">Log deliveries, moves between shops and waste the same day, in grams.</p>
        <div className="flex flex-col gap-2.5">
          <select value={mv.itemId} onChange={(e) => setMv({ ...mv, itemId: e.target.value })} className={inputClass} style={inputStyle}>
            <option value="">Strain…</option>
            {form.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select value={mv.kind} onChange={(e) => setMv({ ...mv, kind: e.target.value })} className={`${inputClass} flex-1`} style={inputStyle}>
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            <span className="relative w-[110px]">
              <input
                inputMode="decimal"
                value={mv.grams}
                onChange={(e) => setMv({ ...mv, grams: e.target.value })}
                placeholder="0"
                className={`${inputClass} pr-7 text-right`}
                style={inputStyle}
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-inkMuted">g</span>
            </span>
          </div>
          <input
            value={mv.note}
            onChange={(e) => setMv({ ...mv, note: e.target.value })}
            placeholder={mv.kind === "waste" ? "Why? (required)" : "Note (optional), e.g. supplier"}
            className={inputClass}
            style={inputStyle}
          />
          {mvError && <p className="text-[12.5px] m-0" style={{ color: "var(--critical)" }}>{mvError}</p>}
          {mvSaved && <p className="text-[12.5px] m-0" style={{ color: "var(--good)" }}>✓ {mvSaved}</p>}
          <button
            type="button"
            disabled={working}
            onClick={logMove}
            className="rounded-[10px] py-2.5 text-[14px] font-semibold disabled:opacity-60"
            style={{ border: "1px solid var(--accent)", color: "var(--accent)" }}
          >
            Save
          </button>
        </div>
        {form.recentMoves.length > 0 && (
          <div className="mt-3">
            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-inkMuted mb-1">Last 7 days</div>
            {form.recentMoves.map((m) => (
              <div key={m.id} className="text-[12.5px] py-1.5" style={{ borderTop: "1px solid var(--line)" }}>
                <b>{m.grams}g</b> {m.item} · {m.kind}
                <div className="text-[11.5px] text-inkMuted">
                  {fmtDate(m.on)} · {m.by}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
