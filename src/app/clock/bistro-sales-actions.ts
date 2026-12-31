"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { BISTRO_SALES_MAX_PHOTOS, SHOP_SALES_BUCKET } from "@/lib/shop-sales";

export type Result = { ok: true } | { ok: false; error: string };

/**
 * Bistro's own end-of-day sales, entered by staff at close-out. Holy
 * Bistro shares the same PromptPay QR / bank account as the Holyweed
 * Sathorn dispensary, so there is no way to split bistro's PromptPay
 * income out of the bank statement after the fact -- this is the only
 * record of it, and it's what lets the reconciliation page's shared-account
 * comparison actually reach zero (see bistro_sales_daily migration).
 *
 * One row per calendar date (unique org_id, sale_date) -- re-submitting the
 * same date updates it in place rather than creating a duplicate that
 * would double-count on the reconciliation page.
 *
 * `photos` is optional form data with up to 4 "photo" files. New photos
 * replace the day's earlier ones; saving without any keeps them.
 */
export async function recordBistroSales(input: {
  saleDate: string;
  cash: number;
  /** Missing when an app copy from before card was added sends the day; the saved amount then stays. */
  card?: number;
  promptpay: number;
  grab: number;
  lineMan: number;
  notes?: string | null;
  photos?: FormData | null;
}): Promise<Result> {
  const guard = await requireEmployee("clock.recordBistroSales");
  if (!guard.ok) return { ok: false, error: guard.error };

  const saleDate = input.saleDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return { ok: false, error: "That date doesn't look right." };

  const { cash, card, promptpay, grab, lineMan } = input;
  const allFinite = [cash, card ?? 0, promptpay, grab, lineMan].every((n) => Number.isFinite(n));
  if (!allFinite) return { ok: false, error: "Something about those amounts didn't add up." };
  if (cash < 0 || (card ?? 0) < 0 || promptpay < 0 || grab < 0 || lineMan < 0) {
    return { ok: false, error: "Amounts can't be negative." };
  }

  const notes = (input.notes ?? "").trim().slice(0, 1000) || null;

  const photos = (input.photos?.getAll("photo") ?? []).filter((f): f is File => f instanceof File && f.size > 0);
  if (photos.length > BISTRO_SALES_MAX_PHOTOS) return { ok: false, error: `Up to ${BISTRO_SALES_MAX_PHOTOS} photos a day.` };
  if (photos.some((f) => !f.type.startsWith("image/"))) return { ok: false, error: "Only photos can be added." };
  if (photos.some((f) => f.size > 10 * 1024 * 1024)) return { ok: false, error: "One of the photos is too big (10MB max)." };

  const admin = createAdminClient();
  const bucket = admin.storage.from(SHOP_SALES_BUCKET);
  const newPaths = photos.map(() => `${guard.orgId}/bistro/${saleDate}/${crypto.randomUUID()}.jpg`);
  let oldPaths: string[] = [];
  if (photos.length) {
    const uploads = await Promise.all(photos.map((f, i) => bucket.upload(newPaths[i], f, { contentType: f.type })));
    const failed = uploads.find((u) => u.error);
    if (failed?.error) {
      await bucket.remove(newPaths);
      return { ok: false, error: `The photos didn't upload: ${failed.error.message}` };
    }
    const { data: previous } = await admin
      .from("bistro_sales_daily")
      .select("photo_paths")
      .eq("org_id", guard.orgId)
      .eq("sale_date", saleDate)
      .maybeSingle();
    oldPaths = (previous?.photo_paths as string[] | null) ?? [];
  }

  const { error } = await admin.from("bistro_sales_daily").upsert(
    {
      org_id: guard.orgId,
      sale_date: saleDate,
      cash,
      ...(card === undefined ? {} : { card }),
      promptpay,
      grab,
      line_man: lineMan,
      notes,
      ...(newPaths.length ? { photo_paths: newPaths } : {}),
      recorded_by_employee_id: guard.employeeId,
      recorded_by_name: guard.fullName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "org_id,sale_date" }
  );

  if (error) {
    if (newPaths.length) await bucket.remove(newPaths);
    return { ok: false, error: error.message };
  }
  // The new photos are saved; the ones they replace can go.
  if (oldPaths.length) await bucket.remove(oldPaths);

  revalidatePath("/clock");
  revalidatePath("/reconciliation");
  return { ok: true };
}

export type BistroSalesEntry = {
  id: string;
  saleDate: string;
  cash: number;
  card: number;
  promptpay: number;
  grab: number;
  lineMan: number;
  total: number;
  notes: string | null;
  photoCount: number;
  recordedByName: string;
  updatedAt: string;
};

/**
 * Recent Bistro daily entries, org-wide -- Bistro isn't a separate branch
 * in this schema, it's tracked under Sathorn (see the reconciliation
 * thread from Sept 2026) -- so any staff member can see what's already
 * been logged and whether today's has gone in yet.
 */
export async function listRecentBistroSales(): Promise<BistroSalesEntry[] | { error: string }> {
  const guard = await requireEmployee("clock.listBistroSales");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const { data: rows, error } = await admin
    .from("bistro_sales_daily")
    .select("id, sale_date, cash, card, promptpay, grab, line_man, notes, photo_paths, recorded_by_name, updated_at")
    .eq("org_id", guard.orgId)
    .order("sale_date", { ascending: false })
    .limit(30);

  if (error || !rows) return { error: error?.message ?? "Could not load Bistro sales." };

  return rows.map((r) => {
    const cash = Number(r.cash);
    const card = Number(r.card);
    const promptpay = Number(r.promptpay);
    const grab = Number(r.grab);
    const lineMan = Number(r.line_man);
    return {
      id: r.id as string,
      saleDate: r.sale_date as string,
      cash,
      card,
      promptpay,
      grab,
      lineMan,
      total: cash + card + promptpay + grab + lineMan,
      notes: r.notes as string | null,
      photoCount: ((r.photo_paths as string[] | null) ?? []).length,
      recordedByName: r.recorded_by_name as string,
      updatedAt: r.updated_at as string,
    };
  });
}

/** Short-lived links to one day's photos, made when someone opens them. */
export async function loadBistroSalesPhotos(id: string): Promise<{ ok: true; urls: string[] } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.loadBistroSalesPhotos");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bistro_sales_daily")
    .select("photo_paths")
    .eq("org_id", guard.orgId)
    .eq("id", id)
    .maybeSingle();
  const paths = (data?.photo_paths as string[] | null) ?? [];
  if (error || !paths.length) return { ok: false, error: "Couldn't find the photos." };
  const { data: signed } = await admin.storage.from(SHOP_SALES_BUCKET).createSignedUrls(paths, 60 * 30);
  const urls = (signed ?? []).map((x) => x.signedUrl).filter((u): u is string => !!u);
  return urls.length ? { ok: true, urls } : { ok: false, error: "Couldn't open the photos." };
}
