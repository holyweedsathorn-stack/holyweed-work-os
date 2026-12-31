"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordBistroSales } from "@/app/clock/bistro-sales-actions";
import { DateInput } from "@/components/DateInput";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { saveErrorText } from "@/lib/app-version";
import { BISTRO_SALES_MAX_PHOTOS } from "@/lib/shop-sales";

type Picked = { file: File; url: string };

function bangkokToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="text-[12px] font-semibold text-inkSecondary block">
      {label}
      <input
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="฿0"
        className="w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5"
        style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 }}
      />
    </label>
  );
}

/**
 * End-of-day Bistro sales entry: cash, card, PromptPay, Grab, LINE MAN, kept as
 * separate fields because they land in completely different places --
 * PromptPay hits the SAME bank account as the Sathorn dispensary (see the
 * reconciliation page), while Grab/LINE MAN are paid out separately by
 * those platforms and never touch this account at all. One row per date;
 * re-submitting the same date replaces it rather than adding a duplicate.
 */
export function BistroSalesForm() {
  const router = useRouter();
  const [working, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [saleDate, setSaleDate] = useState(bangkokToday());
  const [cash, setCash] = useState("");
  const [card, setCard] = useState("");
  const [promptpay, setPromptpay] = useState("");
  const [grab, setGrab] = useState("");
  const [lineMan, setLineMan] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<Picked[]>([]);

  function addPhotos(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const room = BISTRO_SALES_MAX_PHOTOS - photos.length;
    setError(files.length > room ? `Up to ${BISTRO_SALES_MAX_PHOTOS} photos. The extra ones weren't added.` : null);
    setPhotos([...photos, ...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }

  function removePhoto(url: string) {
    URL.revokeObjectURL(url);
    setPhotos((prev) => prev.filter((p) => p.url !== url));
  }

  function reset() {
    setSaleDate(bangkokToday());
    setCash("");
    setCard("");
    setPromptpay("");
    setGrab("");
    setLineMan("");
    setNotes("");
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
  }

  function submit() {
    setError(null);
    const n = (s: string) => (s.trim() ? Number(s) : 0);
    const cashN = n(cash);
    const cardN = n(card);
    const promptpayN = n(promptpay);
    const grabN = n(grab);
    const lineManN = n(lineMan);
    if (![cashN, cardN, promptpayN, grabN, lineManN].every((v) => Number.isFinite(v))) {
      setError("Something about those amounts didn't add up.");
      return;
    }
    start(async () => {
      let form: FormData | null = null;
      if (photos.length) {
        form = new FormData();
        for (const p of photos) {
          const small = await shrinkPhoto(p.file);
          form.append("photo", small ? new File([small], "photo.jpg", { type: "image/jpeg" }) : p.file);
        }
      }
      const res = await recordBistroSales({
        saleDate,
        cash: cashN,
        card: cardN,
        promptpay: promptpayN,
        grab: grabN,
        lineMan: lineManN,
        notes,
        photos: form,
      }).catch((e) => ({ ok: false as const, error: saveErrorText(e, "That didn't send. Check your connection and try again.") }));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      reset();
      setSent(true);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="font-display text-[15px] font-semibold">Bistro end-of-day sales</h2>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setSent(false);
            }}
            className="text-[12.5px] font-semibold"
            style={{ color: "var(--accent)" }}
          >
            Log sales
          </button>
        )}
      </div>

      {sent && !open && (
        <div
          className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium"
          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
        >
          Logged — see it in the list below.
        </div>
      )}

      {error && (
        <div
          className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium mb-3"
          style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
        >
          {error}
        </div>
      )}

      {open && (
        <div className="flex flex-col gap-3">
          <label className="text-[12px] font-semibold text-inkSecondary block">
            Date
            <DateInput
              value={saleDate}
              onChange={setSaleDate}
              max={bangkokToday()}
              className="w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 }}
            />
          </label>

          <div className="grid gap-3 grid-cols-2">
            <NumberField label="Cash" value={cash} onChange={setCash} />
            <NumberField label="Card" value={card} onChange={setCard} />
            <NumberField label="PromptPay" value={promptpay} onChange={setPromptpay} />
            <NumberField label="Grab" value={grab} onChange={setGrab} />
            <NumberField label="LINE MAN" value={lineMan} onChange={setLineMan} />
          </div>

          <label className="text-[12px] font-semibold text-inkSecondary block">
            Anything worth noting? (optional)
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="e.g. slow night, event downstairs"
              className="w-full rounded-[9px] border px-3 py-2 text-[14px] outline-none focus:border-accent mt-1.5"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            />
          </label>

          <div className="text-[12px] font-semibold text-inkSecondary">
            Photos (optional)
            {photos.length < BISTRO_SALES_MAX_PHOTOS && (
              <div className="flex gap-2 mt-1.5">
                <label
                  className="flex-1 text-center cursor-pointer rounded-[9px] border px-3 py-2.5 text-[13.5px] font-semibold"
                  style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
                >
                  📷 Take photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      addPhotos(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
                <label
                  className="flex-1 text-center cursor-pointer rounded-[9px] border px-3 py-2.5 text-[13.5px] font-semibold"
                  style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
                >
                  🖼️ Upload photo
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      addPhotos(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            )}
            <span className="block text-[11.5px] font-normal text-inkMuted mt-1">
              Up to {BISTRO_SALES_MAX_PHOTOS}: sales report, counted cash, Grab or LINE MAN screen. If this day already has
              photos, new ones replace them.
            </span>
            {photos.length > 0 && (
              <div className="flex gap-2 flex-wrap mt-2">
                {photos.map((p, i) => (
                  <div key={p.url} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={`Photo ${i + 1}`} className="w-20 h-20 rounded-[9px] object-cover" />
                    <button
                      type="button"
                      onClick={() => removePhoto(p.url)}
                      disabled={working}
                      aria-label={`Remove photo ${i + 1}`}
                      className="absolute -top-2 -right-2 w-7 h-7 rounded-full text-[13px] font-bold text-white"
                      style={{ background: "var(--ink)" }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={working}
              className="flex-1 rounded-[11px] text-[15px] font-bold text-white disabled:opacity-60"
              style={{ background: "var(--accent)", minHeight: 50 }}
            >
              {working ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
              className="rounded-[11px] border px-5 text-[14px] font-semibold text-inkSecondary"
              style={{ borderColor: "var(--line-strong)", minHeight: 50 }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {!open && !sent && (
        <p className="text-[13px] text-inkMuted m-0">
          Cash, card, PromptPay, Grab and LINE MAN totals for the day — PromptPay
          feeds straight into the bank reconciliation.
        </p>
      )}
    </div>
  );
}
