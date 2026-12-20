"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  confirmCashMove,
  deleteEntry,
  deleteTransfer,
  logEntry,
  logTransfer,
  saveAccount,
  setFloat,
  type MoneyBoard as Board,
} from "@/app/(app)/money/actions";
import { CASH_MOVE_LABEL, ENTRY_KINDS, ROLE_LABEL, type AccountRole, type EntryKind } from "@/lib/money";
import { SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

type Ok = Extract<Board, { ok: true }>;

const baht = (n: number) => `${n < 0 ? "−" : ""}฿${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());

const field = "w-full rounded-[8px] border px-2.5 py-1.5 text-[13px]";
const fieldStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" };
const Label = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <label className="text-[11.5px] font-semibold text-inkSecondary flex flex-col gap-1">
    {t}
    {children}
  </label>
);

export function MoneyBoard({ board }: { board: Ok }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error);
      after?.();
      router.refresh();
    });
  }

  return (
    <>
      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}
      <Accounts board={board} run={run} busy={busy} />
      <LogMoney board={board} run={run} busy={busy} />
      <Drawers board={board} run={run} busy={busy} />
      <CashMoves board={board} run={run} busy={busy} />
      <Card board={board} />
    </>
  );
}

type RunProps = { board: Ok; run: (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) => void; busy: boolean };

function Accounts({ board, run, busy }: RunProps) {
  const blank = { label: "", bankName: "", last4: "", role: "operations" as AccountRole, openingBalance: "", openingDate: today() };
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(blank);

  const startEdit = (id: string | "new") => {
    if (id === "new") setForm(blank);
    else {
      const a = board.accounts.find((x) => x.id === id)!;
      setForm({
        label: a.label,
        bankName: a.bankName ?? "",
        last4: (a.last4 ?? "").replace(/\D/g, ""),
        role: a.role,
        openingBalance: String(a.openingBalance || ""),
        openingDate: a.openingDate ?? today(),
      });
    }
    setEditing(id);
  };

  const formUi = (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mt-2">
      <Label t="Name">
        <input className={field} style={fieldStyle} value={form.label} placeholder="Bank B – Operations" onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </Label>
      <Label t="What it's for">
        <select className={field} style={fieldStyle} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as AccountRole })}>
          {(Object.keys(ROLE_LABEL) as AccountRole[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </Label>
      <Label t="Bank">
        <input className={field} style={fieldStyle} value={form.bankName} placeholder="KBank" onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
      </Label>
      <Label t="Last 4 digits">
        <input className={field} style={fieldStyle} value={form.last4} inputMode="numeric" maxLength={4} onChange={(e) => setForm({ ...form, last4: e.target.value })} />
      </Label>
      <Label t="Balance on (date)">
        <input type="date" className={field} style={fieldStyle} value={form.openingDate} onChange={(e) => setForm({ ...form, openingDate: e.target.value })} />
      </Label>
      <Label t="Balance that day">
        <input className={field} style={fieldStyle} value={form.openingBalance} inputMode="decimal" placeholder="฿0" onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} />
      </Label>
      <div className="col-span-2 md:col-span-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => saveAccount({ ...form, id: editing === "new" ? undefined : editing ?? undefined }), () => setEditing(null))}
          className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold text-white"
          style={{ background: "var(--accent)" }}
        >
          {busy ? "Saving…" : "Save account"}
        </button>
        <button type="button" onClick={() => setEditing(null)} className="text-[12.5px] font-semibold text-inkMuted">
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <div className="card">
      <div className="flex items-baseline justify-between mb-2">
        <h3 className="font-display text-[15px] font-semibold m-0">Bank accounts</h3>
        {editing === null && (
          <button type="button" onClick={() => startEdit("new")} className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
            + Add account
          </button>
        )}
      </div>
      {editing === "new" && formUi}
      <div className="grid md:grid-cols-3 gap-3 mt-1">
        {board.accounts.map((a) => (
          <div key={a.id} className="rounded-[10px] p-3" style={{ border: "1px solid var(--line)" }}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-inkMuted">{ROLE_LABEL[a.role]}</div>
            <div className="text-[14px] font-semibold mt-0.5">{a.label}</div>
            <div className="text-[12px] text-inkMuted">
              {[a.bankName, a.last4].filter(Boolean).join(" · ") || "—"} · {a.fromStatements ? "from statements" : "entered by hand"}
            </div>
            <div className="font-display text-[22px] font-semibold num mt-1">{a.balance === null ? "—" : baht(a.balance)}</div>
            <div className="text-[11px] text-inkMuted">
              {a.fromStatements ? `bank balance on ${a.balanceAsOf ? fmtDay(a.balanceAsOf) : "—"}` : a.openingDate ? `from ${baht(a.openingBalance)} on ${fmtDay(a.openingDate)}` : "set the starting balance"}
            </div>
            <div className="mt-2 flex flex-col">
              {a.activity.slice(0, 6).map((x, i) => (
                <div key={i} className="flex justify-between gap-2 py-1 text-[11.5px]" style={{ borderTop: "1px solid var(--line)" }}>
                  <span className="text-inkSecondary truncate">
                    {fmtDay(x.date)} · {x.text}
                  </span>
                  <span className="num font-semibold flex-none" style={{ color: x.amount < 0 ? "var(--ink-secondary)" : "var(--accent)" }}>
                    {x.amount > 0 ? "+" : ""}
                    {baht(x.amount)}
                    {x.id && (x.kind === "entry" || x.kind === "transfer") && (
                      <button
                        type="button"
                        aria-label="Delete"
                        className="ml-1.5 text-inkMuted"
                        onClick={() => confirm("Delete this line?") && run(() => (x.kind === "entry" ? deleteEntry(x.id!) : deleteTransfer(x.id!)))}
                      >
                        ✕
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
            {editing !== a.id ? (
              <button type="button" onClick={() => startEdit(a.id)} className="text-[12px] font-semibold mt-2" style={{ color: "var(--accent)" }}>
                Edit
              </button>
            ) : (
              formUi
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function LogMoney({ board, run, busy }: RunProps) {
  const [mode, setMode] = useState<"transfer" | "entry">("transfer");
  const incoming = board.accounts.find((a) => a.role === "incoming");
  const ops = board.accounts.find((a) => a.role === "operations");
  const manual = board.accounts.filter((a) => !a.fromStatements);
  const [t, setT] = useState({ fromId: incoming?.id ?? "", toId: ops?.id ?? "", date: today(), amount: "", note: "" });
  const [e, setE] = useState({ accountId: manual[0]?.id ?? "", date: today(), kind: "bill" as EntryKind, direction: "out" as "in" | "out", amount: "", fee: "", note: "" });
  const acctOptions = (list = board.accounts) =>
    list.map((a) => (
      <option key={a.id} value={a.id}>
        {a.label}
      </option>
    ));

  return (
    <div className="card">
      <div className="flex items-center gap-2 mb-2">
        <h3 className="font-display text-[15px] font-semibold m-0 mr-2">Log money</h3>
        {(["transfer", "entry"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className="rounded-full px-3 py-1 text-[12px] font-semibold"
            style={mode === m ? { background: "var(--accent)", color: "#fff" } : { border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }}
          >
            {m === "transfer" ? "Transfer between our accounts" : "Bank entry (hand-entered accounts)"}
          </button>
        ))}
      </div>
      {mode === "transfer" ? (
        <>
          <p className="text-[12px] text-inkMuted mt-0 mb-2">
            Moving money between our own accounts, e.g. Bank A → Bank B. Never counted as revenue; the matching line on Bank A&apos;s statement is tagged automatically.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
            <Label t="From">
              <select className={field} style={fieldStyle} value={t.fromId} onChange={(x) => setT({ ...t, fromId: x.target.value })}>
                <option value="">Pick</option>
                {acctOptions()}
              </select>
            </Label>
            <Label t="To">
              <select className={field} style={fieldStyle} value={t.toId} onChange={(x) => setT({ ...t, toId: x.target.value })}>
                <option value="">Pick</option>
                {acctOptions()}
              </select>
            </Label>
            <Label t="Date">
              <input type="date" className={field} style={fieldStyle} value={t.date} max={today()} onChange={(x) => setT({ ...t, date: x.target.value })} />
            </Label>
            <Label t="Amount">
              <input className={field} style={fieldStyle} value={t.amount} inputMode="decimal" placeholder="฿0" onChange={(x) => setT({ ...t, amount: x.target.value })} />
            </Label>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => logTransfer(t), () => setT({ ...t, amount: "", note: "" }))}
              className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold text-white h-[34px]"
              style={{ background: "var(--accent)" }}
            >
              Save transfer
            </button>
          </div>
          {board.transfers.length > 0 && (
            <div className="mt-3">
              {board.transfers.slice(0, 8).map((x) => (
                <div key={x.id} className="flex justify-between gap-2 py-1 text-[12px]" style={{ borderTop: "1px solid var(--line)" }}>
                  <span className="text-inkSecondary">
                    {fmtDay(x.date)} · {x.from} → {x.to}
                    {x.note ? ` · ${x.note}` : ""}
                  </span>
                  <span className="num font-semibold">
                    {baht(x.amount)}{" "}
                    <span className="text-[11px] font-normal" style={{ color: x.onStatement ? "var(--accent)" : "var(--ink-muted)" }}>
                      {x.onStatement ? "✓ on statement" : "not on statement yet"}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : manual.length === 0 ? (
        <p className="text-[12.5px] text-inkMuted m-0">Add Bank B and Bank C above first: hand entries are for accounts without statement uploads.</p>
      ) : (
        <>
          <p className="text-[12px] text-inkMuted mt-0 mb-2">
            For accounts whose statements aren&apos;t uploaded. Expenses logged on the Expenses page as &quot;paid from expenses account&quot; already count against the Operations account.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
            <Label t="Account">
              <select className={field} style={fieldStyle} value={e.accountId} onChange={(x) => setE({ ...e, accountId: x.target.value })}>
                {acctOptions(manual)}
              </select>
            </Label>
            <Label t="What">
              <select
                className={field}
                style={fieldStyle}
                value={e.kind}
                onChange={(x) => {
                  const kind = x.target.value as EntryKind;
                  setE({ ...e, kind, direction: (ENTRY_KINDS[kind].direction ?? e.direction) as "in" | "out" });
                }}
              >
                {(Object.keys(ENTRY_KINDS) as EntryKind[]).map((k) => (
                  <option key={k} value={k}>
                    {ENTRY_KINDS[k].label}
                  </option>
                ))}
              </select>
            </Label>
            {ENTRY_KINDS[e.kind].direction === null && (
              <Label t="In or out">
                <select className={field} style={fieldStyle} value={e.direction} onChange={(x) => setE({ ...e, direction: x.target.value as "in" | "out" })}>
                  <option value="in">Money in</option>
                  <option value="out">Money out</option>
                </select>
              </Label>
            )}
            <Label t="Date">
              <input type="date" className={field} style={fieldStyle} value={e.date} max={today()} onChange={(x) => setE({ ...e, date: x.target.value })} />
            </Label>
            <Label t={e.kind === "card_settlement" ? "Amount received" : "Amount"}>
              <input className={field} style={fieldStyle} value={e.amount} inputMode="decimal" placeholder="฿0" onChange={(x) => setE({ ...e, amount: x.target.value })} />
            </Label>
            {e.kind === "card_settlement" && (
              <Label t="Fee taken">
                <input className={field} style={fieldStyle} value={e.fee} inputMode="decimal" placeholder="฿0" onChange={(x) => setE({ ...e, fee: x.target.value })} />
              </Label>
            )}
            <Label t="Note">
              <input className={field} style={fieldStyle} value={e.note} onChange={(x) => setE({ ...e, note: x.target.value })} />
            </Label>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => logEntry(e), () => setE({ ...e, amount: "", fee: "", note: "" }))}
              className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold text-white h-[34px]"
              style={{ background: "var(--accent)" }}
            >
              Save entry
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Drawers({ board, run, busy }: RunProps) {
  const [floats, setFloats] = useState<Record<string, string>>({});
  if (board.drawers.length === 0) return null;
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Cash drawers · daily closing</h3>
      <p className="text-[12px] text-inkMuted mt-0 mb-2">
        Above the float: expected = carried over + shop cash sales + hostel cash − staff cash expenses. Counted is the staff&apos;s end-of-day count. Differences over ฿{SHOP_SALES_TOLERANCE} are flagged.
      </p>
      <div className="grid lg:grid-cols-2 gap-4">
        {board.drawers.map((d) => (
          <div key={d.branchId}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[13.5px] font-semibold">{d.branchName}</span>
              <span className="flex items-center gap-1.5 text-[12px]">
                Float
                <input
                  className="rounded-[8px] border px-2 py-1 w-[90px] text-[12.5px] num"
                  style={fieldStyle}
                  inputMode="decimal"
                  value={floats[d.branchId] ?? String(d.float)}
                  onChange={(e) => setFloats({ ...floats, [d.branchId]: e.target.value })}
                />
                {floats[d.branchId] !== undefined && floats[d.branchId] !== String(d.float) && (
                  <button
                    type="button"
                    disabled={busy}
                    className="font-semibold"
                    style={{ color: "var(--accent)" }}
                    onClick={() => run(() => setFloat(d.branchId, floats[d.branchId]), () => setFloats(({ [d.branchId]: _x, ...rest }) => rest))}
                  >
                    Save
                  </button>
                )}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-inkMuted text-left">
                    <th className="py-1 font-semibold">Day</th>
                    <th className="py-1 font-semibold text-right">Shop cash</th>
                    <th className="py-1 font-semibold text-right">Hostel</th>
                    <th className="py-1 font-semibold text-right">Expenses</th>
                    <th className="py-1 font-semibold text-right">Expected</th>
                    <th className="py-1 font-semibold text-right">Counted</th>
                    <th className="py-1 font-semibold text-right">Diff</th>
                    <th className="py-1 font-semibold text-right">Taken out</th>
                  </tr>
                </thead>
                <tbody>
                  {d.days.map((r) => (
                    <tr key={r.date} style={{ borderTop: "1px solid var(--line)" }}>
                      <td className="py-1.5">{fmtDay(r.date)}</td>
                      <td className="py-1.5 text-right num">{r.shopCash === null ? <span className="text-inkMuted">not logged</span> : baht(r.shopCash)}</td>
                      <td className="py-1.5 text-right num">{r.hostelCash ? baht(r.hostelCash) : "—"}</td>
                      <td className="py-1.5 text-right num">{r.expenses ? baht(-r.expenses) : "—"}</td>
                      <td className="py-1.5 text-right num">
                        {baht(r.expected)}
                        {r.carriedIn > 0 && <span className="block text-[10.5px] text-inkMuted">incl. {baht(r.carriedIn)} carried</span>}
                      </td>
                      <td className="py-1.5 text-right num">{r.counted === null ? "—" : baht(r.counted)}</td>
                      <td
                        className="py-1.5 text-right num font-semibold"
                        style={{ color: r.flagged ? "var(--critical)" : r.difference === null ? "var(--ink-muted)" : "var(--accent)" }}
                      >
                        {r.difference === null ? "—" : r.flagged ? baht(r.difference) : "✓"}
                      </td>
                      <td className="py-1.5 text-right num">{r.takenOut ? baht(r.takenOut) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CashMoves({ board, run, busy }: RunProps) {
  if (board.cashMoves.length === 0)
    return (
      <div className="card">
        <h3 className="font-display text-[15px] font-semibold mb-1">Cash taken out</h3>
        <p className="text-[12.5px] text-inkMuted m-0">Nothing logged in the last 3 weeks. Staff log it on their Shift tab under &quot;Cash taken out&quot;.</p>
      </div>
    );
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Cash taken out</h3>
      <p className="text-[12px] text-inkMuted mt-0 mb-2">Logged by staff with a photo. Confirm once the deposit or handover is checked.</p>
      {board.cashMoves.map((m) => (
        <div key={m.id} className="flex items-center gap-3 py-2" style={{ borderTop: "1px solid var(--line)" }}>
          {m.photoUrl ? (
            <a href={m.photoUrl} target="_blank" rel="noreferrer" className="flex-none">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.photoUrl} alt="" className="w-11 h-11 rounded-[8px] object-cover" />
            </a>
          ) : (
            <div className="w-11 h-11 rounded-[8px] flex-none" style={{ background: "var(--line)" }} />
          )}
          <div className="flex-1 min-w-0 text-[12.5px]">
            <div className="font-semibold">
              {baht(m.kind === "top_up" ? m.amount : -m.amount)} · {CASH_MOVE_LABEL[m.kind]} · {m.where}
            </div>
            <div className="text-inkMuted">
              {m.branchName} · {fmtDay(m.date)} · by {m.recordedBy}
              {m.note ? ` · ${m.note}` : ""}
            </div>
          </div>
          {m.confirmedBy ? (
            <span className="text-[12px] font-semibold flex-none" style={{ color: "var(--accent)" }}>
              ✓ {m.confirmedBy}
            </span>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => confirmCashMove(m.id))}
              className="rounded-[8px] px-2.5 py-1 text-[12px] font-semibold flex-none"
              style={{ border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }}
            >
              Confirm
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Card({ board }: { board: Ok }) {
  const { cardSales, settled, fees, month } = board.card;
  const gap = cardSales - settled - fees;
  const label = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Card machine · {label}</h3>
      <p className="text-[12px] text-inkMuted mt-0 mb-2">Card sales from the POS vs what arrived in the card account (log each settlement under Log money → Bank entry).</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[12.5px]">
        {[
          ["Card sales (POS)", cardSales],
          ["Settled into account", settled],
          ["Fees", fees],
          ["Not yet settled", gap],
        ].map(([k, v]) => (
          <div key={k as string}>
            <div className="text-inkMuted">{k}</div>
            <div className="font-display text-[18px] font-semibold num" style={k === "Not yet settled" && (v as number) > SHOP_SALES_TOLERANCE ? { color: "var(--critical)" } : undefined}>
              {baht(v as number)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
