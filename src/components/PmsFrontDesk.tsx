"use client";

import { useCallback, useEffect, useState } from "react";
import { checkOutGuest, checkOutPmsBooking, listPmsFrontDesk, undoGuestCheckIn, type PmsAwareResult, type PmsFrontDeskView } from "@/app/clock/hostel-actions";
import { requestLineShare } from "@/components/ShareToLine";
import { leavingEarlyText } from "@/components/HostelStayRow";
import { HostelCheckinForm, type CheckinPrefill } from "@/components/HostelCheckinForm";
import { paymentForPmsChannel, roomForPmsUnit, sourceForPmsChannel, type HostelProp } from "@/lib/hostel-rooms";
import type { PmsBooking } from "@/lib/pms";
import { fmtDate } from "@/lib/dates";

const REFRESH_MS = 60_000;

function toPrefill(b: PmsBooking, prop: HostelProp): CheckinPrefill {
  const { roomNumber, bedNumber } = roomForPmsUnit(b.unit, prop); // no match: staff choose the room
  return {
    pmsBookingId: b.id,
    pmsRef: b.ref,
    unitLabel: b.unit.label,
    guestName: b.guestName,
    roomNumber,
    bedNumber,
    guests: Math.max(1, b.bedsNeeded ?? b.guests),
    checkInDate: b.checkIn,
    expectedCheckoutDate: b.checkOut,
    bookingSource: sourceForPmsChannel(b.channel),
    paymentMethod: paymentForPmsChannel(b.channel),
  };
}

function fmtDay(d: string) {
  return fmtDate(d);
}

/**
 * Hostel section of the clock screen: bookings due to check in today and
 * guests due to check out (today, or overdue), straight from the Holy Hostel
 * PMS (no late arrivals from earlier days). Check out goes through the hostel
 * log entry when there is one, otherwise straight to the PMS. Tapping Check in opens the usual
 * check-in form filled in from the booking; submitting it also marks the
 * booking checked in on the PMS. Without the PMS link set up, this is just
 * the plain check-in form, same as before.
 */
export function PmsFrontDesk() {
  const [view, setView] = useState<PmsFrontDeskView | null>(null);
  const [prefill, setPrefill] = useState<CheckinPrefill | null>(null);
  const [busyOut, setBusyOut] = useState<string | null>(null);
  const [outError, setOutError] = useState<string | null>(null);

  const load = useCallback(() => {
    listPmsFrontDesk()
      .then(setView)
      .catch(() => setView({ ok: false, code: "unreachable", error: "Couldn't reach the PMS." }));
  }, []);

  useEffect(() => {
    load();
    // Skip the refresh while the phone screen is off or the app is in the
    // background; it catches up on focus.
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  const prop: HostelProp = view?.prop ?? "sathorn";
  const form = (
    <HostelCheckinForm
      key={`${prop}-${prefill?.pmsBookingId ?? "manual"}`}
      prop={prop}
      prefill={prefill}
      onDone={() => {
        setPrefill(null);
        load();
      }}
      onCancel={() => setPrefill(null)}
    />
  );

  if (view && !view.ok && view.code === "not_configured") return form;

  // Arrivals: only bookings due to arrive today (no late arrivals from earlier days).
  const arrivals = view?.ok ? view.arrivals.filter((b) => !b.late) : [];
  // Departures: in-house guests whose check-out day is today or already passed.
  const departures = view?.ok
    ? view.inHouse.filter((b) => b.dueOut).sort((a, b) => a.checkOut.localeCompare(b.checkOut) || (a.guestName || "").localeCompare(b.guestName || ""))
    : [];

  async function undoIn(b: (typeof departures)[number]) {
    const name = b.guestName || b.unit.label;
    if (
      !confirm(
        `Undo check-in for ${name}?\n\nThe guest goes back to "not checked in" in the PMS and shows under Arriving again.${b.stayId ? " Their hostel log entry is removed, with its photos." : ""} Payments are not changed.`
      )
    )
      return;
    setBusyOut(b.id);
    setOutError(null);
    try {
      const res = await undoGuestCheckIn(b.stayId ? { stayId: b.stayId } : { bookingId: b.id });
      if (!res.ok) setOutError(res.error);
      load();
    } finally {
      setBusyOut(null);
    }
  }

  async function checkOut(b: (typeof departures)[number]) {
    const name = b.guestName || b.unit.label;
    if (!confirm(`Check out ${name}?`)) return;
    setBusyOut(b.id);
    setOutError(null);
    try {
      const run = (opts: { allowBalance?: boolean; allowEarly?: boolean }): Promise<PmsAwareResult> =>
        b.stayId ? checkOutGuest(b.stayId, opts) : checkOutPmsBooking(b.id, opts);
      let res = await run({});
      // due today, but extended in the PMS since this list loaded
      const allowEarly = !res.ok && !!res.leavingEarly;
      if (allowEarly) {
        if (!confirm(leavingEarlyText(name, !res.ok ? res.error : ""))) return;
        res = await run({ allowEarly });
      }
      if (!res.ok && res.balanceDue != null) {
        const owed = `฿${res.balanceDue.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
        if (!confirm(`${name} still owes ${owed} in the PMS.\n\nTake payment first, or check out anyway and leave the balance open?`)) return;
        res = await run({ allowEarly, allowBalance: true });
      }
      if (!res.ok) {
        setOutError(res.error);
        return;
      }
      if (res.warning) setOutError(res.warning);
      if (res.shareText) requestLineShare({ files: [], text: res.shareText, title: "Checked out ✅ Now send it to the LINE report group." });
      load();
    } finally {
      setBusyOut(null);
    }
  }

  return (
    <>
      <div className="card">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="font-display text-[15px] font-semibold">Today in the PMS</h2>
          {view?.ok && (
            <span className="text-[12px] text-inkMuted">
              {arrivals.length} to arrive · {departures.length} to check out
            </span>
          )}
        </div>

        {view === null && <p className="text-[13px] text-inkMuted m-0">Loading…</p>}

        {view && !view.ok && (
          <div
            className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium flex items-center gap-2"
            style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
          >
            <span className="flex-1">{view.error} You can still check guests in by hand below.</span>
            <button type="button" onClick={load} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}

        {view?.ok && (
          <div className="flex flex-col gap-3">
            <div>
              <div className="text-[12px] font-semibold text-inkMuted mb-2">Arriving</div>
              {arrivals.length === 0 ? (
                <p className="text-[13px] text-inkMuted m-0">No arrivals left today.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {arrivals.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-[11px] p-3 flex items-center gap-3"
                      style={{ border: "1px solid var(--line-strong)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-semibold truncate">
                          {b.guestName || "Guest"}
                          {b.guests > 1 ? <span className="text-inkMuted font-normal"> · {b.guests} guests</span> : null}
                        </div>
                        <div className="text-[11.5px] text-inkMuted">
                          {b.unit.label} · {fmtDay(b.checkIn)} → {fmtDay(b.checkOut)} · {b.channelLabel || "—"} · #{b.ref}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPrefill(toPrefill(b, prop))}
                        disabled={prefill?.pmsBookingId === b.id}
                        className="rounded-[10px] px-4 text-[13px] font-bold text-white disabled:opacity-60 flex-none"
                        style={{ background: "var(--accent)", minHeight: 44 }}
                      >
                        Check in
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="text-[12px] font-semibold text-inkMuted mb-2">Checking out</div>
              {outError && (
                <div
                  className="rounded-[9px] px-3 py-2 mb-2 text-[12.5px] font-medium"
                  style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
                >
                  {outError}
                </div>
              )}
              {departures.length === 0 ? (
                <p className="text-[13px] text-inkMuted m-0">No check-outs left today.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {departures.map((b) => {
                    const overdue = view.ok && b.checkOut < view.date;
                    return (
                      <div
                        key={b.id}
                        className="rounded-[11px] p-3 flex items-center gap-3"
                        style={{ border: "1px solid var(--line-strong)" }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-semibold truncate">
                            {b.guestName || "Guest"}
                            {b.guests > 1 ? <span className="text-inkMuted font-normal"> · {b.guests} guests</span> : null}
                          </div>
                          <div className="text-[11.5px] text-inkMuted">
                            {b.unit.label} · {fmtDay(b.checkIn)} → {fmtDay(b.checkOut)} · {b.channelLabel || "—"} · #{b.ref}
                          </div>
                          {(overdue || b.balance > 0) && (
                            <div className="text-[11.5px] font-semibold mt-0.5" style={{ color: "var(--critical)" }}>
                              {overdue ? `Was due out ${fmtDay(b.checkOut)}` : ""}
                              {overdue && b.balance > 0 ? " · " : ""}
                              {b.balance > 0 ? `Owes ฿${b.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : ""}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => undoIn(b)}
                          disabled={busyOut !== null}
                          className="rounded-[10px] px-3 text-[12px] font-semibold disabled:opacity-60 flex-none"
                          style={{ color: "var(--ink-secondary)", minHeight: 44 }}
                        >
                          Undo check-in
                        </button>
                        <button
                          type="button"
                          onClick={() => checkOut(b)}
                          disabled={busyOut !== null}
                          className="rounded-[10px] px-4 text-[13px] font-bold disabled:opacity-60 flex-none"
                          style={{ border: "1.5px solid var(--accent)", color: "var(--accent)", minHeight: 44 }}
                        >
                          {busyOut === b.id ? "…" : "Check out"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {form}
    </>
  );
}
