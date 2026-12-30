"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestLineShare } from "@/components/ShareToLine";
import { fmtTimeBKK, fmtDateBKK, initials } from "@/lib/types";
import { compressImage } from "@/lib/compress-image";
import {
  checkOutGuest,
  undoGuestCheckIn,
  extendHostelStay,
  refreshHostelPhotoUrl,
  retryPmsSync,
  cancelHostelStay,
  addHostelStayPhotos,
  updateHostelStayNote,
  type PmsAwareResult,
  type BookingSource,
  type HostelStayExtension,
  type PaymentMethod,
  type RoomType,
} from "@/app/clock/hostel-actions";
import { deleteHostelStay } from "@/app/(app)/hostel/actions";
import { fmtDate } from "@/lib/dates";
import { bedText } from "@/lib/hostel-rooms";
import { DateInput } from "@/components/DateInput";

const BOOKING_LABELS: Record<BookingSource, string> = {
  booking_com: "Booking.com",
  agoda: "Agoda",
  airbnb: "Airbnb",
  hostelworld: "Hostelworld",
  expedia: "Expedia",
  trip_com: "Trip.com",
  direct: "Direct / walk-in",
  other: "Other",
};

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  ota_collect: "OTA collected",
  cash: "Cash",
  bank_transfer: "Bank transfer",
};

export type StayLike = {
  id: string;
  guestName: string | null;
  branchName?: string;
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
  extensions: HostelStayExtension[];
  pmsRef?: string | null;
  pmsSyncError?: string | null;
  origin?: "workos" | "pms";
};

/** Asked before checking out a guest who is booked for longer. */
export function leavingEarlyText(name: string, reason: string) {
  return `${reason}\n\nCheck out ${name} now? The room or bed is then free for another guest from today. The price doesn't change; to lower it, edit the booking in the PMS.`;
}

function fmtShortDate(d: string): string {
  return fmtDate(d);
}

/**
 * One guest's stay — room/bed, booking source, payment, who checked them in
 * (and out, once they have), plus links to the two photos. Shared by the
 * staff clock-screen feed and the manager /hostel page: `showCheckout` is
 * for the desk (staff processing an actual departure), `showDelete` is for
 * managers fixing a mistaken entry — never both on the same row.
 */
export function HostelStayRow({
  stay,
  showCheckout = false,
  showDelete = false,
  onChanged,
}: {
  stay: StayLike;
  showCheckout?: boolean;
  showDelete?: boolean;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(stay.notes ?? "");
  const [editingCheckout, setEditingCheckout] = useState(false);
  const [checkoutDraft, setCheckoutDraft] = useState(stay.expectedCheckoutDate ?? "");
  const [extAmount, setExtAmount] = useState("");
  const [extPaymentMethod, setExtPaymentMethod] = useState<PaymentMethod>("cash");

  const roomLabel =
    stay.roomType === "dorm" ? `Room ${stay.roomNumber} · ${bedText(stay.bedNumber)}` : `Room ${stay.roomNumber}`;

  /**
   * Re-signs the photo's URL at the moment it's tapped, rather than trusting
   * the one baked into the page at render time -- this screen can sit open
   * for a whole shift, well past the link's 10-minute signature. Opening a
   * blank tab synchronously (before the await) keeps Safari/iOS from
   * treating the eventual navigation as a blocked popup.
   */
  function openPhoto(kind: "passport" | "key", index = 0) {
    const win = window.open("", "_blank");
    refreshHostelPhotoUrl(stay.id, kind, index).then((res) => {
      if (!res.ok) {
        win?.close();
        alert(res.error);
        return;
      }
      if (win) win.location.href = res.url;
      else window.open(res.url, "_blank");
    });
  }

  function checkOut() {
    if (!confirm(`Check out ${stay.guestName || roomLabel}?`)) return;
    start(async () => {
      await withBalanceCheck((opts) => checkOutGuest(stay.id, opts));
    });
  }

  /** Checked in by mistake (wrong guest, or marked in house by a PMS import): back to "not checked in". */
  function undoCheckIn() {
    const name = stay.guestName || roomLabel;
    if (
      !confirm(
        `Undo check-in for ${name}?\n\nThe guest goes back to "not checked in" in the PMS and shows again under Arriving in "Today in the PMS". This entry leaves the hostel log, with its photos. Payments are not changed.`
      )
    )
      return;
    start(async () => {
      const res = await undoGuestCheckIn({ stayId: stay.id });
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      router.refresh();
      onChanged?.();
    });
  }

  function retryPms() {
    start(async () => {
      await withBalanceCheck((opts) => retryPmsSync(stay.id, opts));
    });
  }

  /** Add passport / key photos to a guest who has none yet (e.g. checked in on the PMS). */
  function addPhotos(field: "passport_photos" | "room_key_photo", files: FileList | null) {
    if (!files || files.length === 0) return;
    start(async () => {
      const fd = new FormData();
      fd.set("stay_id", stay.id);
      // same compression as the check-in form, so phone camera shots fit the upload limit
      for (const f of Array.from(files)) fd.append(field, await compressImage(f));
      const res = await addHostelStayPhotos(fd);
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      router.refresh();
      onChanged?.();
    });
  }

  /**
   * Runs a PMS-linked action. If the PMS says the guest still owes money,
   * show the amount and only go ahead (leaving the balance open in the PMS)
   * once staff confirm. Same for a guest leaving before their booked date.
   */
  async function withBalanceCheck(run: (opts: { allowBalance?: boolean; allowEarly?: boolean }) => Promise<PmsAwareResult>) {
    let res = await run({});
    const allowEarly = !res.ok && !!res.leavingEarly;
    if (allowEarly) {
      if (!confirm(leavingEarlyText(stay.guestName || roomLabel, !res.ok ? res.error : ""))) return;
      res = await run({ allowEarly });
    }
    if (!res.ok && res.balanceDue != null) {
      const owed = `฿${res.balanceDue.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
      if (!confirm(`${stay.guestName || roomLabel} still owes ${owed} in the PMS.\n\nTake payment first, or check out anyway and leave the balance open?`)) return;
      res = await run({ allowEarly, allowBalance: true });
    }
    if (!res.ok) {
      alert(res.error ?? "Something went wrong.");
      return;
    }
    if (res.warning) alert(res.warning);
    if (res.shareText) {
      requestLineShare({ files: [], text: res.shareText, title: "Checked out ✅ Now send it to the LINE report group." });
    }
    router.refresh();
    onChanged?.();
  }

  function saveNote() {
    start(async () => {
      const res = await updateHostelStayNote(stay.id, noteDraft);
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      setEditingNote(false);
      router.refresh();      onChanged?.();
    });
  }

  function saveCheckout() {
    const trimmedAmount = extAmount.trim();
    const amountThb = trimmedAmount ? Number(trimmedAmount) : null;
    if (trimmedAmount && (!Number.isFinite(amountThb) || (amountThb as number) <= 0)) {
      alert("That amount doesn't look right.");
      return;
    }
    start(async () => {
      const res = await extendHostelStay({
        stayId: stay.id,
        newExpectedCheckoutDate: checkoutDraft,
        amountThb,
        paymentMethod: amountThb ? extPaymentMethod : null,
      });
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      setEditingCheckout(false);
      setExtAmount("");
      setExtPaymentMethod("cash");
      router.refresh();      onChanged?.();
    });
  }

  /**
   * Cancel the booking: in the PMS too (red, crossed out, room freed), and off this log. Asks for a
   * reason like the PMS does, and asks again before removing money that was already collected.
   */
  function cancelBooking() {
    const reason = prompt(
      `Cancel ${stay.guestName || roomLabel}'s booking?${stay.pmsRef ? ` It is cancelled in the PMS too (#${stay.pmsRef}) and the room is freed.` : ""}\n\nReason (required):`,
      ""
    );
    if (reason === null) return;
    if (!reason.trim()) {
      alert("Enter a reason to cancel the booking.");
      return;
    }
    start(async () => {
      let res = await cancelHostelStay(stay.id, { reason });
      if (!res.ok && res.incomeCollected != null) {
        if (!confirm(`${res.error}\n\nCancel anyway?`)) return;
        res = await cancelHostelStay(stay.id, { reason, allowIncome: true });
      }
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      router.refresh();
      onChanged?.();
    });
  }

  function remove() {
    if (!confirm(`Delete this hostel log entry (${stay.guestName || roomLabel})? This can't be undone.`)) return;
    start(async () => {
      const res = await deleteHostelStay(stay.id);
      if (!res.ok) {
        alert(res.error ?? "Something went wrong.");
        return;
      }
      router.refresh();      onChanged?.();
    });
  }

  return (
    <div className="rounded-[11px] p-3" style={{ border: "1px solid var(--line-strong)" }}>
      <div className="flex items-start gap-2.5">
        <div
          className="w-8 h-8 rounded-full flex items-center justify-center text-white text-[11px] font-semibold flex-none"
          style={{ background: "linear-gradient(155deg, var(--accent), #1a3d2b)" }}
        >
          {initials(stay.guestName || roomLabel)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-[13.5px] font-semibold truncate">
              {stay.guestName || "Guest"}
              {stay.origin === "pms" && (
                <span className="chip ml-1.5" style={{ background: "var(--surface-2)", color: "var(--ink-muted)" }}>
                  From PMS
                </span>
              )}
            </div>
            {!stay.checkedOutAt ? (
              <span className="chip" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                Checked in
              </span>
            ) : (
              <span className="chip" style={{ background: "var(--surface-2)", color: "var(--ink-muted)" }}>
                Checked out
              </span>
            )}
          </div>
          <div className="text-[11.5px] text-inkMuted">
            {roomLabel}
            {stay.branchName ? ` · ${stay.branchName}` : ""} · {BOOKING_LABELS[stay.bookingSource]} ·{" "}
            {PAYMENT_LABELS[stay.paymentMethod]}
            {stay.amountThb != null ? ` \u00b7 \u0e3f${stay.amountThb.toLocaleString()}` : ""}
            {stay.extensions.length > 0 ? " (original)" : ""}
          </div>
          {stay.pmsSyncError ? (
            <div
              className="text-[11.5px] rounded-[8px] px-2.5 py-1.5 mt-1.5 flex items-center gap-2"
              style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
            >
              <span className="flex-1">
                <span className="font-semibold">PMS not updated{stay.pmsRef ? ` (#${stay.pmsRef})` : ""}: </span>
                {stay.pmsSyncError}
              </span>
              <button type="button" disabled={working} onClick={retryPms} className="font-semibold underline">
                {working ? "…" : "Retry"}
              </button>
            </div>
          ) : (
            stay.pmsRef && <div className="text-[11px] text-inkMuted mt-0.5">PMS booking #{stay.pmsRef}</div>
          )}
          <div className="text-[11px] text-inkMuted mt-1">
            In: {stay.checkedInEmployeeName} · {fmtDateBKK(stay.checkedInAt)} {fmtTimeBKK(stay.checkedInAt)}
          </div>
          {!stay.checkedOutAt && !editingCheckout && (
            <div className="text-[11px] text-inkMuted flex items-center gap-2 mt-0.5">
              <span>
                {stay.expectedCheckoutDate
                  ? `Expected out: ${fmtDate(stay.expectedCheckoutDate)}`
                  : "No expected check-out date"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCheckoutDraft(stay.expectedCheckoutDate ?? "");
                  setExtAmount("");
                  setExtPaymentMethod("cash");
                  setEditingCheckout(true);
                }}
                className="font-semibold"
                style={{ color: "var(--accent)" }}
              >
                {stay.expectedCheckoutDate ? "Extend" : "Set date"}
              </button>
            </div>
          )}

          {editingCheckout && (
            <div className="mt-1.5 flex flex-col gap-1.5">
              <DateInput
                value={checkoutDraft}
                onChange={setCheckoutDraft}
                className="rounded-[8px] border px-2 py-1 text-[12px] outline-none focus:border-accent w-fit"
                style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
              />
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={extAmount}
                  onChange={(e) => setExtAmount(e.target.value)}
                  placeholder="฿ charged for extra nights (optional)"
                  className="w-[190px] rounded-[8px] border px-2 py-1 text-[12px] outline-none focus:border-accent"
                  style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
                />
                {extAmount.trim() !== "" && Number(extAmount) > 0 && (
                  <div className="flex gap-1">
                    {(["cash", "ota_collect", "bank_transfer"] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setExtPaymentMethod(m)}
                        className="rounded-full px-2.5 py-1 text-[11px] font-semibold border"
                        style={{
                          borderColor: extPaymentMethod === m ? "var(--accent)" : "var(--line-strong)",
                          background: extPaymentMethod === m ? "var(--accent-soft)" : "var(--surface)",
                          color: extPaymentMethod === m ? "var(--accent)" : "var(--ink-secondary)",
                        }}
                      >
                        {PAYMENT_LABELS[m]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={working}
                  onClick={saveCheckout}
                  className="text-[12px] font-semibold"
                  style={{ color: "var(--accent)" }}
                >
                  {working ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutDraft(stay.expectedCheckoutDate ?? "");
                    setExtAmount("");
                    setExtPaymentMethod("cash");
                    setEditingCheckout(false);
                  }}
                  className="text-[12px] font-semibold text-inkMuted"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {stay.extensions.length > 0 && (
            <div className="flex flex-col gap-0.5 mt-1">
              {stay.extensions.map((e) => (
                <div key={e.id} className="text-[11px] text-inkMuted">
                  Extended{e.newExpectedCheckoutDate ? ` to ${fmtShortDate(e.newExpectedCheckoutDate)}` : ""}
                  {e.nights ? ` · +${e.nights} night${e.nights > 1 ? "s" : ""}` : ""}
                  {e.amountThb != null && (
                    <>
                      {" "}
                      · ฿{e.amountThb.toLocaleString()} · {e.paymentMethod ? PAYMENT_LABELS[e.paymentMethod] : "—"}
                    </>
                  )}
                  {" — "}
                  {e.recordedByName} · {fmtDateBKK(e.createdAt)}
                </div>
              ))}
            </div>
          )}

          {stay.checkedOutAt && (
            <div className="text-[11px] text-inkMuted">
              Out: {stay.checkedOutEmployeeName} · {fmtDateBKK(stay.checkedOutAt)} {fmtTimeBKK(stay.checkedOutAt)}
            </div>
          )}

          {!editingNote && stay.notes && (
            <div
              className="text-[11.5px] rounded-[8px] px-2.5 py-1.5 mt-2"
              style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
            >
              <span className="font-semibold">Note: </span>
              {stay.notes}
              {stay.notesUpdatedByName && <span className="opacity-70"> — {stay.notesUpdatedByName}</span>}
            </div>
          )}

          {editingNote && (
            <div className="mt-2 flex flex-col gap-1.5">
              <textarea
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="e.g. has a dog, requested extra towel, late arrival ~11pm"
                className="w-full rounded-[8px] border px-2.5 py-1.5 text-[12.5px] outline-none focus:border-accent"
                style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
              />
              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={working}
                  onClick={saveNote}
                  className="text-[12px] font-semibold"
                  style={{ color: "var(--accent)" }}
                >
                  {working ? "Saving…" : "Save note"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNoteDraft(stay.notes ?? "");
                    setEditingNote(false);
                  }}
                  className="text-[12px] font-semibold text-inkMuted"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
            {stay.passportPhotoUrls.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => openPhoto("passport", i)}
                className="text-[12px] font-semibold"
                style={{ color: "var(--accent)" }}
              >
                {stay.passportPhotoUrls.length > 1 ? `Passport photo ${i + 1}` : "Passport photo"}
              </button>
            ))}
            {stay.roomKeyPhotoUrl && (
              <button type="button" onClick={() => openPhoto("key")} className="text-[12px] font-semibold" style={{ color: "var(--accent)" }}>
                Room key photo
              </button>
            )}
            {/* Guests checked in on the PMS reach the log with no photos: take them here. */}
            {stay.passportPhotoUrls.length === 0 && (
              <label className="text-[12px] font-semibold cursor-pointer" style={{ color: "var(--warning)" }}>
                {working ? "Uploading…" : "+ Add passport photo"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={working}
                  className="hidden"
                  onChange={(e) => addPhotos("passport_photos", e.target.files)}
                />
              </label>
            )}
            {!stay.roomKeyPhotoUrl && (
              <label className="text-[12px] font-semibold cursor-pointer" style={{ color: "var(--warning)" }}>
                {working ? "Uploading…" : "+ Add room key photo"}
                <input
                  type="file"
                  accept="image/*"
                  disabled={working}
                  className="hidden"
                  onChange={(e) => addPhotos("room_key_photo", e.target.files)}
                />
              </label>
            )}
            {!editingNote && (
              <button
                type="button"
                onClick={() => setEditingNote(true)}
                className="text-[12px] font-semibold"
                style={{ color: "var(--ink-secondary)" }}
              >
                {stay.notes ? "Edit note" : "Add note"}
              </button>
            )}
            {!stay.checkedOutAt && (
              <button
                type="button"
                disabled={working}
                onClick={cancelBooking}
                className="text-[12px] font-semibold ml-auto"
                style={{ color: "var(--critical)" }}
              >
                {working ? "…" : "Cancel booking"}
              </button>
            )}
            {showCheckout && !stay.checkedOutAt && (
              <button
                type="button"
                disabled={working}
                onClick={undoCheckIn}
                className="text-[12px] font-semibold"
                style={{ color: "var(--ink-secondary)" }}
              >
                {working ? "…" : "Undo check-in"}
              </button>
            )}
            {showCheckout && !stay.checkedOutAt && (
              <button
                type="button"
                disabled={working}
                onClick={checkOut}
                className="text-[12px] font-semibold"
                style={{ color: "var(--accent)" }}
              >
                {working ? "…" : "Check out"}
              </button>
            )}
            {/* a PMS-linked guest still in house is removed with Cancel booking (which cancels it in the PMS too) */}
            {showDelete && !(stay.pmsRef && !stay.checkedOutAt) && (
              <button
                type="button"
                disabled={working}
                onClick={remove}
                className="text-[12px] font-semibold ml-auto"
                style={{ color: "var(--critical)" }}
              >
                {working ? "…" : "Delete"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
