"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { logManagementExpense, deleteManagementExpense } from "@/app/(app)/expenses/actions";
import { EXPENSE_CATEGORIES, businessesForBranch } from "@/lib/expense-categories";
import { PAID_FROM, MANAGEMENT_MAX_DAYS_BACK } from "@/lib/management-expenses";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { keepTyped } from "@/lib/form-submit";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 44 };
const inputClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5";

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function Pills({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: { id: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 mt-1.5">
      <input type="hidden" name={name} value={value} />
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => onChange(o.id)}
            className="rounded-full border px-3 py-1.5 text-[12.5px] font-semibold"
            style={{
              borderColor: on ? "var(--accent)" : "var(--line-strong)",
              background: on ? "var(--accent-soft)" : "var(--surface)",
              color: on ? "var(--accent)" : "var(--ink-secondary)",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Management's "Log an expense" card on the Expenses page. */
export function ManagementExpenseForm({
  branches,
  today,
}: {
  branches: { id: string; name: string; slug: string }[];
  today: string;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [working, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [category, setCategory] = useState("operating");
  const [shop, setShop] = useState("");
  const [paidFrom, setPaidFrom] = useState("expenses_account");

  // Each branch's businesses (shop, hostel, bistro), then Shared. Sent as "branchId|business".
  const shopOptions = [
    ...branches.flatMap((b) => businessesForBranch(b.slug, b.name).map((x) => ({ id: `${b.id}|${x.id}`, label: x.label }))),
    { id: "shared", label: "Shared" },
  ];

  function submit(formData: FormData) {
    setError(null);
    setSaved(false);
    if (!shop) {
      setError("Choose which business it was for, or Shared.");
      return;
    }
    start(async () => {
      const original = formData.get("receipt");
      if (original instanceof File && original.size > 0 && original.type.startsWith("image/")) {
        const small = await shrinkPhoto(original);
        if (small) formData.set("receipt", new File([small], "receipt.jpg", { type: "image/jpeg" }));
      }
      const res = await logManagementExpense(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      formRef.current?.reset();
      setShop("");
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-3">Log an expense</h3>
      <form ref={formRef} onSubmit={keepTyped(submit)} className="flex flex-col gap-3">
        {error && (
          <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
            {error}
          </div>
        )}
        {saved && (
          <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
            Expense saved.
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <label className="text-[12px] font-semibold text-inkSecondary">
            Amount
            <input name="amount" type="text" inputMode="decimal" placeholder="฿0" className={inputClass} style={inputStyle} />
          </label>
          <label className="text-[12px] font-semibold text-inkSecondary">
            Date paid
            <input
              name="expense_date"
              type="date"
              defaultValue={today}
              min={addDays(today, -MANAGEMENT_MAX_DAYS_BACK)}
              max={today}
              className={inputClass}
              style={inputStyle}
            />
          </label>
        </div>

        <label className="text-[12px] font-semibold text-inkSecondary">
          What was it for
          <input name="description" type="text" maxLength={300} placeholder="Electricity bill, December" className={inputClass} style={inputStyle} />
        </label>

        <div className="text-[12px] font-semibold text-inkSecondary">
          Which business
          <Pills name="branch" options={shopOptions} value={shop} onChange={setShop} />
        </div>

        <div className="text-[12px] font-semibold text-inkSecondary">
          Paid from
          <Pills name="paid_from" options={PAID_FROM} value={paidFrom} onChange={setPaidFrom} />
        </div>

        <div className="text-[12px] font-semibold text-inkSecondary">
          Category
          <Pills name="category" options={EXPENSE_CATEGORIES} value={category} onChange={setCategory} />
        </div>

        <label className="text-[12px] font-semibold text-inkSecondary">
          Receipt (photo or PDF)
          <input
            name="receipt"
            type="file"
            accept="image/*,application/pdf"
            required
            className="w-full rounded-[9px] border px-3 py-2 text-[14px] mt-1.5"
            style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
          />
        </label>

        <button
          type="submit"
          disabled={working}
          className="rounded-[11px] text-[15px] font-bold text-white disabled:opacity-60"
          style={{ background: "var(--accent)", minHeight: 48 }}
        >
          {working ? "Saving…" : "Save expense"}
        </button>
      </form>
    </div>
  );
}

/** Small "Delete" link for a management expense in the list. */
export function DeleteExpenseButton({ id }: { id: string }) {
  const router = useRouter();
  const [working, start] = useTransition();
  return (
    <button
      type="button"
      disabled={working}
      onClick={() => {
        if (!confirm("Delete this expense and its receipt? This can't be undone.")) return;
        start(async () => {
          const res = await deleteManagementExpense(id);
          if (!res.ok) alert(res.error);
          router.refresh();
        });
      }}
      className="text-[12px] font-semibold disabled:opacity-50"
      style={{ color: "var(--critical)" }}
    >
      {working ? "…" : "Delete"}
    </button>
  );
}
