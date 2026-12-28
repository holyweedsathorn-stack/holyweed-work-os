"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { getLineReport, recordShopSales, type ShopSalesEntry, type LinePhoto } from "@/app/clock/shop-sales-actions";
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

type Picked = { file: File; url: string } | null;

function pick(prev: Picked, f: File | undefined): Picked {
  if (!f) return prev;
  if (prev) URL.revokeObjectURL(prev.url);
  return { file: f, url: URL.createObjectURL(f) };
}

function clearPicked(prev: Picked): Picked {
  if (prev) URL.revokeObjectURL(prev.url);
  return null;
}

const pickButton = "flex-1 text-center cursor-pointer rounded-[9px] border px-3 py-2.5 text-[13.5px] font-semibold";
const pickStyle = { borderColor: "var(--line-strong)", background: "var(--surface)" };

/** A required photo: take one with the camera or upload one from the phone, with a preview. */
function PhotoPicker({
  label,
  hint,
  picked,
  onPick,
}: {
  label: string;
  hint: string;
  picked: Picked;
  onPick: (f: File | undefined) => void;
}) {
  return (
    <div className="text-[12px] font-semibold text-inkSecondary">
      {label}
      <div className="flex gap-2 mt-1.5">
        <label className={pickButton} style={pickStyle}>
          📷 Take photo
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              onPick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <label className={pickButton} style={pickStyle}>
          🖼️ Upload photo
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              onPick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <span className="block text-[11.5px] font-normal text-inkMuted mt-1">
        {picked ? "✓ Photo added. Tap a button again to change it." : `Required. ${hint}`}
      </span>
      {picked && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picked.url} alt={label} className="rounded-[9px] max-h-56 object-contain mt-2" />
      )}
    </div>
  );
}

function Amount({ name, label, hint }: { name: string; label: string; hint?: React.ReactNode }) {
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
  const [cashPhoto, setCashPhoto] = useState<Picked>(null);
  const [reportPhoto, setReportPhoto] = useState<Picked>(null);

  const defaultDate = bangkokHour < SHOP_SALES_DAY_ROLLOVER_HOUR ? addDays(today, -1) : today;
  const logged = new Map(recent.map((r) => [r.saleDate, r]));
  const days = Array.from({ length: SHOP_SALES_MAX_DAYS_BACK }, (_, i) => addDays(defaultDate, -i));
  const [open, setOpen] = useState(!logged.has(defaultDate));
  const [report, setReport] = useState<{ date: string; text: string; photos: LinePhoto[] } | null>(null);
  // The photos, downloaded ahead so the phone's share sheet opens straight from the tap.
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photosSent, setPhotosSent] = useState(false);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [reportErr, setReportErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function showReport(date: string) {
    setReportErr(null);
    setCopied(false);
    setPhotoFiles([]);
    setPhotosSent(false);
    const r = await getLineReport(date);
    if (!r.ok) {
      setReportErr(r.error);
      return;
    }
    setReport({ date, text: r.text, photos: r.photos });
    setPhotosLoading(true);
    const files = await Promise.all(
      r.photos.map(async (p) => {
        try {
          const blob = await (await fetch(p.url)).blob();
          return new File([blob], p.name, { type: blob.type || "image/jpeg" });
        } catch {
          return null;
        }
      })
    );
    setPhotoFiles(files.filter((f): f is File => !!f));
    setPhotosLoading(false);
  }

  const canSharePhotos =
    photoFiles.length > 0 && typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files: photoFiles });

  async function sharePhotos() {
    setReportErr(null);
    try {
      await navigator.share({ files: photoFiles });
      setPhotosSent(true);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setReportErr("Couldn't open sharing. Press and hold each photo to save it, then send it in LINE.");
    }
  }
  // Live figures while typing, for the summary above the photos.
  const [vals, setVals] = useState<Record<string, string>>({});
  const num = (k: string) => {
    const v = Number((vals[k] ?? "").replace(/[,\s฿]/g, ""));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const silomTotal = num("cash") + num("card") + num("promptpay") + num("delivery") + num("hostel_ota");
  const has = (k: string) => (vals[k] ?? "").trim() !== "";
  const walkinTotal = num("hostel_walkin_cash") + num("hostel_walkin_card") + num("hostel_walkin_promptpay");
  const drawerDiff = num("cash_counted") - num("cash");
  const coins = num("cash_counted") - num("cash_in_bag");
  // The bag is short by about the walk-in cash: it was probably taken off by mistake.
  const walkinCash = num("hostel_walkin_cash");
  const walkinLeftOut = walkinCash > 0 && has("cash_in_bag") && coins >= walkinCash && coins - walkinCash <= SHOP_SALES_TOLERANCE;

  function submit(formData: FormData) {
    setError(null);
    setSaved(null);
    if (!cashPhoto) {
      setError("Take or upload a photo of the counted cash.");
      return;
    }
    if (!reportPhoto) {
      setError("Take or upload a photo of the Silom end-of-day report.");
      return;
    }
    start(async () => {
      const [smallCash, smallReport] = await Promise.all([shrinkPhoto(cashPhoto.file), shrinkPhoto(reportPhoto.file)]);
      formData.set("cash_photo", smallCash ? new File([smallCash], "cash.jpg", { type: "image/jpeg" }) : cashPhoto.file);
      formData.set("report_photo", smallReport ? new File([smallReport], "report.jpg", { type: "image/jpeg" }) : reportPhoto.file);
      const res = await recordShopSales(formData);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      formRef.current?.reset();
      setVals({});
      setCashPhoto((prev) => clearPicked(prev));
      setReportPhoto((prev) => clearPicked(prev));
      setSaved(`Saved ${fmtDay(String(formData.get("sale_date")))} for ${res.branchName}.`);
      setOpen(false);
      await showReport(String(formData.get("sale_date")));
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

      {report && !open && (
        <div className="rounded-[10px] p-3 mt-2.5" style={{ background: "var(--surface-2)" }}>
          <div className="text-[12px] font-semibold text-inkSecondary mb-1.5">Report for LINE</div>
          <pre className="text-[13px] whitespace-pre-wrap m-0 font-sans leading-snug">{report.text}</pre>
          <div className="flex gap-2 mt-2.5">
            <a
              href={`https://line.me/R/share?text=${encodeURIComponent(report.text)}`}
              target="_blank"
              rel="noreferrer"
              className="flex-1 text-center rounded-[10px] text-[14px] font-bold text-white py-2.5"
              style={{ background: "#06C755" }}
            >
              Send to LINE
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(report.text);
                  setCopied(true);
                } catch {
                  setReportErr("Couldn't copy. Press and hold the text to copy it.");
                }
              }}
              className="rounded-[10px] border px-4 text-[14px] font-semibold"
              style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          {report.photos.length > 0 && (
            <div className="mt-3">
              <div className="text-[12px] font-semibold text-inkSecondary mb-1.5">Photos</div>
              <div className="flex gap-2">
                {report.photos.map((p) => (
                  <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.url}
                      alt={p.name.startsWith("cash") ? "Counted cash" : "Silom report"}
                      className="w-[84px] h-[84px] object-cover rounded-[8px]"
                      style={{ border: "1px solid var(--line)" }}
                    />
                  </a>
                ))}
              </div>
              {canSharePhotos ? (
                <button
                  type="button"
                  onClick={sharePhotos}
                  className="w-full mt-2 rounded-[10px] text-[14px] font-bold text-white py-2.5"
                  style={{ background: "#06C755" }}
                >
                  {photosSent ? "Photos sent ✓ (send again)" : `Send ${report.photos.length === 1 ? "photo" : "photos"} to LINE`}
                </button>
              ) : (
                <p className="text-[12px] text-inkMuted mt-1.5 mb-0">
                  {photosLoading
                    ? "Getting the photos ready…"
                    : "Tap a photo to open it, then save it and send it in LINE."}
                </p>
              )}
              <p className="text-[11.5px] text-inkMuted mt-1.5 mb-0">Send the text first, then the photos, and choose the same LINE group.</p>
            </div>
          )}
        </div>
      )}
      {reportErr && !open && (
        <p className="text-[12.5px] mt-2 mb-0" style={{ color: "var(--critical)" }}>
          {reportErr}
        </p>
      )}

      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="text-[12.5px] font-semibold mt-2" style={{ color: "var(--accent)" }}>
          Log or correct a day
        </button>
      )}

      {open && (
        <form
          ref={formRef}
          action={submit}
          onInput={(e) => {
            const t = e.target as HTMLInputElement;
            if (t.name) setVals((v) => ({ ...v, [t.name]: t.value }));
          }}
          className="flex flex-col gap-3 mt-2"
        >
          <p className="text-[12.5px] text-inkMuted m-0">
            Copy the totals from Silom&apos;s end-of-day report, count the cash in the drawer, then bag the notes.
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
            <Amount name="promptpay" label="Transfer / PromptPay (Silom)" />
            <Amount name="delivery" label="Delivery (Silom)" />
          </div>

          <Amount name="hostel_ota" label="Hostel OTA (Silom)" hint="Only if the Silom report has a Hostel OTA line." />

          {/* Most days have no walk-in guests, so this stays closed until tapped. */}
          <details className="group rounded-[10px] px-3 py-2" style={{ border: "1px solid var(--line)" }}>
            <summary className="list-none cursor-pointer [&::-webkit-details-marker]:hidden text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
              <span className="group-open:hidden">+ Hostel walk-ins</span>
              <span className="hidden group-open:inline">− Hostel walk-ins</span>
            </summary>
            <div className="text-[11.5px] text-inkMuted mt-1.5 mb-2">
              Hostel guests who paid at the shop today. This money is already in the Silom figures above, so it isn't
              added again.
            </div>
            <div className="grid grid-cols-3 gap-2 pb-1">
              <Amount name="hostel_walkin_cash" label="Cash" />
              <Amount name="hostel_walkin_card" label="Card" />
              <Amount name="hostel_walkin_promptpay" label="PromptPay" />
            </div>
          </details>

          <Amount name="profit" label="Profit (Silom), optional" hint="From the Silom report. Left empty, the LINE report uses Silom's figure once it has synced." />

          <Amount
            name="cash_counted"
            label="Cash in the drawer, without the float"
            hint={
              <>
                Count all the cash, then take out the starting float.
                <br />
                Example: drawer ฿12,000 − float ฿2,000 = enter ฿10,000.
              </>
            }
          />

          <Amount
            name="cash_in_bag"
            label="Cash put in the money bag"
            hint="All the notes, hostel walk-in cash too. Only the coins stay in the drawer."
          />

          {(silomTotal > 0 || has("cash_counted")) && (
            <div className="rounded-[9px] px-3 py-2.5 text-[12.5px] grid gap-1" style={{ background: "var(--surface-2)" }}>
              <div className="flex justify-between">
                <span className="text-inkMuted">Silom total</span>
                <span className="font-semibold">{baht(silomTotal)}</span>
              </div>
              {walkinTotal > 0 && (
                <div className="flex justify-between">
                  <span className="text-inkMuted">of which hostel walk-ins</span>
                  <span className="font-semibold">{baht(walkinTotal)}</span>
                </div>
              )}
              {has("cash") && has("cash_counted") && (
                <div className="flex justify-between">
                  <span className="text-inkMuted">Drawer vs. Silom cash</span>
                  <span
                    className="font-semibold"
                    style={{ color: Math.abs(drawerDiff) <= SHOP_SALES_TOLERANCE ? "var(--good)" : "var(--critical)" }}
                  >
                    {Math.abs(drawerDiff) <= SHOP_SALES_TOLERANCE ? "Matches" : `${drawerDiff < 0 ? "Short" : "Over"} ${baht(Math.abs(drawerDiff))}`}
                  </span>
                </div>
              )}
              {has("cash_counted") && has("cash_in_bag") && (
                <div className="flex justify-between">
                  <span className="text-inkMuted">Coins left in the drawer</span>
                  <span className="font-semibold" style={{ color: coins < 0 ? "var(--critical)" : undefined }}>
                    {coins < 0 ? "Bag is more than the cash counted" : baht(coins)}
                  </span>
                </div>
              )}
              {walkinLeftOut && (
                <div className="font-semibold" style={{ color: "var(--critical)" }}>
                  The bag is short by the hostel walk-in cash ({baht(walkinCash)}). If that cash is in the bag, add it to
                  the money bag amount.
                </div>
              )}
            </div>
          )}

          <PhotoPicker
            label="Photo of the counted cash"
            hint="Spread the counted notes so they can be read."
            picked={cashPhoto}
            onPick={(f) => setCashPhoto((prev) => pick(prev, f))}
          />

          <PhotoPicker
            label="Photo of the Silom end-of-day report"
            hint="The whole report, with the totals readable."
            picked={reportPhoto}
            onPick={(f) => setReportPhoto((prev) => pick(prev, f))}
          />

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
                  {r.cashInBag != null && <span className="text-inkMuted">bag {baht(r.cashInBag)}</span>}
                  <button type="button" onClick={() => {
                      setOpen(false);
                      void showReport(d);
                    }} className="font-semibold" style={{ color: "#06C755" }}>
                    LINE
                  </button>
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
