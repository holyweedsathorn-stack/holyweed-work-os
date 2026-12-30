/**
 * Each hostel's room inventory, keyed by its PMS property ("sathorn", "s22").
 * Holy Hostel Sathorn: private rooms 202, 302, 402, 501, and two dorms,
 * 201 (8 beds) and 401 (6 beds). Holy Hostel Sukhumvit 22: private rooms 301
 * and 302, and two 4-bed dorms, 401 and 402 (as set up in the PMS). Kept in one place
 * so the check-in form's dropdown and the server-side validation in
 * checkInGuest() can never disagree about which rooms exist, which are
 * dorms, or how many beds a dorm has.
 */

export type HostelRoomType = "private" | "dorm";

export type HostelRoom = {
  number: string;
  type: HostelRoomType;
  beds?: number; // only set for a dorm
};

export type HostelProp = "sathorn" | "s22";

export const HOSTEL_ROOMS_BY_PROP: Record<HostelProp, HostelRoom[]> = {
  sathorn: [
    { number: "201", type: "dorm", beds: 8 },
    { number: "202", type: "private" },
    { number: "302", type: "private" },
    { number: "401", type: "dorm", beds: 6 },
    { number: "402", type: "private" },
    { number: "501", type: "private" },
  ],
  s22: [
    { number: "301", type: "private" },
    { number: "302", type: "private" },
    { number: "401", type: "dorm", beds: 4 },
    { number: "402", type: "dorm", beds: 4 },
  ],
};

/** Holy Hostel Sathorn's rooms (the hostel dashboard's fallback when the PMS can't be read). */
export const HOSTEL_ROOMS: HostelRoom[] = HOSTEL_ROOMS_BY_PROP.sathorn;

/** Which hostel a shop branch runs: Sukhumvit 22's hostel for the Sukhumvit branch, else Sathorn's. */
export function propForBranchSlug(slug: string | null | undefined): HostelProp {
  return slug === "sukhumvit" ? "s22" : "sathorn";
}

export function hostelRoomsFor(prop: HostelProp = "sathorn"): HostelRoom[] {
  return HOSTEL_ROOMS_BY_PROP[prop] ?? HOSTEL_ROOMS_BY_PROP.sathorn;
}

export function findHostelRoom(roomNumber: string, prop: HostelProp = "sathorn"): HostelRoom | undefined {
  return hostelRoomsFor(prop).find((r) => r.number === roomNumber);
}

// PMS channel key -> hostel log booking source / payment method
const SOURCE_BY_CHANNEL: Record<string, "booking_com" | "agoda" | "airbnb" | "hostelworld" | "expedia" | "trip_com" | "direct"> = {
  booking: "booking_com",
  agoda: "agoda",
  airbnb: "airbnb",
  hostelworld: "hostelworld",
  expedia: "expedia",
  tripcom: "trip_com",
  walkin: "direct",
  direct: "direct",
};
const OTA_CHANNELS = new Set(["booking", "agoda", "airbnb", "hostelworld", "expedia", "tripcom"]);

/** The hostel log's booking source for a PMS channel ("" when the booking has none). */
export function sourceForPmsChannel(channel: string) {
  return SOURCE_BY_CHANNEL[channel] ?? (channel ? ("other" as const) : ("" as const));
}

/** How a PMS booking is paid, as the hostel log records it: the booking site for OTA channels, else cash. */
export function paymentForPmsChannel(channel: string): "ota_collect" | "cash" {
  return OTA_CHANNELS.has(channel) ? "ota_collect" : "cash";
}

/*
 * A stay's bed_number holds every bed it has, in a dorm with one bed per guest: "3" or "3, 4, 5".
 * "?" stands for a guest whose bed the PMS hasn't given yet (it couldn't be reached at check-in);
 * the next sync fills those in.
 */
export const bedListText = (firstBed: string, guests: number) => [firstBed, ...Array(Math.max(0, guests - 1)).fill("?")].join(", ");
export const bedsOnStay = (bedNumber: string | null | undefined) => (bedNumber ? bedNumber.split(",").map((b) => b.trim()).filter(Boolean) : []);
/** "Bed 3" / "Beds 3, 4, 5". */
export const bedText = (bedNumber: string | null | undefined) => `${bedsOnStay(bedNumber).length > 1 ? "Beds" : "Bed"} ${bedNumber || "—"}`;

/** Like roomForPmsUnit, for a whole booking: bedNumber lists every bed it holds. */
export function roomForPmsBooking(
  b: { unit: { group: string; name: string }; beds?: { group: string; name: string }[] },
  prop: HostelProp = "sathorn"
): { room: HostelRoom | null; roomNumber: string; bedNumber: string } {
  const first = roomForPmsUnit(b.unit, prop);
  if (first.room?.type !== "dorm" || !b.beds || b.beds.length < 2) return first;
  const beds = b.beds.map((x) => roomForPmsUnit(x, prop)).filter((r) => r.roomNumber === first.roomNumber && r.bedNumber);
  return { ...first, bedNumber: beds.map((r) => r.bedNumber).join(", ") || first.bedNumber };
}

/**
 * Match a PMS unit ("Room 202", or "Dorm 201 · Bed 3") to this room list by
 * its room number (and bed number for a dorm bed). No match gives an empty
 * roomNumber; a dorm bed number outside the dorm's beds gives an empty
 * bedNumber.
 */
export function roomForPmsUnit(
  unit: { group: string; name: string },
  prop: HostelProp = "sathorn"
): { room: HostelRoom | null; roomNumber: string; bedNumber: string } {
  const text = `${unit.group} ${unit.name}`;
  const room = hostelRoomsFor(prop).find((r) => new RegExp(`(^|\\D)${r.number}(\\D|$)`).test(text));
  if (!room) return { room: null, roomNumber: "", bedNumber: "" };
  if (room.type !== "dorm") return { room, roomNumber: room.number, bedNumber: "" };
  const bed = Number(unit.name.match(/bed\s*(\d+)/i)?.[1] ?? unit.name.match(/^\D*(\d{1,2})\D*$/)?.[1]);
  return { room, roomNumber: room.number, bedNumber: bed >= 1 && bed <= (room.beds ?? 0) ? String(bed) : "" };
}
