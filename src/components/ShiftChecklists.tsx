"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { getChecklistShare, submitShiftChecklist, type MyShiftChecklists, type ShiftChecklistView } from "@/app/clock/shift-checklist-actions";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { fmtTimeBKK } from "@/lib/types";

/**
 * The shift checklists (shop floor, toilet, hostel check-in, hostel
 * cleaning) that used to be a photo posted in the LINE group. Tick what you
 * did, attach the photo, submit once for the whole shift. The photo is
 * required — that is the proof, and it is what the KPI counts.
 */
export function ShiftChecklists({ data }: { data: MyShiftChecklists }) {
  if (!data.shift || data.checklists.length === 0) return null;
  const done = data.checklists.filter((c) => c.submission).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="px-1">
        <h2 className="font-display text-[15px] font-semibold m-0">Shift checklists</h2>
        <p className="text-[12px] text-inkMuted m-0 mt-0.5">
          {data.shift.label} · {done} of {data.checklists.length} done — tick the tasks, attach the photo, submit.
        </p>
      </div>
      {data.checklists.map((c) => (
        <CollapsibleSection
          key={c.id}
          title={c.title}
          subtitle={
            c.submission
              ? `Done by ${c.submission.byName} · ${fmtTimeBKK(c.submission.at)}`
              : "Not submitted yet"
          }
        >
          <ChecklistForm checklist={c} />
        </CollapsibleSection>
      ))}
    </div>
  );
}

function ChecklistForm({ checklist }: { checklist: ShiftChecklistView }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Set right after a successful submit: the photo and report to share to LINE.
  const [toShare, setToShare] = useState<{ file: File | null; text: string } | null>(null);
  const [tickedIds, setTickedIds] = useState<Set<string>>(new Set());
  // Turned on when someone submits with tasks unticked: a "why not done?"
  // box then appears under each unticked task.
  const [askReasons, setAskReasons] = useState(false);
  const sub = checklist.submission;

  if (toShare) {
    return <ShareToLine file={toShare.file} text={toShare.text} onDone={() => { setToShare(null); router.refresh(); }} />;
  }

  if (sub) {
    function shareAgain() {
      setError(null);
      start(async () => {
        const res = await getChecklistShare(checklist.id);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        let file: File | null = null;
        if (res.photoUrl) {
          try {
            const blob = await (await fetch(res.photoUrl)).blob();
            file = new File([blob], "checklist.jpg", { type: blob.type || "image/jpeg" });
          } catch {
            file = null;
          }
        }
        setToShare({ file, text: res.shareText });
      });
    }

    return (
      <div className="card text-[13px] flex flex-col gap-2.5">
        <div>
          <div className="font-semibold" style={{ color: "var(--accent)" }}>
            Submitted with photo — {sub.ticked} of {sub.total} tasks ticked
          </div>
          <div className="text-inkMuted text-[12px] mt-1">
            By {sub.byName} at {fmtTimeBKK(sub.at)}. One submission covers the whole shift.
          </div>
        </div>
        {error && (
          <div className="rounded-[9px] px-3 py-2 text-[12.5px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
            {error}
          </div>
        )}
        <button
          type="button"
          onClick={shareAgain}
          disabled={pending}
          className="w-full rounded-[10px] text-[13px] font-semibold disabled:opacity-60"
          style={{ border: "1px solid #06C755", color: "#06C755", minHeight: 42 }}
        >
          {pending ? "Getting the photo…" : "Share to LINE"}
        </button>
      </div>
    );
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const untickedItems = checklist.sections.flatMap((sec) => sec.items).filter((it) => !tickedIds.has(it.id));
    if (tickedIds.size > 0 && untickedItems.length > 0) {
      const empty = untickedItems.filter((it) => !String(fd.get(`reason_${it.id}`) || "").trim());
      if (!askReasons || empty.length > 0) {
        setAskReasons(true);
        setError(
          `${untickedItems.length} task${untickedItems.length === 1 ? " isn't" : "s aren't"} ticked — write why under each one${
            askReasons ? ` (${empty.length} still empty)` : ""
          }.`
        );
        return;
      }
    }
    start(async () => {
      const photo = fd.get("photo");
      let shareFile: File | null = photo instanceof File && photo.size > 0 ? photo : null;
      if (shareFile) {
        const small = await shrinkPhoto(shareFile);
        if (small) {
          shareFile = new File([small], "checklist.jpg", { type: "image/jpeg" });
          fd.set("photo", shareFile);
        }
      }
      const res = await submitShiftChecklist(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (shareFile) setToShare({ file: shareFile, text: res.shareText });
      else router.refresh();
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="card flex flex-col gap-4">
      <input type="hidden" name="checklist_id" value={checklist.id} />
      {checklist.sections.map((sec) => (
        <div key={sec.name}>
          <div className="text-[11.5px] font-bold text-inkMuted mb-2">{sec.name.toUpperCase()}</div>
          <div className="flex flex-col gap-2.5">
            {sec.items.map((it) => {
              const isTicked = tickedIds.has(it.id);
              return (
                <div key={it.id}>
                  <label className="flex items-start gap-2.5 text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      name="ticked"
                      value={it.id}
                      checked={isTicked}
                      onChange={(e) => {
                        const next = new Set(tickedIds);
                        if (e.target.checked) next.add(it.id);
                        else next.delete(it.id);
                        setTickedIds(next);
                      }}
                      className="mt-1 w-[18px] h-[18px] flex-none"
                    />
                    <span>
                      <span className="font-semibold block">{it.title}</span>
                      {it.standard && <span className="text-inkMuted text-[12px] block">{it.standard}</span>}
                    </span>
                  </label>
                  {askReasons && !isTicked && (
                    <input
                      name={`reason_${it.id}`}
                      maxLength={200}
                      placeholder="Why wasn't this done?"
                      className="w-full rounded-[9px] border px-3 text-[13.5px] outline-none focus:border-accent mt-1.5 ml-[28px]"
                      style={{
                        borderColor: "var(--critical)",
                        background: "var(--surface)",
                        minHeight: 40,
                        width: "calc(100% - 28px)",
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <label className="text-[12px] font-semibold text-inkSecondary block">
        Photo (required)
        <input name="photo" type="file" accept="image/*" capture="environment" className="block w-full text-[13px] mt-1.5" />
      </label>

      <label className="text-[12px] font-semibold text-inkSecondary block">
        Notes (optional)
        <input
          name="note"
          maxLength={500}
          placeholder="Damaged fixtures, low supplies…"
          className="w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5"
          style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 44 }}
        />
      </label>

      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-[10px] text-[13.5px] font-bold text-white disabled:opacity-60"
        style={{ background: "var(--accent)", minHeight: 46 }}
      >
        {pending ? "Submitting…" : "Submit checklist"}
      </button>
    </form>
  );
}

/**
 * Resize a phone photo to at most 1600px on its long side as a JPEG (~200-400
 * KB instead of 3-5 MB) before upload: faster on mobile data, cheaper to
 * store, and small enough for LINE's image preview (1 MB max). Returns null
 * if the browser can't decode it, in which case the original is sent.
 */
async function shrinkPhoto(file: File, maxSide = 1600, quality = 0.8): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  } catch {
    return null;
  }
}

/**
 * After submitting: post the photo and report to the LINE group from the
 * staff member's own LINE. Apps can't post as a personal LINE account, so
 * this opens the phone's share sheet with both ready — pick LINE, pick the
 * group, send. The report text is also copied, because some phones only
 * pass the photo through to LINE; then it's a long-press → Paste.
 */
function ShareToLine({ file, text, onDone }: { file: File | null; text: string; onDone: () => void }) {
  const [status, setStatus] = useState<string | null>(null);
  const canShareFile =
    !!file && typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files: [file] });

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function share() {
    setStatus(null);
    const copied = await copyText();
    try {
      await navigator.share({ files: [file!], text });
      setStatus(copied ? "Shared. If the report text didn't come through, paste it in the chat." : "Shared.");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setStatus("Couldn't open sharing — save the photo and post it in LINE yourself.");
    }
  }

  async function lineTextOnly() {
    await copyText();
    window.location.href = `https://line.me/R/share?text=${encodeURIComponent(text)}`;
  }

  return (
    <div className="card flex flex-col gap-3 text-[13px]">
      <div className="font-semibold" style={{ color: "var(--accent)" }}>
        Submitted ✅ Now send it to the LINE report group.
      </div>
      <pre className="whitespace-pre-wrap text-[12px] rounded-[9px] p-2.5 m-0" style={{ background: "var(--surface-2)", fontFamily: "inherit" }}>
        {text}
      </pre>
      {canShareFile ? (
        <button
          type="button"
          onClick={share}
          className="w-full rounded-[10px] text-[13.5px] font-bold text-white"
          style={{ background: "#06C755", minHeight: 46 }}
        >
          Share photo + report to LINE
        </button>
      ) : (
        <button
          type="button"
          onClick={lineTextOnly}
          className="w-full rounded-[10px] text-[13.5px] font-bold text-white"
          style={{ background: "#06C755", minHeight: 46 }}
        >
          Open LINE with the report (then attach the photo)
        </button>
      )}
      <p className="text-[11.5px] text-inkMuted m-0">Choose LINE, then your report group, then Send.</p>
      {status && <p className="text-[12px] text-inkSecondary m-0">{status}</p>}
      <button
        type="button"
        onClick={onDone}
        className="w-full rounded-[10px] text-[13px] font-semibold border"
        style={{ borderColor: "var(--line-strong)", minHeight: 42 }}
      >
        Done
      </button>
    </div>
  );
}
