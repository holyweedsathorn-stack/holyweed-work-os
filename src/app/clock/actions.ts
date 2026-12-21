"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireEmployee, logRefusal } from "@/lib/guard";
import { checkFix, distanceMetres, fmtDistance, type Fix, type GeoVerdict } from "@/lib/geo";
import { activeShift, type ShiftCode, type ShiftType } from "@/lib/shifts";

type BranchGeo = {
  name: string;
  lat: number | null;
  lng: number | null;
  geofence_m: number;
};

/** Postgres "column does not exist" — migration 0013 has not been run yet. */
const UNDEFINED_COLUMN = "42703";

/**
 * Read the branch's reference point, tolerating a database that predates
 * migration 0013.
 *
 * Deploy order is not guaranteed — the code may reach production before the
 * SQL is run. Clocking in is what the whole team does every morning, so a
 * missing column has to mean "no location check", never "nobody works today".
 */
async function branchGeo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  branchId: string
): Promise<BranchGeo | null> {
  const { data, error } = await supabase
    .from("branches")
    .select("name, lat, lng, geofence_m")
    .eq("id", branchId)
    .maybeSingle<BranchGeo>();

  if (error) return null;
  return data;
}

/**
 * Which shop this person is actually due at right now.
 *
 * The branch belongs to the SHIFT, not to the employee record: someone can be
 * at Sathorn on Monday and Sukhumvit 22 on Wednesday. Measuring their
 * clock-in against their home branch would refuse them at the shop they were
 * rostered to. Falls back to the home branch when nobody is rostered, and
 * when the roster tables predate migration 0014 — except for someone who
 * works at both shops: unrostered, they're at whichever shop the phone is
 * nearest to.
 */
async function workingBranch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  employeeId: string,
  fallback: string,
  fix: Fix | null = null
): Promise<string> {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
  const today = fmt.format(new Date());
  const yesterday = fmt.format(new Date(Date.now() - 86400000));

  const [{ data: shifts, error: shiftErr }, { data: types, error: typeErr }] = await Promise.all([
    supabase
      .from("shifts")
      .select("shift_date, shift_type, branch_id")
      .eq("employee_id", employeeId)
      .in("shift_date", [yesterday, today]),
    supabase.from("shift_types").select("*"),
  ]);

  const live =
    shiftErr || typeErr
      ? null
      : activeShift(
          (shifts ?? []) as { shift_date: string; shift_type: ShiftCode; branch_id: string }[],
          (types ?? []) as ShiftType[]
        );
  if (live) return live.branch_id;

  return (await nearestShopIfBoth(supabase, employeeId, fix)) ?? fallback;
}

/**
 * For someone marked "Both shops" (migration 55), the shop with coordinates
 * nearest to the phone's fix. Null when they aren't, there's no fix, or no
 * shop has coordinates — the caller then uses the home shop.
 */
async function nearestShopIfBoth(
  supabase: Awaited<ReturnType<typeof createClient>>,
  employeeId: string,
  fix: Fix | null
): Promise<string | null> {
  if (!fix) return null;
  const { data: emp, error } = await supabase
    .from("employees")
    .select("works_both_shops")
    .eq("id", employeeId)
    .maybeSingle();
  if (error || !emp?.works_both_shops) return null;

  const { data: shops } = await supabase.from("branches").select("id, lat, lng");
  let best: { id: string; d: number } | null = null;
  for (const b of (shops ?? []) as { id: string; lat: number | null; lng: number | null }[]) {
    if (b.lat == null || b.lng == null) continue;
    const d = distanceMetres(fix.lat, fix.lng, b.lat, b.lng);
    if (!best || d < best.d) best = { id: b.id, d };
  }
  return best?.id ?? null;
}

/** Another of the org's shops whose geofence the phone is inside, if any. */
async function shopAt(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  exceptId: string,
  fix: Fix
): Promise<{ id: string; distance: number } | null> {
  const { data } = await supabase
    .from("branches")
    .select("id, name, lat, lng, geofence_m")
    .eq("org_id", orgId)
    .neq("id", exceptId);
  let best: { id: string; distance: number } | null = null;
  for (const b of (data ?? []) as (BranchGeo & { id: string })[]) {
    if (b.lat == null || b.lng == null) continue;
    const v = checkFix(b, fix);
    if (v.ok && v.distance != null && (!best || v.distance < best.distance)) best = { id: b.id, distance: v.distance };
  }
  return best;
}

/**
 * Clock the signed-in staff member in, at the shop.
 *
 * Location is judged here, on the server — the phone reports where it thinks
 * it is, and this decides. A branch with no coordinates set is not checked at
 * all, so this can ship before the owner has been round both shops.
 *
 * Safety: the DB has a unique index allowing only one open entry per employee,
 * so a double-tap can't create two overlapping shifts — the second insert fails
 * and we surface it as a friendly message rather than a crash.
 */
export async function clockIn(fix: Fix | null = null) {
  const guard = await requireEmployee("clock.clockIn");
  if (!guard.ok) return { error: guard.error };

  const supabase = await createClient();
  // Where they are DUE, which is not necessarily their home branch.
  let branchId = await workingBranch(supabase, guard.employeeId, guard.branchId, fix);
  const geo = await branchGeo(supabase, branchId);

  let verdict: GeoVerdict = geo ? checkFix(geo, fix) : { ok: true, distance: null };

  // Standing in the OTHER shop (covering, a swap not on the roster yet, or
  // a home shop that isn't where they work today): the phone is inside a
  // shop, so let them in there and record the shift at that shop. Most
  // refused clock-ins were exactly this -- "1.9km from Sathorn", the distance
  // between the two shops, with a GPS fix good to a few metres.
  if (!verdict.ok && verdict.reason === "too_far" && fix) {
    const other = await shopAt(supabase, guard.orgId, branchId, fix);
    if (other) {
      branchId = other.id;
      verdict = { ok: true, distance: other.distance };
    }
  }

  if (!verdict.ok) {
    // A blocked clock-in is a refusal like any other — it belongs in the log,
    // where the owner can see it, rather than dying silently on a phone.
    await logRefusal({
      action: "clock.clockIn",
      reason: "wrong_location",
      orgId: guard.orgId,
      actorUserId: guard.userId,
      actorEmployeeId: guard.employeeId,
      actorLabel: `${guard.fullName} (staff)`,
      detail:
        verdict.distance == null
          ? `No location — ${geo?.name ?? "branch"}`
          : `${fmtDistance(verdict.distance)} from ${geo?.name ?? "branch"}` +
            (fix ? ` (fix +/- ${Math.round(fix.accuracy)}m)` : ""),
    });
    return { error: verdict.error };
  }

  const base = {
    org_id: guard.orgId,
    employee_id: guard.employeeId,
    // Record where the shift actually was, not where they usually work.
    branch_id: branchId,
  };

  let { error } = await supabase.from("time_entries").insert({
    ...base,
    clock_in_lat: fix?.lat ?? null,
    clock_in_lng: fix?.lng ?? null,
    clock_in_accuracy_m: fix?.accuracy ?? null,
    clock_in_distance_m: verdict.distance,
    clock_in_method: "self",
  });

  // Same reasoning as branchGeo: an un-migrated database still has to clock
  // people in. The shift is recorded; only the location detail is lost.
  if (error?.code === UNDEFINED_COLUMN) {
    ({ error } = await supabase.from("time_entries").insert(base));
  }

  if (error) {
    // 23505 = unique_violation -> the "one open entry per employee" index
    if (error.code === "23505") return { error: "You are already clocked in." };
    return { error: error.message };
  }

  revalidatePath("/clock");
  return { ok: true };
}

/**
 * Close out the signed-in staff member's open shift.
 *
 * Deliberately NOT location-checked. Someone who gets home and realises they
 * forgot to clock out has to be able to close the shift — blocking them would
 * leave the entry open forever, and the one-open-entry index would then stop
 * them clocking in tomorrow. Where they were is recorded, not enforced.
 */
export async function clockOut(fix: Fix | null = null) {
  const guard = await requireEmployee("clock.clockOut");
  if (!guard.ok) return { error: guard.error };

  const supabase = await createClient();

  const { data: open } = await supabase
    .from("time_entries")
    .select("id, branch_id")
    .eq("employee_id", guard.employeeId)
    .is("clock_out", null)
    .maybeSingle();

  if (!open) return { error: "You are not clocked in." };

  let outDistance: number | null = null;
  if (fix) {
    // Measured from the shop they clocked in at.
    const branchId =
      (open.branch_id as string | null) ?? (await workingBranch(supabase, guard.employeeId, guard.branchId));
    const geo = await branchGeo(supabase, branchId);
    if (geo?.lat != null && geo.lng != null) {
      outDistance = distanceMetres(fix.lat, fix.lng, geo.lat, geo.lng);
    }
  }

  const closedAt = new Date().toISOString();

  let { error } = await supabase
    .from("time_entries")
    .update({
      clock_out: closedAt,
      clock_out_lat: fix?.lat ?? null,
      clock_out_lng: fix?.lng ?? null,
      clock_out_distance_m: outDistance,
    })
    .eq("id", open.id);

  if (error?.code === UNDEFINED_COLUMN) {
    ({ error } = await supabase
      .from("time_entries")
      .update({ clock_out: closedAt })
      .eq("id", open.id));
  }

  if (error) return { error: error.message };

  revalidatePath("/clock");
  return { ok: true };
}
