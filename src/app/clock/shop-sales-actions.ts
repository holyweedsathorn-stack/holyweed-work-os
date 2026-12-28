"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { addDays, bangkokToday } from "@/lib/types";
import { SHOP_SALES_BUCKET, SHOP_SALES_MAX_DAYS_BACK, SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

/** Holy Bistro is part of the Sathorn shop. */
const BISTRO_BRANCH_SLUG = "sathorn";

export type ShopSalesResult = { ok: true; branchName: string } | { ok: false; error: string };

export type ShopSalesEntry = {
  saleDate: string;
  total: number;
  cashDiff: number;
  /** Null for days logged before the money bag was asked for. */
  cashInBag: number | null;
  coins: number | null;
  recordedByName: string;
  /** What was entered, by form field name, to fill the form when correcting the day. */
  values: Record<string, string>;
  hasReportPhoto: boolean;
  hasCashPhoto: boolean;
};

function amount(formData: FormData, name: string): number | null {
  const raw = String(formData.get(name) ?? "").replace(/[,\s฿]/g, "");
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? n : null;
}

/**
 * A shop's end-of-day sales, entered by whoever is on shift: the cash, card,
 * PromptPay (transfer) and delivery totals from Silom's end-of-day report,
 * the cash actually counted in the drawer (float taken out), how much of it
 * went into the money bag (notes; the coins stay in the drawer), and a photo of the
 * report. Stored in shop_sales_log, one row per branch per day;
 * re-submitting replaces it. A correction ("correcting" = 1) may leave out a
 * photo, and then the day's saved one stays.
 *
 * While no Silom import exists for that day, the figures are also copied
 * into sales_daily (source 'staff') so the dashboard, monthly report and
 * bank reconciliation have them. A later Silom import replaces that copy;
 * the staff row stays for the comparison on the Import sales page.
 */
export async function recordShopSales(formData: FormData): Promise<ShopSalesResult> {
  const guard = await requireEmployee("clock.recordShopSales");
  if (!guard.ok) return { ok: false, error: guard.error };

  const today = bangkokToday();
  const saleDate = String(formData.get("sale_date") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return { ok: false, error: "Pick the date." };
  if (saleDate > today) return { ok: false, error: "You can't log sales for a future day." };
  if (saleDate < addDays(today, -SHOP_SALES_MAX_DAYS_BACK)) {
    return {
      ok: false,
      error: `Only the last ${SHOP_SALES_MAX_DAYS_BACK} days can be logged here. Ask a manager for older days.`,
    };
  }

  const cash = amount(formData, "cash");
  const card = amount(formData, "card");
  const promptpay = amount(formData, "promptpay");
  const delivery = amount(formData, "delivery");
  const hostelOta = amount(formData, "hostel_ota");
  if (cash === null || card === null || promptpay === null || delivery === null || hostelOta === null) {
    return { ok: false, error: "Check the amounts: numbers only, no minus signs." };
  }
  if (cash + card + promptpay + delivery + hostelOta === 0) return { ok: false, error: "Enter the totals from the Silom report." };

  // Hostel walk-ins: the part of Silom's cash / card / PromptPay that was
  // hostel guests paying at the shop. Already inside those totals.
  const walkinCash = amount(formData, "hostel_walkin_cash");
  const walkinCard = amount(formData, "hostel_walkin_card");
  const walkinPromptpay = amount(formData, "hostel_walkin_promptpay");
  if (walkinCash === null || walkinCard === null || walkinPromptpay === null) {
    return { ok: false, error: "Check the hostel walk-in amounts: numbers only, no minus signs." };
  }
  if (walkinCash > cash) return { ok: false, error: "Hostel walk-in cash can't be more than the Silom cash: it's part of it." };
  if (walkinCard > card) return { ok: false, error: "Hostel walk-in card can't be more than the Silom card: it's part of it." };
  if (walkinPromptpay > promptpay) {
    return { ok: false, error: "Hostel walk-in PromptPay can't be more than the Silom transfer / PromptPay: it's part of it." };
  }

  const countedRaw = String(formData.get("cash_counted") ?? "").trim();
  const cashCounted = countedRaw ? amount(formData, "cash_counted") : null;
  if (cashCounted === null) return { ok: false, error: "Count the cash in the drawer and enter it (without the float)." };

  const bagRaw = String(formData.get("cash_in_bag") ?? "").trim();
  const cashInBag = bagRaw ? amount(formData, "cash_in_bag") : null;
  if (cashInBag === null) return { ok: false, error: "Enter the cash you put in the money bag (notes only, no coins)." };
  // Only notes go in the bag, so it can be a little over or under the count.
  if (cashInBag > cashCounted + SHOP_SALES_TOLERANCE) {
    return { ok: false, error: `The money bag is more than ฿${SHOP_SALES_TOLERANCE} over the cash you counted. Check both amounts.` };
  }

  // Optional: the profit line on Silom's end-of-day report, for the LINE report.
  const profitRaw = String(formData.get("profit") ?? "").trim();
  const profit = profitRaw ? amount(formData, "profit") : null;
  if (profitRaw && profit === null) return { ok: false, error: "Check the profit: numbers only." };

  const correcting = formData.get("correcting") === "1";
  const fileOf = (name: string) => {
    const f = formData.get(name);
    return f instanceof File && f.size > 0 ? f : null;
  };
  const photo = fileOf("report_photo");
  if (!photo && !correcting) return { ok: false, error: "Take or upload a photo of the Silom end-of-day report." };
  if (photo && !photo.type.startsWith("image/")) return { ok: false, error: "The report must be a photo." };
  if (photo && photo.size > 10 * 1024 * 1024) return { ok: false, error: "That photo is too big (10MB max)." };

  const cashPhoto = fileOf("cash_photo");
  if (!cashPhoto && !correcting) return { ok: false, error: "Take or upload a photo of the counted cash." };
  if (cashPhoto && !cashPhoto.type.startsWith("image/")) return { ok: false, error: "The cash count must be a photo." };
  if (cashPhoto && cashPhoto.size > 10 * 1024 * 1024) return { ok: false, error: "The cash photo is too big (10MB max)." };

  const notes = String(formData.get("notes") ?? "").trim().slice(0, 1000) || null;

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const { data: branch } = await admin.from("branches").select("name").eq("id", branchId).maybeSingle();
  if (!branch) return { ok: false, error: "Couldn't work out which shop you're at." };

  // A new photo replaces the earlier one; that is removed once the new row is in.
  const { data: previous, error: prevError } = await admin
    .from("shop_sales_log")
    .select("report_photo_path, cash_photo_path")
    .eq("branch_id", branchId)
    .eq("sale_date", saleDate)
    .maybeSingle();
  if (prevError) return { ok: false, error: prevError.message };
  if (!photo && !previous?.report_photo_path) return { ok: false, error: "Take or upload a photo of the Silom end-of-day report." };
  if (!cashPhoto && !previous?.cash_photo_path) return { ok: false, error: "Take or upload a photo of the counted cash." };

  const bucket = admin.storage.from(SHOP_SALES_BUCKET);
  const uploaded: string[] = [];
  let photoPath = previous?.report_photo_path as string;
  let cashPhotoPath = previous?.cash_photo_path as string;
  if (photo) {
    photoPath = `${guard.orgId}/${branchId}/${saleDate}/${crypto.randomUUID()}.jpg`;
    const { error: upError } = await bucket.upload(photoPath, photo, { contentType: photo.type || "image/jpeg" });
    if (upError) return { ok: false, error: upError.message };
    uploaded.push(photoPath);
  }
  if (cashPhoto) {
    cashPhotoPath = `${guard.orgId}/${branchId}/${saleDate}/cash-${crypto.randomUUID()}.jpg`;
    const { error: cashUpError } = await bucket.upload(cashPhotoPath, cashPhoto, { contentType: cashPhoto.type || "image/jpeg" });
    if (cashUpError) {
      if (uploaded.length) await bucket.remove(uploaded);
      return { ok: false, error: cashUpError.message };
    }
    uploaded.push(cashPhotoPath);
  }

  const { error } = await admin.from("shop_sales_log").upsert(
    {
      org_id: guard.orgId,
      branch_id: branchId,
      sale_date: saleDate,
      cash,
      card,
      promptpay,
      delivery,
      cash_counted: cashCounted,
      cash_in_bag: cashInBag,
      profit,
      hostel_ota: hostelOta,
      hostel_walkin_cash: walkinCash,
      hostel_walkin_card: walkinCard,
      hostel_walkin_promptpay: walkinPromptpay,
      report_photo_path: photoPath,
      cash_photo_path: cashPhotoPath,
      notes,
      recorded_by_employee_id: guard.employeeId,
      recorded_by_name: guard.fullName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "branch_id,sale_date" }
  );
  if (error) {
    if (uploaded.length) await bucket.remove(uploaded);
    return { ok: false, error: error.message };
  }
  const oldPhotos = [previous?.report_photo_path, previous?.cash_photo_path].filter(
    (p): p is string => typeof p === "string" && p !== photoPath && p !== cashPhotoPath
  );
  if (oldPhotos.length) await bucket.remove(oldPhotos);

  // Fill sales_daily only while Silom hasn't supplied that day.
  const { data: existing } = await admin
    .from("sales_daily")
    .select("source")
    .eq("branch_id", branchId)
    .eq("sale_date", saleDate)
    .maybeSingle();
  if (existing?.source === "silom_live") {
    // Silom's nightly totals stand; the staff log adds the payment split.
    await admin
      .from("sales_daily")
      .update({ cash, card, promptpay, delivery })
      .eq("branch_id", branchId)
      .eq("sale_date", saleDate);
  } else if (!existing || existing.source !== "silom") {
    await admin.from("sales_daily").upsert(
      {
        org_id: guard.orgId,
        branch_id: branchId,
        sale_date: saleDate,
        revenue: cash + card + promptpay + delivery + hostelOta,
        cash,
        card,
        promptpay,
        delivery,
        // the profit staff copied from Silom's end-of-day report, if they typed it
        ...(profit != null ? { profit } : {}),
        source: "staff",
      },
      { onConflict: "branch_id,sale_date" }
    );
  }

  revalidatePath("/clock");
  revalidatePath("/import");
  revalidatePath("/reconciliation");
  revalidatePath("/shop");
  return { ok: true, branchName: branch.name as string };
}

/** The staff member's shop, and which of the last few days are logged. */
export async function getMyShopSales(): Promise<
  { ok: true; branchName: string; recent: ShopSalesEntry[] } | { ok: false; error: string }
> {
  const guard = await requireEmployee("clock.getMyShopSales", { silent: true });
  if (!guard.ok) return { ok: false, error: guard.error };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const [{ data: branch }, { data, error }] = await Promise.all([
    admin.from("branches").select("name").eq("id", branchId).maybeSingle(),
    admin
      .from("shop_sales_log")
      .select(
        "sale_date, cash, card, promptpay, delivery, hostel_ota, hostel_walkin_cash, hostel_walkin_card, hostel_walkin_promptpay, cash_counted, cash_in_bag, profit, notes, report_photo_path, cash_photo_path, recorded_by_name"
      )
      .eq("branch_id", branchId)
      .gte("sale_date", addDays(bangkokToday(), -SHOP_SALES_MAX_DAYS_BACK))
      .order("sale_date", { ascending: false }),
  ]);
  if (error) return { ok: false, error: error.message };

  return {
    ok: true,
    branchName: (branch?.name as string) ?? "",
    recent: (data ?? []).map((r) => ({
      saleDate: r.sale_date as string,
      total: Number(r.cash) + Number(r.card) + Number(r.promptpay) + Number(r.delivery) + Number(r.hostel_ota ?? 0),
      cashDiff: Number(r.cash_counted) - Number(r.cash),
      cashInBag: r.cash_in_bag == null ? null : Number(r.cash_in_bag),
      coins: r.cash_in_bag == null ? null : Number(r.cash_counted) - Number(r.cash_in_bag),
      recordedByName: r.recorded_by_name as string,
      values: {
        ...Object.fromEntries(
          (["cash", "card", "promptpay", "delivery", "hostel_ota", "hostel_walkin_cash", "hostel_walkin_card", "hostel_walkin_promptpay"] as const).map(
            (k) => [k, Number(r[k] ?? 0) ? String(Number(r[k])) : ""]
          )
        ),
        // A counted 0 is a real answer, so it is shown.
        cash_counted: String(Number(r.cash_counted)),
        cash_in_bag: r.cash_in_bag == null ? "" : String(Number(r.cash_in_bag)),
        profit: r.profit == null ? "" : String(Number(r.profit)),
        notes: (r.notes as string | null) ?? "",
      },
      hasReportPhoto: !!r.report_photo_path,
      hasCashPhoto: !!r.cash_photo_path,
    })),
  };
}

const fmtNum = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * The day's report in the shop's LINE format, for the "Send to LINE" button:
 *
 *   21/12/26
 *
 *   Total - 6,794.5
 *   Cash - 4,005
 *   Credit Card - 2,789.5
 *   Cash in bag - 4,000
 *   Profit - 6,166.08
 *
 *   Expenses : 105 (trash bag)
 *
 * Transfer, delivery, Hostel OTA and (at Sathorn) the bistro's GrabPay and
 * LINE MAN lines only appear when there were any; Total is all of them. Profit is what
 * staff copied from the Silom report, else Silom's own figure for that day
 * once it has synced; the line is left out if neither exists yet.
 */
export type LinePhoto = { name: string; url: string };

export async function getLineReport(
  saleDate: string
): Promise<{ ok: true; text: string; photos: LinePhoto[] } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.getLineReport", { silent: true });
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return { ok: false, error: "Pick the date." };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const dayStart = `${saleDate}T06:00:00+07:00`;
  const dayEnd = `${addDays(saleDate, 1)}T06:00:00+07:00`;
  const [{ data: log }, { data: expenses }, { data: snap }, { data: daily }, { data: branch }, { data: bistro }] = await Promise.all([
    admin
      .from("shop_sales_log")
      .select("cash, card, promptpay, delivery, hostel_ota, hostel_walkin_cash, hostel_walkin_card, hostel_walkin_promptpay, cash_in_bag, profit, report_photo_path, cash_photo_path")
      .eq("branch_id", branchId)
      .eq("sale_date", saleDate)
      .maybeSingle(),
    admin
      .from("expense_entries")
      .select("amount, description, category")
      .eq("branch_id", branchId)
      .eq("expense_date", saleDate)
      .order("created_at"),
    admin
      .from("pos_live_snapshots")
      .select("profit")
      .eq("branch_id", branchId)
      .gte("captured_at", dayStart)
      .lt("captured_at", dayEnd)
      .order("captured_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin.from("sales_daily").select("profit").eq("branch_id", branchId).eq("sale_date", saleDate).maybeSingle(),
    admin.from("branches").select("slug").eq("id", branchId).maybeSingle(),
    // Holy Bistro is at Sathorn; its delivery-app sales don't go through Silom.
    admin.from("bistro_sales_daily").select("grab, line_man").eq("org_id", guard.orgId).eq("sale_date", saleDate).maybeSingle(),
  ]);
  if (!log) return { ok: false, error: "Log this day's sales first." };

  const n = (v: unknown) => Number(v ?? 0);
  const cash = n(log.cash), card = n(log.card), transfer = n(log.promptpay), delivery = n(log.delivery), ota = n(log.hostel_ota);
  const atBistro = branch?.slug === BISTRO_BRANCH_SLUG;
  const grab = atBistro ? n(bistro?.grab) : 0;
  const lineMan = atBistro ? n(bistro?.line_man) : 0;
  const profit = log.profit != null ? n(log.profit) : snap?.profit != null ? n(snap.profit) : daily?.profit != null ? n(daily.profit) : null;
  const [y, m, d] = saleDate.split("-");

  const total = cash + card + transfer + delivery + ota + grab + lineMan;
  const lines = [`${d}/${m}/${y.slice(2)}`, "", `Total - ${fmtNum(total)}`, `Cash - ${fmtNum(cash)}`, `Credit Card - ${fmtNum(card)}`];
  if (transfer > 0) lines.push(`Transfer - ${fmtNum(transfer)}`);
  if (delivery > 0) lines.push(`Delivery - ${fmtNum(delivery)}`);
  if (ota > 0) lines.push(`Hostel OTA - ${fmtNum(ota)}`);
  // Part of the cash / card / transfer above, not extra.
  const walkin = ([
    ["cash", n(log.hostel_walkin_cash)],
    ["card", n(log.hostel_walkin_card)],
    ["transfer", n(log.hostel_walkin_promptpay)],
  ] as [string, number][]).filter(([, v]) => v > 0);
  if (walkin.length) {
    const sum = walkin.reduce((t, [, v]) => t + v, 0);
    lines.push(`Hostel walk-in - ${fmtNum(sum)} (${walkin.map(([k, v]) => `${k} ${fmtNum(v)}`).join(", ")})`);
  }
  if (grab > 0) lines.push(`GrabPay - ${fmtNum(grab)}`);
  if (lineMan > 0) lines.push(`LINE MAN - ${fmtNum(lineMan)}`);
  if (log.cash_in_bag != null) lines.push(`Cash in bag - ${fmtNum(n(log.cash_in_bag))}`);
  if (profit != null) lines.push(`Profit - ${fmtNum(profit)}`);
  lines.push("");

  const ex = (expenses ?? []) as { amount: number; description: string | null; category: string | null }[];
  const what = (e: (typeof ex)[number]) => e.description?.trim() || e.category || "";
  lines.push(ex.length === 0 ? "Expenses : 0" : `Expenses : ${ex.map((e) => `${fmtNum(n(e.amount))} (${what(e)})`).join(" + ")}`);
  // The day's two photos, as short-lived links, so they can go to LINE with the text.
  const [d2, m2] = [d, m];
  const photos: LinePhoto[] = [];
  for (const [path, label] of [
    [log.report_photo_path, "silom-report"],
    [log.cash_photo_path, "cash"],
  ] as [string | null, string][]) {
    if (!path) continue;
    const { data: signed } = await admin.storage.from(SHOP_SALES_BUCKET).createSignedUrl(path, 60 * 60);
    if (signed?.signedUrl) photos.push({ name: `${label}-${d2}-${m2}.jpg`, url: signed.signedUrl });
  }
  return { ok: true, text: lines.join("\n"), photos };
}
