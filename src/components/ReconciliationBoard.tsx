"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  previewStatement,
  importStatement,
  categorizePatternAsPosSale,
  categorizePatternAsHostelTransfer,
  categorizePatternAsBranchTransfer,
  categorizePatternAsOther,
  setBankAccountRole,
  type PreviewResult,
} from "@/app/(app)/reconciliation/actions";
import { SHARED_ACCOUNT } from "@/lib/bank-statement";
import { fmtTHB, fmtDateBKK, type Branch } from "@/lib/types";

type Preview = Extract<PreviewResult, { ok: true }>;

type Pattern = { typeKey: string; count: number; total: number };

type ComparisonRow = {
  date: string;
  branchId: string;
  branchName: string;
  branchSlug: string | null;
  bank: number;
  pos: number;
  diff: number;
  /** Sathorn's PromptPay that day, when it has satang: likely includes hostel OTA bookings. */
  otaLikelyPos?: number | null;
};

type MonthlyRow = {
  month: string; // "YYYY-MM"
  bank: number;
  pos: number;
  diff: number;
  otaDays?: number;
  otaDiff?: number;
};

type HostelComparisonRow = {
  date: string;
  branchId: string;
  branchName: string;
  branchSlug: string | null;
  bank: number;
  recorded: number;
  diff: number;
};

type BranchTransferRow = {
  month: string;
  branchName: string;
  branchSlug: string | null;
  total: number;
};

type LedgerRow = {
  id: string;
  accountId: string;
  date: string;
  time: string | null;
  description: string;
  direction: "in" | "out";
  amount: number;
  category: string;
  balanceAfter: number | null;
  hasGap: boolean;
  gap: number | null;
};

function errorMessage(e: any): string {
  const raw = String(e?.message ?? e ?? "");
  if (/server action|not found|failed to find/i.test(raw)) {
    return "This page is out of date — the app was updated while it was open. Reload the page (Ctrl+Shift+R) and try again.";
  }
  if (/fetch|network|load failed/i.test(raw)) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  return raw || "Something went wrong. Reload the page and try again.";
}

export function ReconciliationBoard({
  branches,
  accounts,
  patterns,
  comparisonRows,
  hostelComparisonRows,
  branchTransferRows,
  monthlyRows,
  ledgerRows,
  hasAnyStatement,
  comparisonStartDate,
}: {
  branches: Branch[];
  accounts: { id: string; label: string; role?: string | null }[];
  patterns: Pattern[];
  comparisonRows: ComparisonRow[];
  hostelComparisonRows: HostelComparisonRow[];
  branchTransferRows: BranchTransferRow[];
  monthlyRows: MonthlyRow[];
  ledgerRows: LedgerRow[];
  hasAnyStatement: boolean;
  comparisonStartDate: string | null;
}) {
  return (
    <div className="grid gap-3.5 items-start grid-cols-1 lg:grid-cols-[1.1fr_1fr]">
      <div className="flex flex-col gap-3.5">
        <UploadCard />
        {patterns.length > 0 && <PatternsCard patterns={patterns} branches={branches} />}
        {hasAnyStatement && (
          <LedgerCard rows={ledgerRows} accounts={accounts} />
        )}
        {hasAnyStatement && <MonthlyCard rows={monthlyRows} />}
        <ComparisonCard rows={comparisonRows} hasAnyStatement={hasAnyStatement} startDate={comparisonStartDate} />
        {hostelComparisonRows.length > 0 && <HostelComparisonCard rows={hostelComparisonRows} />}
        {branchTransferRows.length > 0 && <BranchTransferCard rows={branchTransferRows} />}
      </div>
      <AccountsCard accounts={accounts} />
    </div>
  );
}

/** "Transfer out (IORSWT) 004-0338541821" → title "Transfer out", detail "004-0338541821". */
function splitDescription(d: string): { title: string; detail: string } {
  const m = d.match(/^(.*?)\s*\(([A-Z0-9]+)\)\s*(.*)$/);
  return m ? { title: m[1] || d, detail: m[3] } : { title: d, detail: "" };
}

const LEDGER_PAGE = 40;

function LedgerCard({ rows, accounts }: { rows: LedgerRow[]; accounts: { id: string; label: string; role?: string | null }[] }) {
  // Accounts that have transactions, money-in account first.
  const withRows = accounts
    .filter((a) => rows.some((r) => r.accountId === a.id))
    .sort((a, b) => (a.role === "incoming" ? -1 : b.role === "incoming" ? 1 : 0));
  const [accountId, setAccountId] = useState(withRows[0]?.id ?? "");
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [shown, setShown] = useState(LEDGER_PAGE);

  const summary = (id: string) => {
    const mine = rows.filter((r) => r.accountId === id);
    const last = [...mine].reverse().find((r) => r.balanceAfter != null);
    return { rows: mine, balance: last?.balanceAfter ?? null, asOf: last?.date ?? null, gaps: mine.filter((r) => r.hasGap).length };
  };
  const cur = summary(accountId);
  const list = [...cur.rows].reverse().filter((r) => !onlyGaps || r.hasGap);
  const last4 = (label: string) => label.match(/(\d{4})\)?\s*$/)?.[1] ?? label;

  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-3 flex-wrap mb-1">
        <h3 className="font-display text-[15px] font-semibold">Account balance</h3>
        {withRows.length > 1 && (
          <div className="text-right">
            <div className="num text-[22px] font-semibold leading-tight">
              {fmtTHB(withRows.reduce((t, a) => t + (summary(a.id).balance ?? 0), 0))}
            </div>
            <div className="text-[11px] text-inkMuted">all {withRows.length} accounts together</div>
          </div>
        )}
      </div>
      <p className="text-[12.5px] text-inkMuted mb-3">
        The balance printed on each bank statement. Tap an account to see its transactions, newest first.
      </p>

      {/* One tile per account: tap to see its transactions. */}
      <div className={`grid gap-2 grid-cols-1 mb-3 ${withRows.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {withRows.map((a) => {
          const x = summary(a.id);
          const on = a.id === accountId;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                setAccountId(a.id);
                setShown(LEDGER_PAGE);
                setOnlyGaps(false);
              }}
              className="text-left rounded-[10px] px-3 py-2.5"
              style={{
                border: `1px solid ${on ? "var(--accent)" : "var(--line)"}`,
                background: on ? "var(--accent-soft)" : "var(--surface)",
              }}
            >
              <div className="text-[12px] font-semibold" style={{ color: on ? "var(--accent)" : "var(--ink-secondary)" }}>
                ••••{last4(a.label)} · {a.role === "incoming" ? "Money in" : a.role === "operations" ? "Business payments" : a.role === "card" ? "Card machine (EDC)" : "Account"}
              </div>
              <div className="num text-[20px] font-semibold leading-tight mt-0.5">{x.balance != null ? fmtTHB(x.balance) : "—"}</div>
              <div className="text-[11px] text-inkMuted">
                {x.asOf ? `as of ${fmtDateBKK(x.asOf)}` : "no balance yet"} · {x.rows.length} transactions
              </div>
            </button>
          );
        })}
      </div>

      {cur.gaps > 0 && (
        <div
          className="flex items-center justify-between gap-3 flex-wrap rounded-[9px] px-3 py-2 mb-3 text-[12px]"
          style={{ background: "var(--warning-soft)" }}
        >
          <span>
            <b>{cur.gaps}</b> {cur.gaps === 1 ? "place where" : "places where"} the balance doesn&apos;t follow on, so a
            transaction may be missing from the upload.
          </span>
          <button
            type="button"
            onClick={() => {
              setOnlyGaps((v) => !v);
              setShown(LEDGER_PAGE);
            }}
            className="font-semibold"
            style={{ color: "var(--accent)" }}
          >
            {onlyGaps ? "Show all" : "Show only these"}
          </button>
        </div>
      )}

      <div className="flex flex-col">
        {list.slice(0, shown).map((r) => {
          const d = splitDescription(r.description);
          return (
            <div key={r.id} className="py-2 flex items-start justify-between gap-3" style={{ borderTop: "1px solid var(--line)" }}>
              <div className="min-w-0">
                <div className="text-[13px] font-medium">{d.title}</div>
                <div className="text-[11px] text-inkMuted truncate">
                  {fmtDateBKK(r.date)}
                  {r.time ? ` · ${r.time.slice(0, 5)}` : ""}
                  {d.detail ? ` · ${d.detail}` : ""}
                </div>
                {r.hasGap && r.gap != null && (
                  <div className="text-[11px] font-semibold mt-0.5" style={{ color: "var(--critical)" }}>
                    ⚠ {fmtTHB(Math.abs(r.gap))} {r.gap > 0 ? "more" : "less"} than expected before this
                  </div>
                )}
              </div>
              <div className="text-right shrink-0">
                <div className="num text-[13.5px] font-semibold" style={{ color: r.direction === "in" ? "var(--good)" : "var(--ink)" }}>
                  {r.direction === "in" ? "+" : "−"}
                  {fmtTHB(r.amount)}
                </div>
                <div className="num text-[11px] text-inkMuted">{r.balanceAfter != null ? `bal. ${fmtTHB(r.balanceAfter)}` : ""}</div>
              </div>
            </div>
          );
        })}
      </div>
      {list.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + LEDGER_PAGE)}
          className="w-full mt-2 rounded-[9px] py-2 text-[12.5px] font-semibold"
          style={{ border: "1px solid var(--line-strong)", color: "var(--accent)" }}
        >
          Show {Math.min(LEDGER_PAGE, list.length - shown)} more ({list.length - shown} left)
        </button>
      )}
    </div>
  );
}

function fmtMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function MonthlyCard({ rows }: { rows: MonthlyRow[] }) {
  if (rows.length === 0) return null;

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Bank vs. POS, by month</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        PromptPay that reached the money-in account vs. PromptPay recorded in Silom. <b>+</b> means the bank got more
        than Silom shows, <b>−</b> means less.
      </p>
      <table className="w-full text-[12.5px] border-collapse">
        <thead>
          <tr className="text-left text-inkMuted text-[11px] uppercase tracking-wide">
            <th className="pb-2 font-semibold">Month</th>
            <th className="pb-2 font-semibold text-right">Bank</th>
            <th className="pb-2 font-semibold text-right">POS (PromptPay)</th>
            <th className="pb-2 font-semibold text-right">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const mismatch = Math.abs(r.diff) > 1;
            return (
              <tr key={r.month} style={{ borderTop: "1px solid var(--line)" }}>
                <td className="py-1.5 num">{fmtMonthLabel(r.month)}</td>
                <td className="py-1.5 num text-right">{fmtTHB(r.bank)}</td>
                <td className="py-1.5 num text-right">{fmtTHB(r.pos)}</td>
                <td
                  className="py-1.5 num text-right font-semibold"
                  style={{ color: mismatch ? "var(--critical)" : "var(--good)" }}
                >
                  {r.diff > 0 ? "+" : ""}
                  {fmtTHB(r.diff)}
                  {!!r.otaDays && (
                    <div className="text-[11px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                      {fmtTHB(r.otaDiff ?? 0)} on {r.otaDays} hostel OTA {r.otaDays === 1 ? "day" : "days"} · rest{" "}
                      {r.diff - (r.otaDiff ?? 0) > 0 ? "+" : ""}
                      {fmtTHB(r.diff - (r.otaDiff ?? 0))}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.some((r) => r.otaDays) && (
        <p className="text-[11.5px] text-inkMuted mt-3 mb-0">
          <b>Hostel OTA day</b>: Sathorn&apos;s PromptPay in Silom has satang, so it most likely includes hostel OTA
          bookings rung up as PromptPay. That money comes later as an OTA payout, not PromptPay, so these days read
          short. From now on, ring OTA bookings as <b>Hostel OTA</b> in Silom.
        </p>
      )}
    </div>
  );
}

function UploadCard() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function currentFile(): File | null {
    return formRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0] ?? null;
  }

  function doPreview() {
    const file = currentFile();
    if (!file) return;
    setError(null);
    setDone(null);
    setPreview(null);

    const fd = new FormData();
    fd.set("file", file);
    if (password) fd.set("password", password);

    start(async () => {
      try {
        const res = await previewStatement(fd);
        if (!res.ok) {
          setNeedsPassword(!!res.needsPassword);
          setError(res.error);
          return;
        }
        setNeedsPassword(false);
        setPreview(res);
      } catch (e: any) {
        setError(errorMessage(e));
      }
    });
  }

  function confirm() {
    const file = currentFile();
    if (!file) {
      setError("Please choose the file again.");
      return;
    }
    const fd = new FormData();
    fd.set("file", file);
    if (password) fd.set("password", password);

    setError(null);
    start(async () => {
      try {
        const res = await importStatement(fd);
        if (!res.ok) {
          setNeedsPassword(!!res.needsPassword);
          setError(res.error);
          return;
        }
        setDone(
          `Imported ${res.bankAccountLabel}: ${res.rowCount} transactions read, ${res.newRowCount} new (already-seen ones were skipped).` +
            (res.skipped.count > 0
              ? ` ${res.skipped.count} row${res.skipped.count === 1 ? "" : "s"} had a transaction type this app doesn't recognize yet and were NOT imported -- see the warning below next time you preview a statement.`
              : "") +
            (res.possibleDuplicates.count > 0
              ? ` ${res.possibleDuplicates.count} row${res.possibleDuplicates.count === 1 ? "" : "s"} looked like an exact repeat of another row in this same statement -- if they're actually separate transactions, only one was kept.`
              : "")
        );
        setPreview(null);
        setPassword("");
        formRef.current?.reset();
        router.refresh();
      } catch (e: any) {
        setError(errorMessage(e));
      }
    });
  }

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Upload a bank statement</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        A Krungthai <b>Account Statement</b> or SCB <b>Historical Statement</b> PDF. If it opens with a password in your bank app,
        enter that password below — nothing is stored, it's only used to read the file.
      </p>

      <form ref={formRef} className="flex flex-col gap-2.5">
        <input
          type="file"
          accept=".pdf"
          onChange={() => {
            setError(null);
            setDone(null);
            setPreview(null);
          }}
          disabled={pending}
          className="block w-full text-[13px] text-inkSecondary file:mr-3 file:rounded-[9px] file:border file:px-4 file:py-2 file:text-[13px] file:font-semibold file:cursor-pointer file:bg-transparent"
        />
        {/* Always shown, not just after a password-required error -- the
            person uploading already knows whether their bank PDF has a
            password, so let them enter it up front instead of waiting for
            a failed attempt to reveal this field. */}
        <input
          type="password"
          placeholder="PDF password (leave blank if it doesn't have one)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={pending}
          className="w-full rounded-[9px] border px-3 py-2 text-[13.5px] outline-none focus:border-accent"
          style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
        />
        <button
          type="button"
          onClick={doPreview}
          disabled={pending}
          className="self-start rounded-[9px] px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
          style={{ border: "1px solid var(--line-strong)" }}
        >
          {pending && !preview ? "Reading…" : "Read this file"}
        </button>
      </form>

      {error && (
        <div
          className="text-[12.5px] font-medium rounded-[9px] px-3 py-2 mt-3"
          style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
        >
          {error}
          {needsPassword && <div className="mt-1 font-normal">Enter the password above and try again.</div>}
        </div>
      )}

      {done && (
        <p
          className="text-[13px] font-medium rounded-[9px] px-3 py-2 mt-3"
          style={{ background: "var(--good-soft)", color: "var(--good)" }}
        >
          {done}
        </p>
      )}

      {preview && (
        <div className="mt-4 rounded-[11px] p-4" style={{ background: "var(--surface-2)" }}>
          <div className="flex items-baseline justify-between gap-3 flex-wrap mb-3">
            <h4 className="font-display text-[14px] font-semibold">
              {preview.accountName ?? "Account"} {preview.accountNumber ? `(••••${preview.accountNumber.slice(-4)})` : ""}
            </h4>
            <span className="text-[12px] text-inkMuted">
              {preview.periodStart && preview.periodEnd ? `${preview.periodStart} → ${preview.periodEnd}` : "no date range found"}
            </span>
          </div>

          <div className="grid gap-3 mb-3 grid-cols-2 sm:grid-cols-4">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold">Transactions</div>
              <div className="num text-[19px] font-semibold">{preview.rowCount}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold">Deposits</div>
              <div className="num text-[17px] font-semibold">{fmtTHB(preview.totalIn)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold">Withdrawals</div>
              <div className="num text-[17px] font-semibold">{fmtTHB(preview.totalOut)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold">Needs tagging</div>
              <div className="num text-[17px] font-semibold">{preview.autoTagged.uncategorized}</div>
            </div>
          </div>

          <p className="text-[11.5px] text-inkMuted mb-3">
            {preview.autoTagged.otaPayout} already tagged as OTA payouts (Airbnb/Booking.com), {preview.autoTagged.other} as
            other. The rest need a one-time tag below after importing.
          </p>

          {preview.skipped.count > 0 && (
            <div
              className="text-[12px] font-medium rounded-[9px] px-3 py-2.5 mb-3"
              style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
            >
              {preview.skipped.count} row{preview.skipped.count === 1 ? "" : "s"} in this statement{" "}
              {preview.skipped.count === 1 ? "has" : "have"} a transaction type this app doesn't recognize yet, and{" "}
              {preview.skipped.count === 1 ? "won't" : "won't"} be imported at all -- not tagged as anything, just
              missing. That's real money the account's own balance includes but this page won't. Examples:
              <ul className="mt-1 ml-4 list-disc font-normal">
                {preview.skipped.samples.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <div className="mt-1 font-normal">Send these to whoever maintains the app so the parser can be taught this type.</div>
            </div>
          )}

          {preview.possibleDuplicates.count > 0 && (
            <div
              className="text-[12px] font-medium rounded-[9px] px-3 py-2.5 mb-3"
              style={{ background: "var(--warn-soft, #fff4e0)", color: "var(--warn, #b45309)" }}
            >
              {preview.possibleDuplicates.count} row{preview.possibleDuplicates.count === 1 ? "" : "s"} in this
              statement {preview.possibleDuplicates.count === 1 ? "matches" : "match"} another row's date, amount and
              description exactly (usually because neither had a printed time). Only one of each matching set will be
              saved -- if these are genuinely separate transactions (not the same one printed twice), this import will
              undercount them. Examples:
              <ul className="mt-1 ml-4 list-disc font-normal">
                {preview.possibleDuplicates.samples.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={confirm}
              disabled={pending}
              className="rounded-[9px] px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {pending ? "Importing…" : "Import this statement"}
            </button>
            <button
              onClick={() => setPreview(null)}
              disabled={pending}
              className="rounded-[9px] px-4 py-2 text-[13px] font-semibold"
              style={{ border: "1px solid var(--line-strong)" }}
            >
              Cancel
            </button>
          </div>
          <p className="text-[11.5px] text-inkMuted mt-3">
            Re-uploading a statement you've already imported is safe — matching rows are skipped, not duplicated.
          </p>
        </div>
      )}
    </div>
  );
}

function PatternsCard({ patterns, branches }: { patterns: Pattern[]; branches: Branch[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  function apply(typeKey: string, kind: "branch" | "hostel" | "tab" | "other") {
    setError(null);
    setBusyKey(typeKey);
    start(async () => {
      try {
        const res =
          kind === "other"
            ? await categorizePatternAsOther(typeKey)
            : kind === "hostel"
              ? await categorizePatternAsHostelTransfer(typeKey, choice[typeKey] ?? "")
              : kind === "tab"
                ? await categorizePatternAsBranchTransfer(typeKey, choice[typeKey] ?? "")
                : await categorizePatternAsPosSale(typeKey, choice[typeKey] ?? "");
        if (!res.ok) {
          setError(res.error);
          return;
        }
        router.refresh();
      } catch (e: any) {
        setError(errorMessage(e));
      } finally {
        setBusyKey(null);
      }
    });
  }

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Needs tagging</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        Every deposit that isn't obviously an OTA payout, grouped by transaction type. Tag each group once — every
        matching deposit gets the same tag, including new ones from future statements.
      </p>

      {error && (
        <div
          className="text-[12.5px] font-medium rounded-[9px] px-3 py-2 mb-3"
          style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
        >
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {patterns.map((p) => (
          <div
            key={p.typeKey}
            className="flex items-center gap-2 flex-wrap rounded-[9px] px-3 py-2.5"
            style={{ background: "var(--surface-2)" }}
          >
            <div className="flex-1 min-w-[180px]">
              <div className="text-[12.8px] font-semibold">{p.typeKey}</div>
              <div className="text-[11.5px] text-inkMuted num">
                {p.count} deposits · {fmtTHB(p.total)}
              </div>
            </div>
            <select
              value={choice[p.typeKey] ?? ""}
              onChange={(e) => setChoice((c) => ({ ...c, [p.typeKey]: e.target.value }))}
              disabled={pending}
              className="rounded-[9px] border px-2.5 py-1.5 text-[12.5px] outline-none focus:border-accent"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            >
              <option value="">Which branch…</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              <option value={SHARED_ACCOUNT}>All branches (shared account)</option>
            </select>
            <button
              onClick={() => apply(p.typeKey, "branch")}
              disabled={pending || !choice[p.typeKey]}
              className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {busyKey === p.typeKey && pending ? "…" : "Tag as POS sale"}
            </button>
            <button
              onClick={() => apply(p.typeKey, "hostel")}
              disabled={pending || !choice[p.typeKey]}
              title="For guest payments wired directly to the bank -- compared against hostel check-in records, not PromptPay sales."
              className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ border: "1px solid var(--line-strong)", background: "var(--surface-2)" }}
            >
              {busyKey === p.typeKey && pending ? "…" : "Hostel bank transfer"}
            </button>
            <button
              onClick={() => apply(p.typeKey, "tab")}
              disabled={pending || !choice[p.typeKey] || choice[p.typeKey] === SHARED_ACCOUNT}
              title={
                choice[p.typeKey] === SHARED_ACCOUNT
                  ? 'A tab has to belong to one specific branch -- choose it from the dropdown instead of "All branches (shared account)".'
                  : "For a customer who runs a tab and settles later by transfer -- counted as revenue for the branch, with no PromptPay or check-in record to match it against."
              }
              className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ border: "1px solid var(--line-strong)", background: "var(--surface-2)" }}
            >
              {busyKey === p.typeKey && pending ? "…" : "Tab / running account"}
            </button>
            <button
              onClick={() => apply(p.typeKey, "other")}
              disabled={pending}
              className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ border: "1px solid var(--line-strong)" }}
            >
              Not a sale
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** What each account is used for (bank_accounts.role). */
export const ACCOUNT_ROLE_LABEL: Record<string, string> = {
  incoming: "Money in: sales, transfers and OTA payouts",
  operations: "Business payments: what the business pays out",
  card: "Card machine (EDC): card payments paid out",
};

function AccountRolePicker({ id, role }: { id: string; role: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-1 flex items-center gap-2">
      <select
        defaultValue={role}
        disabled={pending}
        onChange={(e) => {
          const v = e.target.value;
          setErr(null);
          start(async () => {
            const r = await setBankAccountRole(id, v);
            if (!r.ok) setErr(r.error);
            else router.refresh();
          });
        }}
        className="rounded-[8px] border px-2 py-1 text-[11.5px]"
        style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
        aria-label="What this account is for"
      >
        <option value="incoming">Money in</option>
        <option value="operations">Business payments</option>
        <option value="card">Card machine (EDC)</option>
        <option value="other">Other</option>
      </select>
      {pending && <span className="text-[11px] text-inkMuted">Saving…</span>}
      {err && <span className="text-[11px]" style={{ color: "var(--critical)" }}>{err}</span>}
    </div>
  );
}

function AccountsCard({ accounts }: { accounts: { id: string; label: string; role?: string | null }[] }) {
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-3">Bank accounts on file</h3>
      {accounts.length === 0 ? (
        <p className="text-[13px] text-inkMuted">Upload a statement to add one.</p>
      ) : (
        <div className="flex flex-col">
          {accounts.map((a, i) => (
            <div key={a.id} className="py-2 text-[12.8px]" style={{ borderTop: i === 0 ? "none" : "1px solid var(--line)" }}>
              {a.label}
              {a.role && ACCOUNT_ROLE_LABEL[a.role] && (
                <span className="block text-[11.5px] text-inkMuted">{ACCOUNT_ROLE_LABEL[a.role]}</span>
              )}
              <AccountRolePicker id={a.id} role={a.role ?? "other"} />
            </div>
          ))}
        </div>
      )}
      <p className="text-[11.5px] text-inkMuted mt-3">
        One account can cover more than one branch if the same PromptPay QR is used at both — tag each transaction
        type to whichever branch it actually belongs to.
      </p>
    </div>
  );
}

function ComparisonCard({
  rows,
  hasAnyStatement,
  startDate,
}: {
  rows: ComparisonRow[];
  hasAnyStatement: boolean;
  startDate: string | null;
}) {
  if (!hasAnyStatement) {
    return (
      <div className="card">
        <h3 className="font-display text-[15px] font-semibold mb-1">Bank vs. POS, by day</h3>
        <p className="text-[13px] text-inkMuted">Upload a statement to see this.</p>
      </div>
    );
  }

  const taggedRows = rows.filter((r) => r.bank > 0 || r.pos > 0);

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Bank vs. POS, by day</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        PromptPay into the money-in account vs. PromptPay recorded in Silom (both shops and Holy Bistro, which share
        one QR) for the same day. Small ± that cancel out from day to day are usually late-night payments landing on
        the next date.
        {startDate && (
          <>
            {" "}
            Showing from <b>{fmtDateBKK(startDate)}</b> on — no POS sales are recorded before that date yet, so
            earlier bank deposits would only show as 100% unexplained.
          </>
        )}
      </p>

      {taggedRows.length === 0 ? (
        <p className="text-[13px] text-inkMuted">
          Nothing to compare yet — tag some deposits above as a branch's POS sale first.
        </p>
      ) : (
        <div className="max-h-[520px] overflow-y-auto">
          <table className="w-full text-[12.5px] border-collapse">
            <thead>
              <tr className="text-left text-inkMuted text-[11px] uppercase tracking-wide">
                <th className="pb-2 font-semibold">Date</th>
                <th className="pb-2 font-semibold text-right">Bank</th>
                <th className="pb-2 font-semibold text-right">POS (PromptPay)</th>
                <th className="pb-2 font-semibold text-right">Difference</th>
              </tr>
            </thead>
            <tbody>
              {taggedRows.map((r) => {
                const mismatch = Math.abs(r.diff) > 1;
                return (
                  <tr key={`${r.date}|${r.branchId}`} style={{ borderTop: "1px solid var(--line)" }}>
                    <td className="py-1.5 num">{fmtDateBKK(r.date)}</td>
                    <td className="py-1.5 num text-right">{fmtTHB(r.bank)}</td>
                    <td className="py-1.5 num text-right">{fmtTHB(r.pos)}</td>
                    <td
                      className="py-1.5 num text-right font-semibold"
                      style={{ color: mismatch ? "var(--critical)" : "var(--good)" }}
                    >
                      {r.diff > 0 ? "+" : ""}
                      {fmtTHB(r.diff)}
                      {r.otaLikelyPos != null && (
                        <div className="text-[10.5px] font-medium whitespace-nowrap" style={{ color: "var(--ink-secondary)" }}>
                          hostel OTA day
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HostelComparisonCard({ rows }: { rows: HostelComparisonRow[] }) {
  const taggedRows = rows.filter((r) => r.bank > 0 || r.recorded > 0);

  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Hostel bank transfers, by day</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        Bank deposits tagged as a hostel wire vs. the amount recorded at check-in for guests who paid that way the
        same day — a separate comparison from PromptPay above, since these payments never go through Silom at all.
      </p>

      {taggedRows.length === 0 ? (
        <p className="text-[13px] text-inkMuted">Nothing to compare yet.</p>
      ) : (
        <div className="max-h-[520px] overflow-y-auto">
          <table className="w-full text-[12.5px] border-collapse">
            <thead>
              <tr className="text-left text-inkMuted text-[11px] uppercase tracking-wide">
                <th className="pb-2 font-semibold">Date</th>
                <th className="pb-2 font-semibold">Branch</th>
                <th className="pb-2 font-semibold text-right">Bank</th>
                <th className="pb-2 font-semibold text-right">Recorded at check-in</th>
                <th className="pb-2 font-semibold text-right">Difference</th>
              </tr>
            </thead>
            <tbody>
              {taggedRows.map((r) => {
                const mismatch = Math.abs(r.diff) > 1;
                return (
                  <tr key={`${r.date}|${r.branchId}`} style={{ borderTop: "1px solid var(--line)" }}>
                    <td className="py-1.5 num">{fmtDateBKK(r.date)}</td>
                    <td className="py-1.5">
                      <span
                        className="chip"
                        style={{
                          background: r.branchSlug ? `var(--${r.branchSlug}-soft)` : "var(--surface-2)",
                          color: r.branchSlug ? `var(--${r.branchSlug})` : "var(--ink-secondary)",
                        }}
                      >
                        {r.branchName}
                      </span>
                    </td>
                    <td className="py-1.5 num text-right">{fmtTHB(r.bank)}</td>
                    <td className="py-1.5 num text-right">{fmtTHB(r.recorded)}</td>
                    <td
                      className="py-1.5 num text-right font-semibold"
                      style={{ color: mismatch ? "var(--critical)" : "var(--good)" }}
                    >
                      {r.diff > 0 ? "+" : ""}
                      {fmtTHB(r.diff)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11.5px] text-inkMuted mt-3">
            A mismatch here usually means either the check-in wasn't logged as "Bank transfer" with an amount, or the
            guest paid on a different day than they checked in.
          </p>
        </div>
      )}
    </div>
  );
}

function BranchTransferCard({ rows }: { rows: BranchTransferRow[] }) {
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-1">Tab / running-account transfers, by month</h3>
      <p className="text-[12.5px] text-inkMuted mb-4">
        Bank deposits tagged as a customer settling a tab by transfer, totalled per branch per month. Nothing to
        compare this against — no PromptPay record (not a QR sale) and no check-in record (not a booking) — so this
        is just real revenue that would otherwise be invisible in the reconciliation above.
      </p>
      <div className="max-h-[420px] overflow-y-auto">
        <table className="w-full text-[12.5px] border-collapse">
          <thead>
            <tr className="text-left text-inkMuted text-[11px] uppercase tracking-wide">
              <th className="pb-2 font-semibold">Month</th>
              <th className="pb-2 font-semibold">Branch</th>
              <th className="pb-2 font-semibold text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.month}|${r.branchName}`} style={{ borderTop: "1px solid var(--line)" }}>
                <td className="py-1.5 num">{r.month}</td>
                <td className="py-1.5">
                  <span
                    className="chip"
                    style={{
                      background: r.branchSlug ? `var(--${r.branchSlug}-soft)` : "var(--surface-2)",
                      color: r.branchSlug ? `var(--${r.branchSlug})` : "var(--ink-secondary)",
                    }}
                  >
                    {r.branchName}
                  </span>
                </td>
                <td className="py-1.5 num text-right font-semibold">{fmtTHB(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
