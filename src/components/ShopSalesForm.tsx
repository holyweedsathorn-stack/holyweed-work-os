"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordShopSales, type ShopSalesEntry } from "@/app/clock/shop-sales-actions";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { SHOP_SALES_DAY_ROLLOVER_HOUR, SHOP_SALES_MAX_DAYS_BACK, SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 };
const inputClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5";

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fmtDay(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

const baht = (n: number) => `฿${Math.round(n).toLocaleString("en-US")}`;

function Amount({ name, label, hint }: { name: string; label: string; hint?: string }) {
  return (
    <label className="text-[12px] font-semibold text-inkSecondary block">
      {label}
      <input name={name} type="text" inputMode="decimal" placeholder="฿0" className={inputClass} style={inputStyle} />
      {hint && <span className="block text-[11.5px] font-normal text-inkMuted mt-1">{hint}</span>}
    </label>
  );
}

/**
 * End-of-day sales for the shop the person is clocked in at. They copy the
 * four totals off Silom's end-of-day report, count the drawer, and photograph
 * the report. Below the form: the last week, so a missed day stands out to
 * whoever is on next.
 */
export function ShopSalesForm({
  branchName,
  today,
  bangkokHour,
  recent,
}: {
  branchName: string;
  today: string;
  bangkokHour: number;
  recent: ShopSalesEntry[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [working, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [cashPhoto, setCashPhoto] = useState<File | null>(null);
  const [cashPreview, setCashPreview] = useState<string | null>(null);

  function pickCashPhoto(f: File | undefined) {
    if (!f) return;
    setCashPhoto(f);
    setCashPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(f);
    });
  }

  const defaultDate = bangkokHour < SHOP_SALES_DAY_ROLLOVER_HOUR ? addDays(today, -1) : today;
  const logged = new Map(recent.map((r) => [r.saleDate, r]));
  const days = Array.from({ length: SHOP_SALES_MAX_DAYS_BACK }, (_, i) => addDays(defaultDate, -i));
  const [open, setOpen] = useState(!logged.has(defaultDate));

  function submit(formData: FormData) {
    setError(null);
    setSaved(null);
    if (!cashPhoto) {
      setError("Take or upload a photo of the counted cash.");
      return;
    }
    start(async () => {
      const smallCash = await shrinkPhoto(cashPhoto);
      formData.set("cash_photo", smallCash ? new File([smallCash], "cash.jpg", { type: "image/jpeg" }) : cashPhoto);
      const original = formData.get("report_photo");
      if (original instanceof File && original.size > 0) {
        const small = await shrinkPhoto(original);
        if (small) formData.set("report_photo", new File([small], "report.jpg", { type: "image/jpeg" }));
      }
      const res = await recordShopSales(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      formRef.current?.reset();
      setPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setCashPhoto(null);
      setCashPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setSaved(`Saved ${fmtDay(String(formData.get("sale_date")))} for ${res.branchName}.`);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <h2 className="font-display text-[15px] font-semibold">End-of-day sales</h2>
        <span className="text-[12px] text-inkMuted">{branchName}</span>
      </div>

      {saved && !open && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium mt-2" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
          {saved}
        </div>
      )}

      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="text-[12.5px] font-semibold mt-2" style={{ color: "var(--accent)" }}>
          Log or correct a day
        </button>
      )}

      {open && (
        <form ref={formRef} action={submit} className="flex flex-col gap-3 mt-2">
          <p className="text-[12.5px] text-inkMuted m-0">
            Copy the totals from Silom&apos;s end-of-day report, then count the cash in the drawer.
          </p>

          {error && (
            <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
              {error}
            </div>
          )}

          <label className="text-[12px] font-semibold text-inkSecondary block">
            Date
            <input
              name="sale_date"
              type="date"
              defaultValue={defaultDate}
              min={addDays(today, -SHOP_SALES_MAX_DAYS_BACK)}
              max={today}
              className={inputClass}
              style={inputStyle}
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <Amount name="cash" label="Cash (Silom)" />
            <Amount name="card" label="Card (Silom)" />
            <Amount name="promptpay" label="PromptPay (Silom)" />
            <Amount name="delivery" label="Delivery (Silom)" />
          </div>

          <Amount
            name="cash_counted"
            label="Cash counted in the drawer"
            hint="Count all the cash, then take out the starting float."
          />

          <div className="text-[12px] font-semibold text-inkSecondary">
            Photo of the counted cash
            <div className="flex gap-2 mt-1.5">
              <label className="flex-1 text-center cursor-pointer rounded-[9px] border px-3 py-2.5 text-[13.5px] font-semibold" style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}>
                📷 Take photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    pickCashPhoto(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              <label className="flex-1 text-center cursor-pointer rounded-[9px] border px-3 py-2.5 text-[13.5px] font-semibold" style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}>
                🖼️ Upload photo
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    pickCashPhoto(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <span className="block text-[11.5px] font-normal text-inkMuted mt-1">
              {cashPhoto ? "Photo added. Tap again to change it." : "Required: spread the counted notes so they can be read."}
            </span>
          </div>
          {cashPreview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cashPreview} alt="Counted cash" className="rounded-[9px] max-h-56 object-contain self-start" />
          )}

          <label className="text-[12px] font-semibold text-inkSecondary block">
            Photo of the Silom end-of-day report
            <input
              name="report_photo"
              type="file"
              accept="image/*"
              capture="environment"
              required
              onChange={(e) => {
                const f = e.target.files?.[0];
                setPreview((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return f ? URL.createObjectURL(f) : null;
                });
              }}
              className="w-full rounded-[9px] border px-3 py-2 text-[14px] mt-1.5"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            />
          </label>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Silom report" className="rounded-[9px] max-h-56 object-contain self-start" />
          )}

          <label className="text-[12px] font-semibold text-inkSecondary block">
            Note (optional)
            <input name="notes" type="text" placeholder="Card machine down 21:00–22:00" className={inputClass} style={inputStyle} />
          </label>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={working}
              className="flex-1 rounded-[11px] text-[15px] font-bold text-white disabled:opacity-60"
              style={{ background: "var(--accent)", minHeight: 50 }}
            >
              {working ? "Saving…" : "Save sales"}
            </button>
            {recent.length > 0 && (
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-[11px] border px-5 text-[14px] font-semibold text-inkSecondary"
                style={{ borderColor: "var(--line-strong)", minHeight: 50 }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      <div className="mt-3 pt-2.5" style={{ borderTop: "1px solid var(--line)" }}>
        {days.map((d) => {
          const r = logged.get(d);
          const short = r && r.cashDiff < -SHOP_SALES_TOLERANCE;
          const over = r && r.cashDiff > SHOP_SALES_TOLERANCE;
          return (
            <div key={d} className="flex items-center justify-between gap-2 py-1 text-[12.5px]">
              <span className="text-inkSecondary">
                {fmtDay(d)}
                {r && <span className="text-inkMuted"> · {r.recordedByName}</span>}
              </span>
              {r ? (
                <span className="flex items-center gap-2">
                  {(short || over) && (
                    <span className="chip" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
                      Cash {short ? "short" : "over"} {baht(Math.abs(r.cashDiff))}
                    </span>
                  )}
                  <span className="font-semibold">{baht(r.total)}</span>
                </span>
              ) : (
                <span style={{ color: "var(--critical)" }}>Not logged</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
