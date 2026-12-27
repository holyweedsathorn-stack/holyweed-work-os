"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveTxnCheck, clearTxnCheck } from "@/app/(app)/money-check/actions";
import type { MoneyCheckData, MoneyRow, CheckStatus } from "@/lib/money-check";
import { fmtTHB, fmtDateBKK } from "@/lib/types";
import { shrinkPhoto } from "@/lib/shrink-photo";

const STATUS: Record<CheckStatus, { label: string; color: string; bg: string }> = {
  slip: { label: "Slip ✓", color: "var(--good)", bg: "var(--good-soft)" },
  matched: { label: "Expense ✓", color: "var(--good)", bg: "var(--good-soft)" },
  own_transfer: { label: "Own accounts", color: "var(--ink-secondary)", bg: "var(--surface-2)" },
  tagged: { label: "OK", color: "var(--good)", bg: "var(--good-soft)" },
  explained: { label: "Explained", color: "var(--accent)", bg: "var(--accent-soft)" },
  needs: { label: "To check", color: "var(--critical)", bg: "var(--critical-soft)" },
};

const BUSINESS_OPTIONS = [
  ["", "Which business? (optional)"],
  ["shop", "Shop"],
  ["hostel", "Hostel"],
  ["bistro", "Holy Bistro"],
  ["shared", "Shared / company"],
];

type Tab = "out" | "in" | "card";

export function MoneyCheckBoard({ data, slipUrls }: { data: MoneyCheckData; slipUrls: Record<string, string> }) {
  const [tab, setTab] = useState<Tab>("out");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const outNeeds = data.out.filter((r) => r.status === "needs");
  const inNeeds = data.inn.filter((r) => r.status === "needs");
  const fee = data.card.silomCard > 0 ? 1 - data.card.payout / data.card.silomCard : null;

  const rows = tab === "out" ? data.out : data.inn;
  const list = onlyOpen ? rows.filter((r) => r.status === "needs") : rows;
  const outstanding = (rs: MoneyRow[]) => rs.filter((r) => r.status === "needs").reduce((t, r) => t + r.amount, 0);

  return (
    <div className="flex flex-col gap-3.5 max-w-[920px]">
      <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-3">
        <Tile
          on={tab === "out"}
          onClick={() => setTab("out")}
          title="Money out"
          value={outNeeds.length ? `${outNeeds.length} to check` : "All checked"}
          bad={outNeeds.length > 0}
          sub={`${data.out.length} payments · ${fmtTHB(outstanding(data.out))} without a slip`}
        />
        <Tile
          on={tab === "in"}
          onClick={() => setTab("in")}
          title="Money in"
          value={inNeeds.length ? `${inNeeds.length} to explain` : "All explained"}
          bad={inNeeds.length > 0}
          sub={`${data.inn.length} deposits · ${fmtTHB(outstanding(data.inn))} not explained`}
        />
        <Tile
          on={tab === "card"}
          onClick={() => setTab("card")}
          title="Card machine vs Silom"
          value={fee == null ? "—" : fee >= 0 ? `${(fee * 100).toFixed(1)}% less` : `${(-fee * 100).toFixed(1)}% more`}
          bad={fee != null && (fee < 0 || fee > 0.04)}
          sub={
            data.card.days.length
              ? `Paid out ${fmtTHB(data.card.payout)} for ${fmtTHB(data.card.silomCard)} of card sales`
              : "Upload the SCB statement to see this"
          }
        />
      </div>

      {tab !== "card" ? (
        <div className="card">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
            <h3 className="font-display text-[15px] font-semibold">
              {tab === "out" ? "Payments out of the bank" : "Money into the bank"}
            </h3>
            <button
              type="button"
              onClick={() => setOnlyOpen((v) => !v)}
              className="text-[12.5px] font-semibold"
              style={{ color: "var(--accent)" }}
            >
              {onlyOpen ? "Show all" : "Show only what to check"}
            </button>
          </div>
          <p className="text-[12.5px] text-inkMuted mb-3">
            {tab === "out"
              ? "Each payment needs its slip: attach the photo or its Google Drive link, or write what it was for. Payments that match a logged expense, or money moved between your own accounts, are ticked automatically."
              : "Sales, card machine payouts, OTA payouts and moves between your own accounts are ticked automatically. Anything else needs a note saying where it came from."}
          </p>
          {list.length === 0 ? (
            <p className="text-[13px] py-3" style={{ color: "var(--good)" }}>
              Nothing left to check here. ✓
            </p>
          ) : (
            <div className="flex flex-col">
              {list.slice(0, 200).map((r) => (
                <Row key={r.id} r={r} slipUrl={r.slipPath ? slipUrls[r.slipPath] : undefined} />
              ))}
              {list.length > 200 && (
                <p className="text-[12px] text-inkMuted pt-2">Showing the newest 200 of {list.length}.</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <CardCard data={data} />
      )}

      <p className="text-[11.5px] text-inkMuted">
        Statements up to:{" "}
        {data.accounts.map((a, i) => (
          <span key={a.id}>
            {i ? " · " : ""}••••{a.label.match(/(\d{4})\)?\s*$/)?.[1]} {a.last ? fmtDateBKK(a.last) : "none yet"}
          </span>
        ))}
        . Upload newer statements on Bank reconciliation to check later transactions.
      </p>
    </div>
  );
}

function Tile(p: { on: boolean; onClick: () => void; title: string; value: string; sub: string; bad: boolean }) {
  return (
    <button
      type="button"
      onClick={p.onClick}
      className="text-left rounded-[12px] px-3.5 py-3"
      style={{ border: `1px solid ${p.on ? "var(--accent)" : "var(--line)"}`, background: p.on ? "var(--accent-soft)" : "var(--surface)" }}
    >
      <div className="text-[12px] font-semibold text-inkSecondary">{p.title}</div>
      <div className="text-[19px] font-semibold leading-tight mt-0.5" style={{ color: p.bad ? "var(--critical)" : "var(--good)" }}>
        {p.value}
      </div>
      <div className="text-[11.5px] text-inkMuted mt-0.5">{p.sub}</div>
    </button>
  );
}

function Row({ r, slipUrl }: { r: MoneyRow; slipUrl?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const s = STATUS[r.status];

  function save(formData: FormData) {
    setErr(null);
    start(async () => {
      if (file) {
        const small = file.type.startsWith("image/") ? await shrinkPhoto(file) : null;
        formData.set("slip", small ? new File([small], "slip.jpg", { type: "image/jpeg" }) : file);
      }
      const res = await saveTxnCheck(formData);
      if (!res.ok) setErr(res.error);
      else {
        setFile(null);
        router.refresh();
      }
    });
  }

  return (
    <details className="group py-2" style={{ borderTop: "1px solid var(--line)" }}>
      <summary className="list-none cursor-pointer [&::-webkit-details-marker]:hidden flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium truncate">{r.description}</div>
          <div className="text-[11px] text-inkMuted">
            {fmtDateBKK(r.date)}
            {r.time ? ` · ${r.time}` : ""} · {r.account}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="num text-[13.5px] font-semibold" style={{ color: r.direction === "in" ? "var(--good)" : "var(--ink)" }}>
            {r.direction === "in" ? "+" : "−"}
            {fmtTHB(r.amount)}
          </div>
          <span className="chip text-[10.5px]" style={{ color: s.color, background: s.bg }}>
            {s.label}
          </span>
        </div>
      </summary>

      <div className="mt-2 rounded-[10px] p-3 text-[12.5px] flex flex-col gap-2" style={{ background: "var(--surface-2)" }}>
        <div className="text-inkSecondary">
          {r.reason}
          {r.checkedBy ? ` · by ${r.checkedBy}` : ""}
        </div>
        {r.note && <div>Note: {r.note}</div>}
        {(slipUrl || r.driveUrl) && (
          <div className="flex gap-3 flex-wrap">
            {slipUrl && (
              <a href={slipUrl} target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent)" }}>
                Open slip photo
              </a>
            )}
            {r.driveUrl && (
              <a href={r.driveUrl} target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent)" }}>
                Open in Google Drive
              </a>
            )}
          </div>
        )}

        <form action={save} className="flex flex-col gap-2">
          <input type="hidden" name="id" value={r.id} />
          {r.direction === "out" && (
            <div className="grid gap-2 grid-cols-1 sm:grid-cols-2">
              <label className="text-[11.5px] font-semibold text-inkSecondary">
                Slip photo
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-[12px] mt-1"
                />
              </label>
              <label className="text-[11.5px] font-semibold text-inkSecondary">
                or Google Drive link
                <input
                  name="drive_url"
                  defaultValue={r.driveUrl ?? ""}
                  placeholder="https://drive.google.com/…"
                  className="w-full rounded-[8px] border px-2 py-1.5 text-[12.5px] mt-1"
                  style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
                />
              </label>
            </div>
          )}
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-[1fr_200px]">
            <input
              name="note"
              defaultValue={r.note ?? ""}
              placeholder={r.direction === "out" ? "What was it for? e.g. rent December" : "Where did it come from? e.g. owner top-up"}
              className="rounded-[8px] border px-2 py-1.5 text-[12.5px]"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            />
            <select
              name="business"
              defaultValue={r.business ?? ""}
              className="rounded-[8px] border px-2 py-1.5 text-[12.5px]"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            >
              {BUSINESS_OPTIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {err && <div style={{ color: "var(--critical)" }}>{err}</div>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-[9px] px-4 py-2 text-[13px] font-bold text-white"
              style={{ background: "var(--accent)" }}
            >
              {pending ? "Saving…" : "Save"}
            </button>
            {(r.status === "slip" || r.status === "explained") && (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await clearTxnCheck(r.id);
                    if (!res.ok) setErr(res.error);
                    else router.refresh();
                  })
                }
                className="rounded-[9px] px-3 py-2 text-[12.5px] font-semibold border"
                style={{ borderColor: "var(--line-strong)" }}
              >
                Undo
              </button>
            )}
          </div>
        </form>
      </div>
    </details>
  );
}

function CardCard({ data }: { data: MoneyCheckData }) {
  const fmtCovers = (c: string) => {
    if (!c) return "no Silom card sales";
    const [a, b] = c.split("|");
    return b ? `${fmtDateBKK(a)} – ${fmtDateBKK(b)}` : fmtDateBKK(a);
  };
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Card machine payouts vs Silom card sales</h3>
      <p className="text-[12.5px] text-inkMuted mb-3">
        The card machine pays each day&apos;s card sales out two days later, minus the bank&apos;s fee of about 2–3%
        (sales on the 7th arrive on the 9th; days with no payout roll into the next one). A row in red means Silom&apos;s
        card sales for those days don&apos;t match what the machine paid: a card payment was rung up as cash or
        PromptPay in Silom, or the other way round.
      </p>
      {data.card.silomCard > 0 && (
        <div
          className="rounded-[10px] px-3 py-2.5 mb-3 text-[13px]"
          style={{
            background: data.card.payout > data.card.silomCard ? "var(--critical-soft)" : "var(--good-soft)",
          }}
        >
          <b>Total:</b> payouts {fmtTHB(data.card.payout)} vs Silom card sales {fmtTHB(data.card.silomCard)}.{" "}
          {data.card.payout > data.card.silomCard
            ? `The card machine paid out ${fmtTHB(data.card.payout - data.card.silomCard)} more than Silom recorded as card, before the fee. Some card payments were probably rung up as cash or PromptPay in Silom, so ask staff to pick Card in Silom whenever the customer pays on the machine.`
            : "That's in line with the bank's fee."}
          {data.card.splitMissing.length > 0 &&
            ` Left out of the total: ${data.card.splitMissing.map((d) => fmtDateBKK(d)).join(", ")}, which ${
              data.card.splitMissing.length === 1 ? "was" : "were"
            } imported without Silom's cash / card / PromptPay split. Import ${
              data.card.splitMissing.length === 1 ? "that day" : "those days"
            } again on Import sales.`}
        </div>
      )}
      {data.card.days.length === 0 ? (
        <p className="text-[13px] text-inkMuted">No card machine payouts yet. Upload the SCB statement on Bank reconciliation.</p>
      ) : (
        <table className="w-full text-[12.5px] border-collapse">
          <thead>
            <tr className="text-left text-inkMuted text-[11px] uppercase tracking-wide">
              <th className="pb-2 font-semibold">Paid out</th>
              <th className="pb-2 font-semibold">For sales on</th>
              <th className="pb-2 font-semibold text-right">Payout</th>
              <th className="pb-2 font-semibold text-right">Silom card</th>
              <th className="pb-2 font-semibold text-right">Check</th>
            </tr>
          </thead>
          <tbody>
            {data.card.days.map((d) => {
              const less = d.silomCard > 0 ? 1 - d.payout / d.silomCard : null;
              const odd = less == null || less < 0 || less > 0.04;
              const noSplit = d.splitMissing.length > 0;
              return (
                <tr key={d.date} style={{ borderTop: "1px solid var(--line)" }}>
                  <td className="py-1.5 num">
                    {d.paidOn.map((p) => fmtDateBKK(p)).join(" + ")}
                    {d.paidOn.length > 1 && !noSplit && <div className="text-[11px] text-inkMuted">{d.paidOn.length} payouts together</div>}
                  </td>
                  <td className="py-1.5 num text-inkMuted">{fmtCovers(d.covers)}</td>
                  <td className="py-1.5 num text-right">{fmtTHB(d.payout)}</td>
                  <td className="py-1.5 num text-right">{fmtTHB(d.silomCard)}</td>
                  <td
                    className="py-1.5 num text-right font-semibold"
                    style={{ color: noSplit ? "var(--warning)" : odd ? "var(--critical)" : "var(--good)" }}
                  >
                    {noSplit
                      ? `Silom split missing for ${d.splitMissing.map((x) => fmtDateBKK(x)).join(", ")}`
                      : less == null
                      ? `+${fmtTHB(d.payout)} not in Silom`
                      : odd
                        ? `${d.payout > d.silomCard ? "+" : "−"}${fmtTHB(Math.abs(d.payout - d.silomCard))}`
                        : `fee ${(less * 100).toFixed(1)}% ✓`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="text-[12px] text-inkMuted mt-3">
        <b>Why the fee changes:</b> the bank charges a different rate for each kind of card. Thai debit cards cost the
        least (about 1.5%), Thai credit cards more, and foreign Visa / Mastercard cards the most (about 3%+), plus 7% VAT
        on the fee. A payout with mostly tourists&apos; cards shows a higher fee than one with mostly Thai cards. The
        exact rate per card type is on the card machine&apos;s settlement slip or SCB&apos;s merchant fee schedule.
      </p>
    </div>
  );
}
