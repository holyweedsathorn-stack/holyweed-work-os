"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { logExpense, type RecentExpense } from "@/app/clock/expense-actions";
import { EXPENSE_CATEGORIES, expenseCategoryLabel, businessesForBranch, businessLabel } from "@/lib/expense-categories";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { requestLineShare } from "@/components/ShareToLine";
import { keepTyped } from "@/lib/form-submit";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 };

/**
 * Staff log an expense on their shift: category, amount, what it was for,
 * receipt photo. It goes into the expense log and onto the branch's Google
 * Sheet, then staff share the receipt + a short report to the LINE group.
 */
export function ExpenseForm({
  today,
  minDate,
  branchName,
  branchSlug,
  recent,
}: {
  today: string;
  minDate: string;
  branchName: string;
  branchSlug: string;
  recent: RecentExpense[];
}) {
  const businesses = businessesForBranch(branchSlug, branchName);
  const [business, setBusiness] = useState(businesses.length === 1 ? businesses[0].id : "");
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [working, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  function reset() {
    formRef.current?.reset();
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }

  function submit(formData: FormData) {
    setError(null);
    if (!business) {
      setError("Choose which business it was for.");
      return;
    }
    formData.set("business", business);
    start(async () => {
      const original = formData.get("receipt");
      let file = original instanceof File && original.size > 0 ? original : null;
      if (file) {
        const small = await shrinkPhoto(file);
        if (small) {
          file = new File([small], "receipt.jpg", { type: "image/jpeg" });
          formData.set("receipt", file);
        }
      }
      const res = await logExpense(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      reset();
      setBusiness(businesses.length === 1 ? businesses[0].id : "");
      setOpen(false);
      requestLineShare({
        files: file ? [file] : [],
        text: res.shareText,
        title: "Expense logged ✅ Now send the receipt to the LINE report group.",
      });
      router.refresh();
    });
  }

  const total = recent.filter((r) => r.date === today).reduce((s, r) => s + r.amount, 0);

  return (
    <div className="card flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-[15px] font-semibold m-0">Expenses</h2>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setError(null);
            }}
            className="text-[12.5px] font-semibold"
            style={{ color: "var(--accent)" }}
          >
            Log an expense
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      {open && (
        <form ref={formRef} onSubmit={keepTyped(submit)} className="flex flex-col gap-3">
          {businesses.length > 1 && (
            <div className="text-[12px] font-semibold text-inkSecondary">
              Which business is it for?
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {businesses.map((b) => {
                  const on = b.id === business;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBusiness(b.id)}
                      className="rounded-full border px-3 py-2 text-[13px] font-semibold"
                      style={{
                        borderColor: on ? "var(--accent)" : "var(--line-strong)",
                        background: on ? "var(--accent-soft)" : "var(--surface)",
                        color: on ? "var(--accent)" : "var(--ink-secondary)",
                      }}
                    >
                      {b.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <label className="text-[12px] font-semibold text-inkSecondary">
            Category
            <select name="category" defaultValue="operating" className="w-full rounded-[9px] border px-3 text-[14px] mt-1.5" style={inputStyle}>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary">
            Amount (฿)
            <input name="amount" inputMode="decimal" required placeholder="250" className="w-full rounded-[9px] border px-3 text-[14px] mt-1.5" style={inputStyle} />
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary">
            What was it for?
            <input name="description" required maxLength={300} placeholder="Ice and cups from 7-Eleven" className="w-full rounded-[9px] border px-3 text-[14px] mt-1.5" style={inputStyle} />
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary">
            Date
            <input name="expense_date" type="date" defaultValue={today} min={minDate} max={today} className="w-full rounded-[9px] border px-3 text-[14px] mt-1.5" style={inputStyle} />
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary">
            Receipt photo
            <input
              name="receipt"
              type="file"
              accept="image/*"
              capture="environment"
              required
              onChange={(e) => {
                const f = e.target.files?.[0];
                setPreview((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return f ? URL.createObjectURL(f) : null;
                });
              }}
              className="w-full rounded-[9px] border px-3 py-2 text-[14px] mt-1.5"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            />
          </label>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Receipt" className="w-full max-h-[220px] object-cover rounded-[9px]" style={{ border: "1px solid var(--line-strong)" }} />
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={working} className="flex-1 rounded-[11px] text-[15px] font-bold text-white disabled:opacity-60" style={{ background: "var(--accent)", minHeight: 50 }}>
              {working ? "Saving…" : "Log expense"}
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
              className="rounded-[11px] border px-5 text-[14px] font-semibold text-inkSecondary"
              style={{ borderColor: "var(--line-strong)", minHeight: 50 }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!open && (
        <p className="text-[12.5px] text-inkMuted m-0">
          Log every expense with a receipt photo — it goes onto the {branchName || "branch"} expense sheet and you send the receipt to the LINE group.
          {total > 0 && ` Today so far: ฿${total.toLocaleString("en-US", { maximumFractionDigits: 2 })}.`}
        </p>
      )}

      {recent.length > 0 && (
        <div className="flex flex-col">
          {recent.slice(0, 15).map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 py-2 text-[12.5px]" style={{ borderTop: "1px solid var(--line)" }}>
              <div className="min-w-0">
                <div className="font-semibold truncate">{r.description || expenseCategoryLabel(r.category)}</div>
                <div className="text-[11.5px] text-inkMuted">
                  {r.date} · {businessLabel(r.business, branchName) ?? "business not set"} · {expenseCategoryLabel(r.category)} · {r.byName}
                  {r.source === "sheet" ? " · from sheet" : r.onSheet ? "" : " · syncing to sheet…"}
                </div>
              </div>
              <div className="font-semibold num flex-none">฿{r.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
