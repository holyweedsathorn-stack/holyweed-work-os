import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, bangkokToday, type Branch } from "@/lib/types";
import { SHOP_SALES_BUCKET, SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

/** How many days back the comparison covers. */
const DAYS = 35;

const METHODS = [
  { key: "cash", label: "Cash" },
  { key: "card", label: "Card" },
  { key: "promptpay", label: "Transfer" },
  { key: "delivery", label: "Delivery" },
] as const;
type Method = (typeof METHODS)[number]["key"];
type Amounts = Record<Method, number>;

type StaffRow = Amounts & {
  branch_id: string;
  sale_date: string;
  cash_counted: number;
  cash_in_bag: number | null;
  hostel_ota: number | null;
  report_photo_path: string;
  cash_photo_path: string | null;
  notes: string | null;
  recorded_by_name: string;
};
type SilomRow = Amounts & { branch_id: string; sale_date: string; revenue: number | null; source: string };

const baht = (n: number) => `฿${Math.round(n).toLocaleString("en-US")}`;
const total = (a: Amounts) => METHODS.reduce((s, m) => s + Number(a[m.key] ?? 0), 0);
const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Chip({ tone, children }: { tone: "good" | "bad" | "warn" | "muted"; children: React.ReactNode }) {
  const style = {
    good: { background: "var(--good-soft)", color: "var(--good)" },
    bad: { background: "var(--critical-soft)", color: "var(--critical)" },
    warn: { background: "var(--warning-soft)", color: "var(--warning)" },
    muted: { background: "var(--surface-2)", color: "var(--ink-muted)" },
  }[tone];
  return (
    <span className="chip whitespace-nowrap" style={style}>
      {children}
    </span>
  );
}

/**
 * Managers' check of the end-of-day sales staff log on the clock screen:
 * each day's staff figures against the Silom import (when there is one),
 * and the cash counted in the drawer against Silom's cash. Silom is the
 * official figure; this is about spotting typos, missed days and cash
 * going missing.
 */
export async function ShopSalesCheck({ branches, branchSlug }: { branches: Branch[]; branchSlug: string }) {
  const supabase = await createClient();
  const from = addDays(bangkokToday(), -DAYS);
  const branchIds =
    branchSlug === "all" ? branches.map((b) => b.id) : branches.filter((b) => b.slug === branchSlug).map((b) => b.id);
  if (branchIds.length === 0) return null;

  const [{ data: staffRaw, error }, { data: silomRaw }] = await Promise.all([
    supabase
      .from("shop_sales_log")
      .select("branch_id, sale_date, cash, card, promptpay, delivery, hostel_ota, cash_counted, cash_in_bag, report_photo_path, cash_photo_path, notes, recorded_by_name")
      .in("branch_id", branchIds)
      .gte("sale_date", from)
      .order("sale_date", { ascending: false })
      .returns<StaffRow[]>(),
    supabase
      .from("sales_daily")
      .select("branch_id, sale_date, cash, card, promptpay, delivery, revenue, source")
      .in("branch_id", branchIds)
      .in("source", ["silom", "silom_live"])
      .gte("sale_date", from)
      .returns<SilomRow[]>(),
  ]);

  if (error) {
    return (
      <div className="card mt-3.5">
        <h3 className="font-display text-[15px] font-semibold mb-2">Staff sales vs. Silom</h3>
        <p className="text-[13px] m-0" style={{ color: "var(--critical)" }}>
          Couldn&apos;t load the staff sales log: {error.message}. If this is new, run migration
          0053_shop_sales_log.sql in Supabase.
        </p>
      </div>
    );
  }

  const staff = staffRaw ?? [];
  const silom = silomRaw ?? [];
  const key = (branchId: string, date: string) => `${branchId}|${date}`;
  const staffBy = new Map(staff.map((r) => [key(r.branch_id, r.sale_date), r]));
  const silomBy = new Map(silom.map((r) => [key(r.branch_id, r.sale_date), r]));

  // Only flag "staff didn't log" from the first day anyone logged; before
  // that the feature didn't exist.
  const firstLogged = staff.length ? staff.map((r) => r.sale_date).sort()[0] : null;
  const keys = new Set<string>([...staffBy.keys()]);
  if (firstLogged) {
    for (const r of silom) if (r.sale_date >= firstLogged) keys.add(key(r.branch_id, r.sale_date));
  }

  const rows = [...keys]
    .map((k) => {
      const [branchId, date] = k.split("|");
      return { branchId, date, staff: staffBy.get(k), silom: silomBy.get(k) };
    })
    .sort((a, b) => (a.date === b.date ? a.branchId.localeCompare(b.branchId) : b.date.localeCompare(a.date)));

  const paths = staff.flatMap((r) => (r.cash_photo_path ? [r.report_photo_path, r.cash_photo_path] : [r.report_photo_path]));
  const photoUrl = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await createAdminClient().storage.from(SHOP_SALES_BUCKET).createSignedUrls(paths, 60 * 30);
    for (const s of signed ?? []) if (s.path && s.signedUrl) photoUrl.set(s.path, s.signedUrl);
  }

  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  let problems = 0;

  const body = rows.map(({ branchId, date, staff: s, silom: p }) => {
    let status: React.ReactNode;
    if (!s) {
      status = <Chip tone="muted">Staff didn&apos;t log</Chip>;
      problems += 1;
    } else if (!p) {
      status = <Chip tone="warn">Silom not imported</Chip>;
    } else if (p.source === "silom_live") {
      // Nightly dashboard totals have no payment split: compare the total.
      const d = METHODS.reduce((x, m) => x + Number(s[m.key]), 0) + Number(s.hostel_ota ?? 0) - Number(p.revenue ?? 0);
      if (Math.abs(d) <= SHOP_SALES_TOLERANCE) status = <Chip tone="good">Total matches</Chip>;
      else {
        problems += 1;
        status = (
          <Chip tone="bad">
            Total {d > 0 ? "+" : "−"}
            {baht(Math.abs(d))}
          </Chip>
        );
      }
    } else {
      const diffs = METHODS.map((m) => ({ ...m, d: Number(s[m.key]) - Number(p[m.key] ?? 0) })).filter(
        (m) => Math.abs(m.d) > SHOP_SALES_TOLERANCE
      );
      if (diffs.length === 0) status = <Chip tone="good">Matches</Chip>;
      else {
        problems += 1;
        status = (
          <span className="flex flex-wrap gap-1 justify-end">
            {diffs.map((m) => (
              <Chip key={m.key} tone="bad">
                {m.label} {m.d > 0 ? "+" : "−"}
                {baht(Math.abs(m.d))}
              </Chip>
            ))}
          </span>
        );
      }
    }

    let cashCheck: React.ReactNode = <span className="text-inkMuted">—</span>;
    if (s) {
      // Nightly totals have no cash figure of their own (it's the staff's).
      const silomCash = p && p.source === "silom" ? Number(p.cash ?? 0) : Number(s.cash);
      const d = Number(s.cash_counted) - silomCash;
      if (Math.abs(d) <= SHOP_SALES_TOLERANCE) cashCheck = <Chip tone="good">OK</Chip>;
      else {
        problems += 1;
        cashCheck = (
          <Chip tone="bad">
            {d < 0 ? "Short" : "Over"} {baht(Math.abs(d))}
          </Chip>
        );
      }
    }

    const photo = s ? photoUrl.get(s.report_photo_path) : undefined;
    const cashPhoto = s?.cash_photo_path ? photoUrl.get(s.cash_photo_path) : undefined;
    return (
      <tr key={`${branchId}|${date}`} style={{ borderTop: "1px solid var(--line)" }}>
        <td className="py-2 pr-2 whitespace-nowrap">{fmtDay(date)}</td>
        <td className="py-2 pr-2">{branchName.get(branchId) ?? "—"}</td>
        <td className="py-2 pr-2 text-right whitespace-nowrap">
          {s ? baht(total(s) + Number(s.hostel_ota ?? 0)) : <span className="text-inkMuted">—</span>}
          {s && (
            <div className="text-[11px] text-inkMuted">
              {METHODS.filter((m) => Number(s[m.key]) > 0)
                .map((m) => `${m.label} ${baht(Number(s[m.key]))}`)
                .concat(Number(s.hostel_ota ?? 0) > 0 ? [`Hostel OTA ${baht(Number(s.hostel_ota))}`] : [])
                .join(" · ")}
            </div>
          )}
          {s && <div className="text-[11px] text-inkMuted">{s.recorded_by_name}</div>}
        </td>
        <td className="py-2 pr-2 text-right whitespace-nowrap">{p ? baht(p.source === "silom_live" ? Number(p.revenue ?? 0) : total(p)) : <span className="text-inkMuted">—</span>}</td>
        <td className="py-2 pr-2 text-right">{status}</td>
        <td className="py-2 pr-2 text-right">{cashCheck}</td>
        <td className="py-2 pr-2 text-right whitespace-nowrap">
          {s && s.cash_in_bag != null ? (
            <>
              {baht(Number(s.cash_in_bag))}
              <div className="text-[11px] text-inkMuted">{Number(s.cash_in_bag) > Number(s.cash_counted) ? "over by" : "coins"} {baht(Math.abs(Number(s.cash_counted) - Number(s.cash_in_bag)))}</div>
            </>
          ) : (
            <span className="text-inkMuted">—</span>
          )}
        </td>
        <td className="py-2 text-right whitespace-nowrap">
          {photo ? (
            <a href={photo} target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent)" }}>
              Report
            </a>
          ) : (
            <span className="text-inkMuted">—</span>
          )}
          {cashPhoto && (
            <a href={cashPhoto} target="_blank" rel="noreferrer" className="block font-semibold" style={{ color: "var(--accent)" }}>
              Cash
            </a>
          )}
          {s?.notes && <div className="text-[11px] text-inkMuted max-w-[160px] ml-auto">{s.notes}</div>}
        </td>
      </tr>
    );
  });

  return (
    <div className="card mt-3.5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap mb-1">
        <h3 className="font-display text-[15px] font-semibold">Staff sales vs. Silom</h3>
        <span className="text-[12px] text-inkMuted">
          Last {DAYS} days{rows.length > 0 ? ` · ${problems === 0 ? "nothing to check" : `${problems} to check`}` : ""}
        </span>
      </div>
      <p className="text-[12.5px] text-inkMuted mb-3">
        Staff log the Silom totals, the cash counted in the drawer and a photo of the report and of the counted cash at closing. Silom counts as
        the official figure once imported; until then the staff figures are used. Cash count compares the drawer with
        Silom&apos;s cash. Money bag is the cash bagged at closing (notes); coins stay in the drawer. Differences up to {baht(SHOP_SALES_TOLERANCE)} are ignored.
      </p>
      {rows.length === 0 ? (
        <p className="text-[13px] text-inkMuted m-0">No staff sales logged yet. They appear here once staff save one from the clock screen.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.8px]">
            <thead>
              <tr className="text-[11.5px] text-inkMuted text-left">
                <th className="pb-1.5 pr-2 font-semibold">Date</th>
                <th className="pb-1.5 pr-2 font-semibold">Shop</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Staff</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Silom</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Status</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Cash count</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Money bag</th>
                <th className="pb-1.5 font-semibold text-right">Photos</th>
              </tr>
            </thead>
            <tbody>{body}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
