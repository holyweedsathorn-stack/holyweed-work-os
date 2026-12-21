"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveComplianceItem, saveComplianceItem, type ComplianceInput } from "@/app/(app)/compliance/actions";
import { CATEGORIES, SUGGESTIONS, statusOf, type ComplianceItem } from "@/lib/compliance";
import { fmtDate } from "@/lib/dates";

type Opt = { id: string; name: string };

const inputClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent";
const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 42 };
const TONE = {
  critical: { background: "var(--critical-soft)", color: "var(--critical)" },
  warning: { background: "var(--warning-soft)", color: "var(--warning)" },
  good: { background: "var(--good-soft)", color: "var(--good)" },
};

const empty = (): ComplianceInput => ({ name: "", category: "licence", branchId: "", employeeId: "", reference: "", expiresOn: "", notes: "" });

export function ComplianceManager({
  items,
  archived,
  branches,
  employees,
  today,
}: {
  items: ComplianceItem[];
  archived: ComplianceItem[];
  branches: Opt[];
  employees: Opt[];
  today: string;
}) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [form, setForm] = useState<ComplianceInput | null>(items.length === 0 ? empty() : null);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const nameOf = (list: Opt[], id: string | null) => (id ? list.find((o) => o.id === id)?.name ?? "—" : null);
  const set = (k: keyof ComplianceInput, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = () =>
    form &&
    start(async () => {
      const res = await saveComplianceItem(form);
      if (!res.ok) return setError(res.error);
      setError(null);
      setForm(null);
      router.refresh();
    });

  const archive = (id: string, on: boolean) =>
    start(async () => {
      const res = await archiveComplianceItem(id, on);
      if (!res.ok) return setError(res.error);
      router.refresh();
    });

  const edit = (it: ComplianceItem) =>
    setForm({
      id: it.id,
      name: it.name,
      category: it.category,
      branchId: it.branch_id ?? "",
      employeeId: it.employee_id ?? "",
      reference: it.reference ?? "",
      expiresOn: it.expires_on,
      notes: it.notes ?? "",
    });

  const row = (it: ComplianceItem, isArchived = false) => {
    const st = statusOf(it.expires_on, today);
    const owner = nameOf(employees, it.employee_id) ?? nameOf(branches, it.branch_id) ?? "Whole business";
    return (
      <div key={it.id} className="py-3 flex items-start gap-3" style={{ borderTop: "1px solid var(--line)", opacity: isArchived ? 0.6 : 1 }}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-[14px]">{it.name}</span>
            {!isArchived && (
              <span className="chip" style={TONE[st.tone]}>
                {st.label}
              </span>
            )}
          </div>
          <div className="text-[12.5px] text-inkMuted mt-0.5">
            {owner} · {CATEGORIES.find((c) => c.id === it.category)?.label ?? it.category} · expires {fmtDate(it.expires_on)}
            {it.reference ? ` · No. ${it.reference}` : ""}
          </div>
          {it.notes && <div className="text-[12.5px] text-inkMuted mt-0.5 whitespace-pre-line">{it.notes}</div>}
        </div>
        <div className="flex gap-3 shrink-0 text-[12.5px] font-semibold">
          {isArchived ? (
            <button type="button" onClick={() => archive(it.id, false)} style={{ color: "var(--accent)" }} disabled={working}>
              Restore
            </button>
          ) : (
            <>
              <button type="button" onClick={() => edit(it)} style={{ color: "var(--accent)" }}>
                {st.tone === "good" ? "Edit" : "Renewed"}
              </button>
              <button type="button" onClick={() => archive(it.id, true)} className="text-inkMuted" disabled={working}>
                Archive
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      {form ? (
        <div className="rounded-[12px] p-3.5 mb-3" style={{ background: "var(--surface-2)" }}>
          <div className="font-semibold text-[13.5px] mb-2">{form.id ? "Update" : "Add a licence or document"}</div>
          {!form.id && (
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip"
                  style={form.name === s ? { background: "var(--accent)", color: "white" } : { background: "var(--surface)", color: "var(--ink-muted)" }}
                  onClick={() => setForm((f) => (f ? { ...f, name: s, category: s === "Work permit" || s === "Visa" ? "staff" : f.category } : f))}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={inputClass} style={inputStyle} placeholder="What is it? e.g. Cannabis shop licence" value={form.name} onChange={(e) => set("name", e.target.value)} />
            <select className={inputClass} style={inputStyle} value={form.category} onChange={(e) => set("category", e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            {form.category === "staff" ? (
              <select className={inputClass} style={inputStyle} value={form.employeeId} onChange={(e) => set("employeeId", e.target.value)}>
                <option value="">Which staff member?</option>
                {employees.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            ) : (
              <select className={inputClass} style={inputStyle} value={form.branchId} onChange={(e) => set("branchId", e.target.value)}>
                <option value="">Whole business</option>
                {branches.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            <label className="flex items-center gap-2 text-[13px] text-inkMuted">
              <span className="shrink-0">Expires</span>
              <input type="date" className={inputClass} style={inputStyle} value={form.expiresOn} onChange={(e) => set("expiresOn", e.target.value)} />
            </label>
            <input className={inputClass} style={inputStyle} placeholder="Licence / document number (optional)" value={form.reference} onChange={(e) => set("reference", e.target.value)} />
            <input className={inputClass} style={inputStyle} placeholder="Notes: where to renew, who handles it (optional)" value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          {error && <p className="text-[12.5px] mt-2 mb-0" style={{ color: "var(--critical)" }}>{error}</p>}
          <div className="flex gap-2 mt-3">
            <button
              type="button"
              disabled={working}
              onClick={save}
              className="rounded-[9px] px-4 text-[13px] font-semibold text-white disabled:opacity-50"
              style={{ background: "var(--accent)", minHeight: 42 }}
            >
              {working ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => { setForm(null); setError(null); }} className="px-3 text-[13px] text-inkMuted">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setForm(empty())}
          className="rounded-[9px] px-4 text-[13px] font-semibold text-white mb-3"
          style={{ background: "var(--accent)", minHeight: 42 }}
        >
          + Add licence or document
        </button>
      )}

      {items.length === 0 ? <p className="text-[13px] text-inkMuted">Nothing tracked yet.</p> : items.map((it) => row(it))}

      {archived.length > 0 && (
        <button type="button" className="text-[12.5px] text-inkMuted mt-3" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? "Hide" : "Show"} archived ({archived.length})
        </button>
      )}
      {showArchived && archived.map((it) => row(it, true))}
    </div>
  );
}
