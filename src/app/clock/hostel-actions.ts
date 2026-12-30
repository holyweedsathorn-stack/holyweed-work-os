"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee, requireEmployeeOrManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { notifyManagers } from "@/lib/notify";
import { bedListText, bedText, findHostelRoom, roomForPmsBooking, type HostelProp } from "@/lib/hostel-rooms";
import { addDays } from "@/lib/types";
import { pmsExtend, pmsFrontDesk, pmsSetStatus, pmsWalkIn, type PmsBooking, type PmsErrorCode } from "@/lib/pms";
import { bangkokDate, cancelStay, hostelBranches, pushStayToPms, syncHostelWithPms, takeOverPmsStay, undoCheckIn } from "@/lib/hostel-pms-sync";

const BUCKET = "hostel-checkins";
const SIGNED_URL_TTL = 60 * 10; // 10 minutes, same as the other photo logs.
const MAX_PASSPORT_PHOTOS = 8;

export type RoomType = "private" | "dorm";
export type BookingSource = "booking_com" | "agoda" | "airbnb" | "hostelworld" | "expedia" | "trip_com" | "direct" | "other";
export type PaymentMethod = "ota_collect" | "cash" | "bank_transfer";

export type Result = { ok: true } | { ok: false; error: string };

/**
 * Check-out / PMS retry result. `warning` means it worked here but the PMS
 * wasn't updated (shown to staff, and saved on the stay for a retry).
 * `balanceDue` means the PMS says the guest still owes money: ask, then
 * call again with allowBalance. `leavingEarly` means they are booked for
 * longer: ask, then call again with allowEarly.
 */
export type PmsAwareResult =
  | { ok: true; warning?: string; shareText?: string }
  | { ok: false; error: string; balanceDue?: number; leavingEarly?: boolean };

/** Check-in result: on success, the report staff share to the LINE group. */
export type CheckInResult = { ok: true; shareText: string } | { ok: false; error: string };

const SOURCE_LABEL: Record<string, string> = {
  booking_com: "Booking.com",
  agoda: "Agoda",
  airbnb: "Airbnb",
  hostelworld: "Hostelworld",
  expedia: "Expedia",
  trip_com: "Trip.com",
  direct: "Direct / walk-in",
  other: "Other",
};
const PAYMENT_LABEL: Record<string, string> = {
  ota_collect: "OTA collected",
  cash: "Cash",
  bank_transfer: "Bank transfer",
};

function fmtBkkDateTime(d: Date | string) {
  return new Date(d).toLocaleString("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function fmtDay(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
async function branchNameOf(branchId: string | null | undefined) {
  if (!branchId) return "";
  const { data } = await createAdminClient().from("branches").select("name").eq("id", branchId).maybeSingle();
  return (data?.name as string) ?? "";
}
const roomText = (roomNumber: string, bedNumber: string | null | undefined) =>
  bedNumber ? `Room ${roomNumber} · ${bedText(bedNumber)}` : `Room ${roomNumber}`;

const BOOKING_SOURCES = new Set<BookingSource>([
  "booking_com",
  "agoda",
  "airbnb",
  "hostelworld",
  "expedia",
  "trip_com",
  "direct",
  "other",
]);
const PAYMENT_METHODS = new Set<PaymentMethod>(["ota_collect", "cash", "bank_transfer"]);

function checkPhoto(file: FormDataEntryValue | null, label: string): File | { error: string } {
  if (!(file instanceof File) || file.size === 0) return { error: `Please attach a ${label}.` };
  if (!file.type.startsWith("image/")) return { error: "Only photos are supported." };
  if (file.size > 10 * 1024 * 1024) return { error: "That photo is too big (10MB max)." };
  return file;
}

/**
 * A guest checking in: passport photo(s) — more than one guest in the room
 * may be signing in together, or a passport may need more than one page
 * photographed — room key photo, which room (and bed, for a dorm), where
 * the booking came from, and how it was paid. No approval step — same "it
 * just lands in the log" pattern as received items — but this is guest ID
 * data, so every photo stays in a private bucket behind a short-lived
 * signed URL, same as everywhere else.
 */
export async function checkInGuest(formData: FormData): Promise<CheckInResult> {
  const guard = await requireEmployee("clock.checkInGuest");
  if (!guard.ok) return { ok: false, error: guard.error };

  const roomNumber = String(formData.get("room_number") || "").trim().slice(0, 40);
  if (!roomNumber) return { ok: false, error: "Choose a room." };

  // Which hostel: the one at the branch this staff member is working at
  // (room numbers repeat between Sathorn and Sukhumvit 22).
  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const prop = (await hostelBranches(admin, guard.orgId)).propOf(branchId);

  // The room list — which rooms exist, which are dorms, how many beds — is
  // decided here, server-side, from the real inventory. A hidden room_type
  // field from the client is never trusted for this.
  const room = findHostelRoom(roomNumber, prop);
  if (!room) return { ok: false, error: `Room ${roomNumber} isn't in this hostel's room list.` };
  const roomType: RoomType = room.type;

  const bedNumberRaw = String(formData.get("bed_number") || "").trim().slice(0, 40);
  let bedNumber: string | null = null; // the bed staff picked, until the PMS says which beds the booking got
  let guests = 1; // dorms: one bed each
  if (roomType === "dorm") {
    const bedNum = Number(bedNumberRaw);
    if (!bedNumberRaw || !Number.isInteger(bedNum) || bedNum < 1 || bedNum > (room.beds ?? 0)) {
      return { ok: false, error: `Choose a bed number (1–${room.beds ?? "?"}) for room ${room.number}.` };
    }
    bedNumber = bedNumberRaw;
    const guestsRaw = String(formData.get("guests") || "").trim();
    if (guestsRaw) {
      guests = Number(guestsRaw);
      if (!Number.isInteger(guests) || guests < 1 || guests > (room.beds ?? 0)) {
        return { ok: false, error: `Room ${room.number} has ${room.beds ?? "?"} beds, one per guest. Check the number of guests.` };
      }
    }
  }

  const bookingSource = String(formData.get("booking_source") || "");
  if (!BOOKING_SOURCES.has(bookingSource as BookingSource)) {
    return { ok: false, error: "Choose where the booking came from." };
  }

  const paymentMethod = String(formData.get("payment_method") || "");
  if (!PAYMENT_METHODS.has(paymentMethod as PaymentMethod)) {
    return { ok: false, error: "Choose how it was paid." };
  }

  // Only meaningful for cash and bank_transfer -- ota_collect means the OTA
  // took the payment, not this app. Optional even then (front desk may not
  // always know/enter the figure), but for bank_transfer it's the whole
  // point: without it, a guest's wire has nothing to match against on the
  // reconciliation page.
  const amountRaw = String(formData.get("amount_thb") || "").trim();
  let amountThb: number | null = null;
  if (amountRaw) {
    const n = Number(amountRaw);
    if (!Number.isFinite(n) || n < 0) return { ok: false, error: "That amount doesn't look right." };
    amountThb = n;
  }

  const guestName = String(formData.get("guest_name") || "").trim().slice(0, 200) || null;
  const notes = String(formData.get("notes") || "").trim().slice(0, 1000) || null;

  const expectedCheckoutRaw = String(formData.get("expected_checkout_date") || "").trim();
  if (expectedCheckoutRaw && !/^\d{4}-\d{2}-\d{2}$/.test(expectedCheckoutRaw)) {
    return { ok: false, error: "That checkout date doesn't look right." };
  }
  const expectedCheckoutDate = expectedCheckoutRaw || null;

  // Check-in date: today unless staff pick an earlier day (a guest who arrived
  // before it was logged). PMS arrivals keep the PMS booking's own dates.
  // Same 60-day window the PMS accepts for a walk-in.
  const today = bangkokDate();
  const checkInRaw = String(formData.get("check_in_date") || "").trim();
  let checkInDate = today;
  if (!formData.get("pms_booking_id") && checkInRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkInRaw)) return { ok: false, error: "That check-in date doesn't look right." };
    if (checkInRaw > today) return { ok: false, error: "The check-in date can't be in the future." };
    if (checkInRaw < addDays(today, -60)) return { ok: false, error: "The check-in date can only go back 60 days." };
    checkInDate = checkInRaw;
    if (expectedCheckoutDate && expectedCheckoutDate <= checkInDate) {
      return { ok: false, error: "The expected check-out must be after the check-in date." };
    }
  }

  const passportFiles = formData.getAll("passport_photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (passportFiles.length === 0) return { ok: false, error: "Please attach at least one passport photo." };
  if (passportFiles.length > MAX_PASSPORT_PHOTOS) {
    return { ok: false, error: `That's a lot of passport photos — ${MAX_PASSPORT_PHOTOS} max per check-in.` };
  }
  for (const f of passportFiles) {
    const checked = checkPhoto(f, "passport photo");
    if ("error" in checked) return { ok: false, error: checked.error };
  }

  const roomKey = checkPhoto(formData.get("room_key_photo"), "room key photo");
  if ("error" in roomKey) return { ok: false, error: roomKey.error };

  // Checking in a PMS arrival: mark it checked in over there FIRST, so a
  // refusal (arriving early, cancelled, closed month) comes back before any
  // passport photo is uploaded. Safe to repeat -- if the insert below fails
  // and staff try again, the PMS just answers "already checked in".
  // The stay's id is chosen here (not by the database) so a hand check-in
  // can be sent to the PMS under it before the row exists.
  const stayId = crypto.randomUUID();
  let pmsBookingId = String(formData.get("pms_booking_id") || "").trim().slice(0, 100) || null;
  let pmsRef: string | null = null;
  let pmsSyncError: string | null = null;
  let pmsBooking: PmsBooking | null = null;
  if (!pmsBookingId) {
    // Typed by hand: the PMS checks in the booking it already has for this
    // guest, or creates one (already checked in) -- also before any upload,
    // so "that room is booked" stops it while staff can still pick another.
    const pms = await pmsWalkIn({
      stayId,
      prop,
      guestName,
      guests,
      roomNumber,
      bedNumber,
      checkIn: checkInDate,
      checkOut: expectedCheckoutDate,
      bookingSource,
      paymentMethod,
      amountThb,
      otaRef: String(formData.get("ota_ref") || "").trim().slice(0, 60) || null,
      notes,
      staffName: guard.fullName,
    });
    if (pms.ok) {
      pmsBooking = pms.booking;
      pmsBookingId = pms.booking.id;
      pmsRef = pms.booking.ref;
      // Matched a guest the PMS already had in house (same name): this check-in replaces the
      // entry the log copied from the PMS for that booking, so the guest isn't listed twice.
      const clash = await takeOverPmsStay(admin, guard.orgId, pmsBookingId, stayId);
      if (clash) return { ok: false, error: clash };
    } else if (WALK_IN_BLOCKING.has(pms.code)) {
      return { ok: false, error: `PMS: ${pms.message}` };
    } else if (pms.code !== "not_configured") {
      pmsSyncError = `Check-in: ${pms.message}`;
    }
  } else {
    const { data: existing } = await admin
      .from("hostel_stays")
      .select("id")
      .eq("org_id", guard.orgId)
      .eq("pms_booking_id", pmsBookingId)
      .maybeSingle();
    if (existing) return { ok: false, error: "This booking is already in the hostel log." };

    const pms = await pmsSetStatus({ bookingId: pmsBookingId, action: "check_in", staffName: guard.fullName, ...(roomType === "dorm" ? { guests, roomNumber, bedNumber } : {}) });
    if (!pms.ok) return { ok: false, error: `PMS: ${pms.message}` };
    pmsBooking = pms.booking;
    pmsRef = pms.booking.ref;
  }

  // A dorm check-in holds one bed per guest: log the beds the PMS gave this booking. If it couldn't be
  // reached, the other beds are "?" until the retry gets them.
  if (roomType === "dorm" && bedNumber) {
    const given = pmsBooking ? roomForPmsBooking(pmsBooking, prop) : null;
    bedNumber = given?.roomNumber === roomNumber && given.bedNumber ? given.bedNumber : bedListText(bedNumber, guests);
  }

  const extOf = (name: string) => (name.match(/\.[a-zA-Z0-9]+$/)?.[0] || ".jpg").toLowerCase();
  const passportPaths = passportFiles.map(
    (f) => `${guard.orgId}/${guard.employeeId}/passport-${crypto.randomUUID()}${extOf(f.name)}`
  );
  const roomKeyPath = `${guard.orgId}/${guard.employeeId}/key-${crypto.randomUUID()}${extOf(roomKey.name)}`;

  const passportUploads = await Promise.all(
    passportFiles.map((f, i) =>
      admin.storage.from(BUCKET).upload(passportPaths[i], f, { contentType: f.type || "image/jpeg" })
    )
  );
  const keyUpload = await admin.storage
    .from(BUCKET)
    .upload(roomKeyPath, roomKey, { contentType: roomKey.type || "image/jpeg" });

  const failedPassport = passportUploads.some((u) => u.error);
  if (failedPassport || keyUpload.error) {
    // Clean up whatever DID make it, so a half-failed check-in doesn't
    // leave orphaned photos behind.
    const uploadedPassportPaths = passportPaths.filter((_, i) => !passportUploads[i].error);
    await admin.storage
      .from(BUCKET)
      .remove([...uploadedPassportPaths, ...(!keyUpload.error ? [roomKeyPath] : [])]);
    const firstError = passportUploads.find((u) => u.error)?.error ?? keyUpload.error;
    return { ok: false, error: firstError!.message };
  }

  const row = {
    branch_id: branchId,
    guest_name: guestName,
    room_type: roomType,
    room_number: roomNumber,
    bed_number: bedNumber,
    booking_source: bookingSource,
    payment_method: paymentMethod,
    amount_thb: amountThb,
    expected_checkout_date: expectedCheckoutDate,
    notes,
    notes_updated_by: notes ? guard.fullName : null,
    notes_updated_at: notes ? new Date().toISOString() : null,
    passport_photo_paths: passportPaths,
    room_key_photo_path: roomKeyPath,
    checked_in_employee_id: guard.employeeId,
    checked_in_employee_name: guard.fullName,
    pms_booking_id: pmsBookingId,
    pms_ref: pmsRef,
    pms_synced_at: pmsBookingId ? new Date().toISOString() : null,
    pms_sync_error: pmsSyncError,
    // An earlier check-in day keeps the current time of day, in Bangkok time.
    ...(checkInDate !== today
      ? {
          checked_in_at: `${checkInDate}T${new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Bangkok",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
          }).format(new Date())}+07:00`,
        }
      : {}),
  };
  let { error: insertError } = await admin.from("hostel_stays").insert({ id: stayId, org_id: guard.orgId, ...row });

  // Already on the log because the PMS sync added this guest a moment ago (checked in on the
  // PMS, no photos yet): fill that entry in with this check-in rather than refusing it.
  if (insertError?.code === "23505" && pmsBookingId) {
    const { data: fromPms } = await admin
      .from("hostel_stays")
      .select("id, origin, passport_photo_paths, room_key_photo_path")
      .eq("org_id", guard.orgId)
      .eq("pms_booking_id", pmsBookingId)
      .maybeSingle();
    if (fromPms && fromPms.origin === "pms" && !(fromPms.passport_photo_paths as string[] | null)?.length && !fromPms.room_key_photo_path) {
      ({ error: insertError } = await admin
        .from("hostel_stays")
        .update({ ...row, origin: "workos", checked_out_at: null, checked_out_employee_id: null, checked_out_employee_name: null })
        .eq("id", fromPms.id as string));
    }
  }

  if (insertError) {
    await admin.storage.from(BUCKET).remove([...passportPaths, roomKeyPath]);
    if (insertError.code === "23505") return { ok: false, error: "This booking is already in the hostel log." };
    return {
      ok: false,
      error: pmsBookingId
        ? `Checked in on the PMS (booking #${pmsRef}), but the log entry didn't save (${insertError.message}). Tell a manager before trying again.`
        : insertError.message,
    };
  }

  void notifyManagers({
    orgId: guard.orgId,
    kind: "hostel_checkin",
    title: `${guard.fullName} checked in a guest`,
    body: `${roomType === "dorm" ? roomText(roomNumber, bedNumber) : `Room ${roomNumber}`}${
      guestName ? ` — ${guestName}` : ""
    }`,
    link: "/hostel",
  });

  // The report staff post to the LINE group (with the room key photo).
  const shareText = [
    "🛏️ Check-in",
    `${await branchNameOf(branchId)} · ${fmtBkkDateTime(new Date())}`,
    `Guest: ${guestName ?? "—"}`,
    `${roomText(roomNumber, bedNumber)} · ${SOURCE_LABEL[bookingSource] ?? bookingSource}`,
    `Payment: ${PAYMENT_LABEL[paymentMethod] ?? paymentMethod}${amountThb != null ? ` · ฿${amountThb.toLocaleString("en-US")}` : ""}`,
    expectedCheckoutDate ? `Check-out: ${fmtDay(expectedCheckoutDate)}` : "",
    pmsRef ? `PMS booking #${pmsRef}` : "",
    `By ${guard.fullName}`,
  ]
    .filter(Boolean)
    .join("\n");

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true, shareText };
}

/** Mark a guest as checked out — whoever's at the desk when they leave, not necessarily who checked them in. */
export async function checkOutGuest(
  stayId: string,
  opts: { allowBalance?: boolean; allowEarly?: boolean } = {}
): Promise<PmsAwareResult> {
  const guard = await requireEmployee("clock.checkOutGuest");
  if (!guard.ok) return { ok: false, error: guard.error };

  const admin = createAdminClient();
  const { data: stay } = await admin
    .from("hostel_stays")
    .select("id, org_id, checked_out_at, pms_booking_id, pms_ref, branch_id, guest_name, room_number, bed_number, checked_in_at")
    .eq("id", stayId)
    .maybeSingle();

  if (!stay || stay.org_id !== guard.orgId) return { ok: false, error: "Guest record not found." };
  if (stay.checked_out_at) return { ok: false, error: "Already checked out." };

  // Linked to a PMS booking: check out there first. Money owed or an early
  // departure asks staff first; a closed month stops it. The
  // PMS being down never stops a guest from leaving -- it's checked out here
  // and flagged for a retry instead.
  let pmsUpdate: { pms_synced_at: string | null; pms_sync_error: string | null } | null = null;
  if (stay.pms_booking_id) {
    const pms = await pmsSetStatus({
      bookingId: stay.pms_booking_id as string,
      action: "check_out",
      staffName: guard.fullName,
      allowBalance: opts.allowBalance === true,
      allowEarly: opts.allowEarly === true,
    });
    if (!pms.ok && pms.code === "early_departure") return { ok: false, error: pms.message, leavingEarly: true };
    if (!pms.ok && pms.code === "balance_due") return { ok: false, error: pms.message, balanceDue: pms.balance ?? 0 };
    if (!pms.ok && BLOCKING.has(pms.code)) return { ok: false, error: `PMS: ${pms.message}` };
    pmsUpdate = pms.ok
      ? { pms_synced_at: new Date().toISOString(), pms_sync_error: null }
      : { pms_synced_at: null, pms_sync_error: `Check-out: ${pms.message}` };
  }

  const { error } = await admin
    .from("hostel_stays")
    .update({
      checked_out_at: new Date().toISOString(),
      checked_out_employee_id: guard.employeeId,
      checked_out_employee_name: guard.fullName,
      ...(pmsUpdate ?? {}),
    })
    .eq("id", stayId);

  if (error) return { ok: false, error: error.message };

  // The report staff post to the LINE group.
  const shareText = [
    "👋 Check-out",
    `${await branchNameOf(stay.branch_id as string)} · ${fmtBkkDateTime(new Date())}`,
    `Guest: ${(stay.guest_name as string) || "—"}`,
    roomText(stay.room_number as string, stay.bed_number as string | null),
    stay.checked_in_at ? `Checked in: ${fmtBkkDateTime(stay.checked_in_at as string)}` : "",
    stay.pms_ref ? `PMS booking #${stay.pms_ref}` : "",
    `By ${guard.fullName}`,
  ]
    .filter(Boolean)
    .join("\n");

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return pmsUpdate?.pms_sync_error
    ? { ok: true, shareText, warning: `Checked out here, but the PMS wasn't updated: ${pmsUpdate.pms_sync_error}` }
    : { ok: true, shareText };
}

/**
 * Check out a PMS guest who has no open entry in the hostel log (checked in
 * on the PMS itself, or marked in house there by an import). Only the PMS
 * changes. Money owed or leaving early asks first (call again with
 * allowBalance / allowEarly); a closed month has to be done in the PMS.
 */
export async function checkOutPmsBooking(
  bookingId: string,
  opts: { allowBalance?: boolean; allowEarly?: boolean } = {}
): Promise<PmsAwareResult> {
  const guard = await requireEmployee("clock.checkOutPmsBooking");
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!bookingId) return { ok: false, error: "Booking not found." };

  const pms = await pmsSetStatus({ bookingId, action: "check_out", staffName: guard.fullName, allowBalance: opts.allowBalance === true, allowEarly: opts.allowEarly === true });
  if (!pms.ok && pms.code === "early_departure") return { ok: false, error: pms.message, leavingEarly: true };
  if (!pms.ok && pms.code === "balance_due") return { ok: false, error: pms.message, balanceDue: pms.balance ?? 0 };
  if (!pms.ok) return { ok: false, error: `PMS: ${pms.message}` };

  const b = pms.booking;
  const shareText = [
    "👋 Check-out",
    `Holy Hostel · ${fmtBkkDateTime(new Date())}`,
    `Guest: ${b?.guestName || "—"}`,
    b?.unit?.label ? `Room: ${b.unit.label}` : "",
    b?.ref ? `PMS booking #${b.ref}` : "",
    `By ${guard.fullName}`,
  ]
    .filter(Boolean)
    .join("\n");

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true, shareText };
}

/**
 * "Undo check-in" next to Check out: the guest goes back to not checked in on the PMS (an arrival
 * again in "Today in the PMS") and leaves the hostel log. stayId for a log entry, or bookingId for
 * a PMS guest with no log entry.
 */
export async function undoGuestCheckIn(ids: { stayId?: string | null; bookingId?: string | null }): Promise<Result> {
  const guard = await requireEmployee("clock.undoGuestCheckIn");
  if (!guard.ok) return { ok: false, error: guard.error };
  const res = await undoCheckIn(createAdminClient(), guard.orgId, ids, guard.fullName);
  if (!res.ok) return res;
  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

/** PMS answers that need a person (or the PMS itself) before the change can go through. */
const BLOCKING = new Set<PmsErrorCode>(["month_closed"]);

/**
 * Walk-in answers that mean staff must change something before checking in
 * (the room/bed is booked in the PMS, there aren't enough free beds, or several PMS bookings could be this
 * guest). Anything else -- PMS down, room not found -- never stops the
 * check-in; the stay is saved and flagged "PMS not updated" for a retry.
 */
const WALK_IN_BLOCKING = new Set<PmsErrorCode>(["room_taken", "not_enough_beds", "duplicate_guest"]);

/**
 * Send a stay's check-in / check-out to the PMS again, after it couldn't
 * be reached the first time (the stay shows "PMS not updated").
 */
export async function retryPmsSync(stayId: string, opts: { allowBalance?: boolean } = {}): Promise<PmsAwareResult> {
  const guard = await requireEmployeeOrManager("hostel.retryPmsSync");
  if (!guard.ok) return { ok: false, error: guard.error };

  const res = await pushStayToPms(createAdminClient(), guard.orgId, stayId, guard.actorName, opts.allowBalance === true);
  if (!res.ok) return { ok: false, error: res.error, balanceDue: res.balanceDue };

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

/**
 * "Cancel booking" on the hostel log: cancels the PMS booking too (red, crossed out, payments voided,
 * room freed), then takes the guest off the log. If the PMS can't do it, nothing changes and the
 * error comes back. incomeCollected = money already collected that cancelling would remove from
 * PMS income: ask staff, then call again with allowIncome.
 */
export async function cancelHostelStay(
  stayId: string,
  opts: { reason: string; allowIncome?: boolean }
): Promise<{ ok: true } | { ok: false; error: string; incomeCollected?: number }> {
  const guard = await requireEmployeeOrManager("hostel.cancelStay");
  if (!guard.ok) return { ok: false, error: guard.error };

  const res = await cancelStay(createAdminClient(), guard.orgId, stayId, opts.reason, guard.actorName, opts.allowIncome === true);
  if (!res.ok) return res;

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

export type PmsFrontDeskView =
  | {
      ok: true;
      /** The hostel at the staff member's branch: its rooms are the ones on the check-in form. */
      prop: HostelProp;
      date: string;
      arrivals: PmsBooking[];
      inHouse: (PmsBooking & { inLog: boolean; stayId: string | null })[];
    }
  | { ok: false; code: PmsErrorCode; error: string; prop?: HostelProp };

/**
 * Today's PMS arrivals and in-house guests for the clock screen. Each
 * in-house guest says whether they're in the Work OS log (checked in here,
 * so they can be checked out from the log), or were checked in on a PMS
 * tablet and have to be checked out there.
 */
export async function listPmsFrontDesk(): Promise<PmsFrontDeskView> {
  const guard = await requireEmployee("clock.listPmsFrontDesk");
  if (!guard.ok) return { ok: false, code: "unauthorized", error: guard.error };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const prop = (await hostelBranches(admin, guard.orgId)).propOf(branchId);
  const pms = await pmsFrontDesk(prop);
  if (!pms.ok) return { ok: false, code: pms.code, error: pms.message, prop };

  const ids = pms.inHouse.map((b) => b.id);
  const { data: linked } = ids.length
    ? await admin.from("hostel_stays").select("id, pms_booking_id, checked_out_at").eq("org_id", guard.orgId).in("pms_booking_id", ids)
    : { data: [] as { id: string; pms_booking_id: string; checked_out_at: string | null }[] };
  const inLog = new Set((linked ?? []).map((r) => r.pms_booking_id as string));
  // the open (not checked out) log entry for each booking, so a due-out guest can be checked out from "Today in the PMS"
  const openStay = new Map((linked ?? []).filter((r) => !r.checked_out_at).map((r) => [r.pms_booking_id as string, r.id as string]));

  return {
    ok: true,
    prop,
    date: pms.date,
    arrivals: pms.arrivals,
    inHouse: pms.inHouse.map((b) => ({ ...b, inLog: inLog.has(b.id), stayId: openStay.get(b.id) ?? null })),
  };
}

/**
 * Sync the hostel log with the PMS now and say whether it worked. The log
 * screens call this before loading the list, and show the warning (PMS
 * unreachable, PMS needs updating, database step missing, ...) above it so
 * a sync that can't run is never silent. null = in sync.
 */
export async function syncHostelLog(): Promise<{ warning: string | null }> {
  const guard = await requireEmployeeOrManager("hostel.sync");
  if (!guard.ok) return { warning: null };
  return { warning: await syncHostelWithPms(createAdminClient(), guard.orgId) };
}

/**
 * Add passport photo(s) and/or the room key photo to a stay that doesn't
 * have them -- mostly guests checked in on a PMS tablet, who reach the log
 * with no photos. Passport photos are added to any already there (up to
 * the usual limit); a key photo is only set when there isn't one.
 */
export async function addHostelStayPhotos(formData: FormData): Promise<Result> {
  const guard = await requireEmployeeOrManager("hostel.addPhotos");
  if (!guard.ok) return { ok: false, error: guard.error };

  const stayId = String(formData.get("stay_id") || "");
  const admin = createAdminClient();
  const { data: stay } = await admin
    .from("hostel_stays")
    .select("id, passport_photo_paths, room_key_photo_path")
    .eq("id", stayId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!stay) return { ok: false, error: "Guest record not found." };

  const existing = (stay.passport_photo_paths as string[] | null) ?? [];
  const passportFiles = formData.getAll("passport_photos").filter((f): f is File => f instanceof File && f.size > 0);
  for (const f of passportFiles) {
    const checked = checkPhoto(f, "passport photo");
    if ("error" in checked) return { ok: false, error: checked.error };
  }
  if (existing.length + passportFiles.length > MAX_PASSPORT_PHOTOS) {
    return { ok: false, error: `That's a lot of passport photos — ${MAX_PASSPORT_PHOTOS} max per guest.` };
  }
  const keyEntry = formData.get("room_key_photo");
  const keyFile = keyEntry instanceof File && keyEntry.size > 0 && !stay.room_key_photo_path ? keyEntry : null;
  if (keyFile) {
    const checked = checkPhoto(keyFile, "room key photo");
    if ("error" in checked) return { ok: false, error: checked.error };
  }
  if (passportFiles.length === 0 && !keyFile) return { ok: false, error: "Choose a photo first." };

  const folder = `${guard.orgId}/added-later`;
  const extOf = (name: string) => (name.match(/\.[a-zA-Z0-9]+$/)?.[0] || ".jpg").toLowerCase();
  const passportPaths = passportFiles.map((f) => `${folder}/passport-${crypto.randomUUID()}${extOf(f.name)}`);
  const keyPath = keyFile ? `${folder}/key-${crypto.randomUUID()}${extOf(keyFile.name)}` : null;

  const uploads = await Promise.all([
    ...passportFiles.map((f, i) => admin.storage.from(BUCKET).upload(passportPaths[i], f, { contentType: f.type || "image/jpeg" })),
    ...(keyFile && keyPath ? [admin.storage.from(BUCKET).upload(keyPath, keyFile, { contentType: keyFile.type || "image/jpeg" })] : []),
  ]);
  const uploaded = [...passportPaths, ...(keyPath ? [keyPath] : [])];
  const failed = uploads.find((u) => u.error);
  if (failed) {
    await admin.storage.from(BUCKET).remove(uploaded.filter((_, i) => !uploads[i].error));
    return { ok: false, error: failed.error!.message };
  }

  const { error } = await admin
    .from("hostel_stays")
    .update({
      passport_photo_paths: [...existing, ...passportPaths],
      ...(keyPath ? { room_key_photo_path: keyPath } : {}),
    })
    .eq("id", stayId);
  if (error) {
    await admin.storage.from(BUCKET).remove(uploaded);
    return { ok: false, error: error.message };
  }

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

/**
 * The one field both staff and management can edit any time, not just at
 * check-in — "has a dog", "late arrival ~11pm", any guest request or fact
 * the next shift needs without a phone call. Blank clears it.
 */
export async function updateHostelStayNote(stayId: string, note: string): Promise<Result> {
  const guard = await requireEmployeeOrManager("hostel.updateNote");
  if (!guard.ok) return { ok: false, error: guard.error };

  const trimmed = note.trim().slice(0, 1000);

  const admin = createAdminClient();
  const { data: stay } = await admin
    .from("hostel_stays")
    .select("id")
    .eq("id", stayId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!stay) return { ok: false, error: "Guest record not found." };

  const { error } = await admin
    .from("hostel_stays")
    .update({
      notes: trimmed || null,
      notes_updated_by: trimmed ? guard.actorName : null,
      notes_updated_at: trimmed ? new Date().toISOString() : null,
    })
    .eq("id", stayId);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

export type HostelStayExtension = {
  id: string;
  previousExpectedCheckoutDate: string | null;
  newExpectedCheckoutDate: string | null;
  nights: number | null;
  amountThb: number | null;
  paymentMethod: PaymentMethod | null;
  recordedByName: string;
  createdAt: string;
};

/**
 * Change the planned check-out date on a stay that's still in-house — a
 * guest extending (or cutting short) their stay after check-in. Refuses
 * once they've actually checked out; that date is history at that point.
 *
 * If the extra nights were paid for, that payment is logged as its own
 * row (amount + cash/OTA collect) rather than overwriting the original
 * booking's payment_method — an OTA booking extended and paid in cash at
 * the desk still shows "OTA collected" for the original stay and "Cash"
 * for the extension, separately.
 */
export async function extendHostelStay(input: {
  stayId: string;
  newExpectedCheckoutDate: string;
  amountThb?: number | null;
  paymentMethod?: PaymentMethod | null;
}): Promise<Result> {
  const guard = await requireEmployeeOrManager("hostel.extendStay");
  if (!guard.ok) return { ok: false, error: guard.error };

  const newDate = input.newExpectedCheckoutDate.trim();
  if (newDate && !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
    return { ok: false, error: "That checkout date doesn't look right." };
  }

  const admin = createAdminClient();
  const { data: stay } = await admin
    .from("hostel_stays")
    .select("id, branch_id, checked_out_at, expected_checkout_date, pms_booking_id")
    .eq("id", input.stayId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!stay) return { ok: false, error: "Guest record not found." };
  if (stay.checked_out_at) return { ok: false, error: "Already checked out." };

  const charged = input.amountThb != null && Number.isFinite(input.amountThb) && input.amountThb > 0;
  if (charged) {
    if (!input.paymentMethod || !PAYMENT_METHODS.has(input.paymentMethod)) {
      return { ok: false, error: "Choose how the extra nights were paid." };
    }
  }

  // Linked to a PMS booking: move the PMS check-out date first (the extension payment goes on it
  // as "to collect"). The PMS decides dates, so if it refuses -- room booked in the new nights,
  // closed month -- or can't be reached, nothing changes here either.
  if (stay.pms_booking_id) {
    if (!newDate) return { ok: false, error: "Choose the new check-out date." };
    const pms = await pmsExtend({
      bookingId: stay.pms_booking_id as string,
      checkOut: newDate,
      amountThb: charged ? (input.amountThb as number) : null,
      paymentMethod: charged ? (input.paymentMethod as string) : null,
      staffName: guard.actorName,
    });
    if (!pms.ok) return { ok: false, error: `PMS: ${pms.message}` };
  }

  const { error: updateError } = await admin
    .from("hostel_stays")
    .update({ expected_checkout_date: newDate || null })
    .eq("id", input.stayId);
  if (updateError) return { ok: false, error: updateError.message };

  if (charged) {
    let nights: number | null = null;
    if (stay.expected_checkout_date && newDate) {
      const prev = new Date(stay.expected_checkout_date + "T00:00:00");
      const next = new Date(newDate + "T00:00:00");
      const diffDays = Math.round((next.getTime() - prev.getTime()) / 86400000);
      nights = diffDays > 0 ? diffDays : null;
    }
    const { error: extError } = await admin.from("hostel_stay_extensions").insert({
      org_id: guard.orgId,
      branch_id: stay.branch_id,
      stay_id: input.stayId,
      previous_expected_checkout_date: stay.expected_checkout_date,
      new_expected_checkout_date: newDate || null,
      nights,
      amount_thb: input.amountThb,
      payment_method: input.paymentMethod,
      recorded_by_name: guard.actorName,
    });
    if (extError) return { ok: false, error: extError.message };
  }

  revalidatePath("/clock");
  revalidatePath("/hostel");
  return { ok: true };
}

/**
 * Batch-load extension payments for a page of stays in one query, keyed by
 * stay id -- same "one query, not N" shape as the signed-URL fetches below.
 */
async function fetchExtensionsByStay(
  admin: ReturnType<typeof createAdminClient>,
  stayIds: string[]
): Promise<Map<string, HostelStayExtension[]>> {
  const map = new Map<string, HostelStayExtension[]>();
  if (stayIds.length === 0) return map;

  const { data: rows } = await admin
    .from("hostel_stay_extensions")
    .select(
      "id, stay_id, previous_expected_checkout_date, new_expected_checkout_date, nights, amount_thb, payment_method, recorded_by_name, created_at"
    )
    .in("stay_id", stayIds)
    .order("created_at", { ascending: false });

  for (const r of rows ?? []) {
    const stayId = r.stay_id as string;
    const list = map.get(stayId) ?? [];
    list.push({
      id: r.id as string,
      previousExpectedCheckoutDate: r.previous_expected_checkout_date as string | null,
      newExpectedCheckoutDate: r.new_expected_checkout_date as string | null,
      nights: r.nights as number | null,
      amountThb: r.amount_thb != null ? Number(r.amount_thb) : null,
      paymentMethod: r.payment_method as PaymentMethod | null,
      recordedByName: r.recorded_by_name as string,
      createdAt: r.created_at as string,
    });
    map.set(stayId, list);
  }
  return map;
}

export type MyBranchHostelStay = {
  id: string;
  guestName: string | null;
  roomType: RoomType;
  roomNumber: string;
  bedNumber: string | null;
  bookingSource: BookingSource;
  paymentMethod: PaymentMethod;
  amountThb: number | null;
  expectedCheckoutDate: string | null;
  notes: string | null;
  notesUpdatedByName: string | null;
  notesUpdatedAt: string | null;
  checkedInAt: string;
  checkedInEmployeeName: string;
  checkedOutAt: string | null;
  checkedOutEmployeeName: string | null;
  passportPhotoUrls: string[];
  roomKeyPhotoUrl: string | null;
  pmsRef: string | null;
  pmsSyncError: string | null;
  origin: "workos" | "pms";
  extensions: HostelStayExtension[];
};

/**
 * The hostel log for the CURRENT staff member's own branch — currently
 * checked-in guests plus recent history, so the desk can hand off a shift
 * without a call: who's in which room, and who's already left.
 */
export async function listMyBranchHostelStays(): Promise<MyBranchHostelStay[] | { error: string }> {
  const guard = await requireEmployee("clock.listHostelStays");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  // Bring the log in line with the PMS first (check-ins / -outs / changes made there).
  await syncHostelWithPms(admin, guard.orgId);

  const { data: rows, error } = await admin
    .from("hostel_stays")
    .select(
      "id, guest_name, room_type, room_number, bed_number, booking_source, payment_method, amount_thb, expected_checkout_date, notes, notes_updated_by, notes_updated_at, passport_photo_paths, room_key_photo_path, checked_in_at, checked_in_employee_name, checked_out_at, checked_out_employee_name, origin, pms_booking_id, pms_ref, pms_sync_error"
    )
    .eq("org_id", guard.orgId)
    .eq("branch_id", branchId)
    .order("checked_in_at", { ascending: false })
    .limit(60);

  if (error || !rows) return { error: error?.message ?? "Could not load the hostel log." };

  const stays = rows;
  const extensionsByStay = await fetchExtensionsByStay(admin, stays.map((r) => r.id as string));

  // HostelStayRow never renders these as <img src> -- it only reads
  // .length / truthiness to decide how many "view photo" buttons to show,
  // then calls refreshHostelPhotoUrl to sign a fresh URL at the moment
  // someone actually taps one (see openPhoto() there). Signing every photo
  // of every stay here too was pure waste: up to ~60 stays x a few photos
  // each = a hundred-plus Supabase Storage calls, on every load of this
  // page, for values nothing ever displayed. The stored paths themselves
  // are non-null strings, so they satisfy the same string[] / string|null
  // shape without touching Storage at all.
  return stays.map((r): MyBranchHostelStay => {
    const passportPaths = (r.passport_photo_paths as string[] | null) ?? [];
    return {
      id: r.id as string,
      guestName: r.guest_name as string | null,
      roomType: r.room_type as RoomType,
      roomNumber: r.room_number as string,
      bedNumber: r.bed_number as string | null,
      bookingSource: r.booking_source as BookingSource,
      paymentMethod: r.payment_method as PaymentMethod,
      amountThb: r.amount_thb != null ? Number(r.amount_thb) : null,
      expectedCheckoutDate: r.expected_checkout_date as string | null,
      notes: r.notes as string | null,
      notesUpdatedByName: r.notes_updated_by as string | null,
      notesUpdatedAt: r.notes_updated_at as string | null,
      checkedInAt: r.checked_in_at as string,
      checkedInEmployeeName: r.checked_in_employee_name as string,
      checkedOutAt: r.checked_out_at as string | null,
      checkedOutEmployeeName: r.checked_out_employee_name as string | null,
      passportPhotoUrls: passportPaths,
      roomKeyPhotoUrl: (r.room_key_photo_path as string | null) ?? null,
      extensions: extensionsByStay.get(r.id as string) ?? [],
      pmsRef: r.pms_ref as string | null,
      pmsSyncError: r.pms_sync_error as string | null,
      origin: r.origin === "pms" ? "pms" : "workos",
    };
  });
}

export type PhotoKind = "passport" | "key";

/**
 * Re-sign one photo's URL right now, on click, instead of relying on the
 * one baked into the page at render time. The clock and hostel pages sit
 * open for a whole shift, far longer than SIGNED_URL_TTL (10 min), so a
 * stale link fails with Supabase's "exp claim timestamp check failed" the
 * moment someone actually taps it hours later. This is called from the
 * click handler itself, so the URL handed back is always fresh.
 */
export async function refreshHostelPhotoUrl(
  stayId: string,
  kind: PhotoKind,
  index = 0
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const guard = await requireEmployeeOrManager("clock.refreshHostelPhotoUrl");
  if (!guard.ok) return { ok: false, error: guard.error };

  const admin = createAdminClient();
  const { data: stay, error } = await admin
    .from("hostel_stays")
    .select("passport_photo_paths, room_key_photo_path")
    .eq("id", stayId)
    .eq("org_id", guard.orgId)
    .maybeSingle();

  if (error || !stay) return { ok: false, error: "Could not find that stay." };

  const path =
    kind === "key"
      ? (stay.room_key_photo_path as string | null)
      : ((stay.passport_photo_paths as string[] | null) ?? [])[index];

  if (!path) return { ok: false, error: "That photo is missing." };

  const { data: signed, error: signErr } = await admin.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_TTL);
  if (signErr || !signed?.signedUrl) return { ok: false, error: "Could not open that photo right now." };

  return { ok: true, url: signed.signedUrl };
}
