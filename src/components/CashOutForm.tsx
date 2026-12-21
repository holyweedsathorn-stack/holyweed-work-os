"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordCashMove, type CashOutSetup } from "@/app/clock/cash-out-actions";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { CASH_MOVE_LABEL, type CashMoveKind } from "@/lib/money";
import { SHOP_SALES_DAY_ROLLOVER_HOUR } from "@/lib/shop-sales";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 };
const inputClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5";
const baht = (n: number) => `฿${Math.round(n).toLocaleString("en-US")}`;

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Cash taken out of the drawer at closing (above the float): deposited at
 * the bank or handed to management, with a photo. Also a float top-up.
 */
export function CashOutForm({
  setup,
  today,
  bangkokHour,
}: {
  setup: Extract<CashOutSetup, { ok: true }>;
  today: string;
  bangkokHour: number;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [working, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<CashMoveKind>("bank_deposit");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const defaultDate = bangkokHour < SHOP_SALES_DAY_ROLLOVER_HOUR ? addDays(today, -1) : today;

  function submit(formData: FormData) {
    setError(null);
    setSaved(null);
    formData.set("kind", kind);
    start(async () => {
      const original = formData.get("photo");
      if (original instanceof File && original.size > 0) {
        const small = await shrinkPhoto(original);
        if (small) formData.set("photo", new File([small], "cash.jpg", { type: "image/jpeg" }));
      }
      const res = await recordCashMove(formData);
      if (!res.ok) return setError(res.error);
      formRef.current?.reset();
      setSaved(`Saved: ${baht(Number(String(formData.get("amount")).replace(/[,\s฿]/g, "")))} · ${CASH_MOVE_LABEL[kind].toLowerCase()}.`);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <h2 className="font-display text-[15px] font-semibold">Cash taken out</h2>
        <span className="text-[12px] text-inkMuted">{setup.branchName}</span>
      </div>
      <p className="text-[12.5px] text-inkMuted m-0">
        After counting, take out the cash above the float and log where it went.
      </p>
      {saved && !open && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium mt-2" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
          {saved}
        </div>
      )}
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="text-[12.5px] font-semibold mt-2" style={{ color: "var(--accent)" }}>
          Log cash taken out
        </button>
      )}
      {open && (
        <form ref={formRef} action={submit} className="flex flex-col gap-3 mt-2">
          {error && (
            <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
              {error}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(CASH_MOVE_LABEL) as CashMoveKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold"
                style={
                  kind === k
                    ? { background: "var(--accent)", color: "#fff" }
                    : { border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }
                }
              >
                {CASH_MOVE_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="text-[12px] font-semibold text-inkSecondary block">
              Date
              <input name="move_date" type="date" defaultValue={defaultDate} max={today} className={inputClass} style={inputStyle} />
            </label>
            <label className="text-[12px] font-semibold text-inkSecondary block">
              Amount
              <input name="amount" type="text" inputMode="decimal" placeholder="฿0" className={inputClass} style={inputStyle} />
            </label>
          </div>
          {kind === "bank_deposit" && (
            <label className="text-[12px] font-semibold text-inkSecondary block">
              Into which account
              <select name="account_id" className={inputClass} style={inputStyle} defaultValue="">
                <option value="" disabled>
                  Pick the account
                </option>
                {setup.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === "to_management" && (
            <label className="text-[12px] font-semibold text-inkSecondary block">
              Handed to
              <input name="handed_to" type="text" placeholder="e.g. Naing One" className={inputClass} style={inputStyle} />
            </label>
          )}
          <label className="text-[12px] font-semibold text-inkSecondary block">
            {kind === "bank_deposit" ? "Photo of the deposit slip" : kind === "to_management" ? "Photo of the handover" : "Photo (optional)"}
            <input
              name="photo"
              type="file"
              accept="image/*"
              capture="environment"
              className="w-full rounded-[9px] border px-3 py-2 text-[14px] mt-1.5"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            />
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary block">
            Note (optional)
            <input name="note" type="text" className={inputClass} style={inputStyle} />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={working}
              className="flex-1 rounded-[11px] text-[15px] font-bold text-white disabled:opacity-60"
              style={{ background: "var(--accent)", minHeight: 50 }}
            >
              {working ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-[11px] border px-5 text-[14px] font-semibold text-inkSecondary"
              style={{ borderColor: "var(--line-strong)", minHeight: 50 }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {setup.recent.length > 0 && (
        <div className="mt-3 pt-2" style={{ borderTop: "1px solid var(--line)" }}>
          {setup.recent.map((r, i) => (
            <div key={i} className="flex justify-between gap-2 py-1.5 text-[12.5px]">
              <span className="text-inkSecondary">
                {fmtDay(r.date)} · {r.where} · {r.by}
              </span>
              <span className="num font-semibold">
                {r.kind === "top_up" ? "+" : "−"}
                {baht(r.amount)} {r.confirmed ? "✓" : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
