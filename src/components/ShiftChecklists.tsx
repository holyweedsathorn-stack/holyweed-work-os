"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  checkChecklistPhoto,
  getChecklistShare,
  prepareChecklistPhoto,
  submitShiftChecklist,
  type MyShiftChecklists,
  type ShiftChecklistView,
} from "@/app/clock/shift-checklist-actions";
import { createClient } from "@/lib/supabase/client";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { fmtTimeBKK } from "@/lib/types";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { saveErrorText } from "@/lib/app-version";
import { ShareToLine } from "@/components/ShareToLine";

/**
 * The shift checklists (shop floor, toilet, hostel check-in, hostel
 * cleaning) that used to be a photo posted in the LINE group. Take a photo
 * of each task as you finish it (that ticks it), give a reason for any task
 * not done, submit once for the whole shift, then share to LINE.
 */
export function ShiftChecklists({ data }: { data: MyShiftChecklists }) {
  if (!data.shift || data.checklists.length === 0) return null;
  const done = data.checklists.filter((c) => c.submission).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="px-1">
        <h2 className="font-display text-[15px] font-semibold m-0">Shift checklists</h2>
        <p className="text-[12px] text-inkMuted m-0 mt-0.5">
          {data.shift.label} · {done} of {data.checklists.length} done — photo each task, then submit.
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

type TaskPhoto = { path: string; file: File; preview: string };
/** What the AI said about a task's latest photo. */
type AiState =
  | { state: "match" | "unchecked" | "sentAnyway"; reason: string }
  | { state: "rejected"; reason: string; rejects: number; canSendAnyway: boolean; pending: TaskPhoto };

function ChecklistForm({ checklist }: { checklist: ShiftChecklistView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Set right after a successful submit: the photos and report to share to LINE.
  const [toShare, setToShare] = useState<{ files: File[]; labels: string[]; text: string } | null>(null);
  const [tickedIds, setTickedIds] = useState<Set<string>>(new Set());
  const [photos, setPhotos] = useState<Record<string, TaskPhoto>>({});
  const [uploading, setUploading] = useState<Set<string>>(new Set());
  const [ai, setAi] = useState<Record<string, AiState>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  // Tasks marked "Not needed this shift" (only tasks that allow it, e.g.
  // check-in when no guest arrived). They need no photo and no reason.
  const [notNeeded, setNotNeeded] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  // Turned on when someone submits with tasks unticked: a "why not done?"
  // box then appears under each unticked task.
  const [askReasons, setAskReasons] = useState(false);
  const sub = checklist.submission;
  const allItems = checklist.sections.flatMap((sec) => sec.items);
  const optionalItems = allItems.filter((it) => it.optional);
  const allOptional = optionalItems.length === allItems.length;

  if (toShare) {
    return (
      <ShareToLine
        files={toShare.files}
        labels={toShare.labels}
        text={toShare.text}
        onDone={() => {
          setToShare(null);
          router.refresh();
        }}
      />
    );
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
        const files: File[] = [];
        const labels: string[] = [];
        for (const [i, photo] of res.photos.entries()) {
          try {
            const blob = await (await fetch(photo.url)).blob();
            files.push(new File([blob], `checklist-${i + 1}.jpg`, { type: blob.type || "image/jpeg" }));
            labels.push(photo.label);
          } catch {
            // skip a photo that can't be fetched
          }
        }
        setToShare({ files, labels, text: res.shareText });
      });
    }

    return (
      <div className="card text-[13px] flex flex-col gap-2.5">
        <div>
          <div className="font-semibold" style={{ color: "var(--accent)" }}>
            {sub.ticked === 0 && sub.notNeeded > 0
              ? "Submitted — nothing needed this shift"
              : `Submitted with photos — ${sub.ticked} of ${sub.total} tasks done${
                  sub.notNeeded > 0 ? `, ${sub.notNeeded} not needed` : ""
                }`}
          </div>
          <div className="text-inkMuted text-[12px] mt-1">
            By {sub.byName} at {fmtTimeBKK(sub.at)}. One submission covers the whole shift.
          </div>
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}
        <button
          type="button"
          onClick={shareAgain}
          disabled={pending}
          className="w-full rounded-[10px] text-[13px] font-semibold disabled:opacity-60"
          style={{ border: "1px solid #06C755", color: "#06C755", minHeight: 42 }}
        >
          {pending ? "Getting the photos…" : "Share to LINE"}
        </button>
      </div>
    );
  }

  function setTicked(id: string, on: boolean) {
    setTickedIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    if (on) setNotNeededFor(id, false);
  }

  function setNotNeededFor(id: string, on: boolean) {
    setNotNeeded((prev) => {
      if (prev.has(id) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function markAllNotNeeded() {
    setError(null);
    setNotNeeded(new Set(optionalItems.filter((it) => !tickedIds.has(it.id)).map((it) => it.id)));
  }

  // Shrink, get a one-time upload link, upload straight to storage. A photo
  // ticks its task.
  async function addPhoto(itemId: string, original: File) {
    setError(null);
    setUploading((prev) => new Set(prev).add(itemId));
    try {
      // 1280px is plenty to see the task was done and for the AI check, and
      // about a third of the size of a 1600px photo.
      const small = await shrinkPhoto(original, 1280, 0.72);
      const file = small ? new File([small], "task.jpg", { type: "image/jpeg" }) : original;
      const prep = await prepareChecklistPhoto(checklist.id, itemId);
      if (!prep.ok) throw new Error(prep.error);
      const { error: upErr } = await createClient()
        .storage.from("checklist-photos")
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "image/jpeg" });
      if (upErr) throw new Error(upErr.message);
      const taken: TaskPhoto = { path: prep.path, file, preview: URL.createObjectURL(file) };

      // AI check: does the photo show this task? A rejected photo isn't
      // used; after 3 rejections it can be sent anyway, flagged for a manager.
      const check = await checkChecklistPhoto(checklist.id, itemId, prep.path);
      if (!check.ok) throw new Error(check.error);
      if (check.verdict === "mismatch") {
        setAi((prev) => ({
          ...prev,
          [itemId]: { state: "rejected", reason: check.reason, rejects: check.rejects, canSendAnyway: check.canSendAnyway, pending: taken },
        }));
        return;
      }
      setAi((prev) => ({ ...prev, [itemId]: { state: check.verdict === "match" ? "match" : "unchecked", reason: check.reason } }));
      applyPhoto(itemId, taken);
    } catch (e) {
      setError(saveErrorText(e, `Photo didn't upload: ${e instanceof Error ? e.message : "try again"}.`));
    } finally {
      setUploading((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  }

  function applyPhoto(itemId: string, taken: TaskPhoto) {
    setPhotos((prev) => {
      if (prev[itemId] && prev[itemId].preview !== taken.preview) URL.revokeObjectURL(prev[itemId].preview);
      return { ...prev, [itemId]: taken };
    });
    setTicked(itemId, true);
  }

  function sendAnyway(itemId: string) {
    const a = ai[itemId];
    if (!a || a.state !== "rejected") return;
    applyPhoto(itemId, a.pending);
    setAi((prev) => ({ ...prev, [itemId]: { state: "sentAnyway", reason: a.reason } }));
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (uploading.size > 0) {
      setError("Wait for the photos to finish uploading.");
      return;
    }
    if (tickedIds.size === 0 && notNeeded.size < allItems.length) {
      setError("Take a photo of each task you finished first.");
      return;
    }
    const noPhoto = allItems.filter((it) => tickedIds.has(it.id) && !photos[it.id]);
    if (noPhoto.length > 0) {
      setError(`Add a photo for each ticked task (${noPhoto.length} missing).`);
      return;
    }
    const untickedItems = allItems.filter((it) => !tickedIds.has(it.id) && !notNeeded.has(it.id));
    if (untickedItems.length > 0) {
      const empty = untickedItems.filter((it) => !(reasons[it.id] ?? "").trim());
      if (!askReasons || empty.length > 0) {
        setAskReasons(true);
        setError(
          `${untickedItems.length} task${untickedItems.length === 1 ? " isn't" : "s aren't"} done — write why under each one${
            askReasons ? ` (${empty.length} still empty)` : ""
          }.`
        );
        return;
      }
    }

    const ticked = allItems.filter((it) => tickedIds.has(it.id)).map((it) => it.id);
    start(async () => {
      const res = await submitShiftChecklist({
        checklistId: checklist.id,
        ticked,
        photos: Object.fromEntries(ticked.map((id) => [id, photos[id].path])),
        notNeeded: allItems.filter((it) => notNeeded.has(it.id) && !tickedIds.has(it.id)).map((it) => it.id),
        reasons: Object.fromEntries(untickedItems.map((it) => [it.id, reasons[it.id] ?? ""])),
        note,
      }).catch((e) => ({ ok: false as const, error: saveErrorText(e, "That didn't send. Check your connection and try again.") }));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const titleOf = new Map(allItems.map((it) => [it.id, it.title]));
      setToShare({
        files: ticked.map((id) => photos[id].file),
        labels: ticked.map((id) => titleOf.get(id) ?? ""),
        text: res.shareText,
      });
    });
  }

  const doneCount = allItems.filter((it) => tickedIds.has(it.id)).length;
  const skipCount = allItems.filter((it) => notNeeded.has(it.id) && !tickedIds.has(it.id)).length;

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-4">
      <p className="text-[12px] text-inkMuted m-0">
        Take or upload a photo of each task when it&apos;s done — the photo ticks it. {doneCount} of {allItems.length} done
        {skipCount > 0 ? `, ${skipCount} not needed` : ""}.
      </p>
      {allOptional && tickedIds.size === 0 && skipCount < allItems.length && (
        <button
          type="button"
          onClick={markAllNotNeeded}
          className="w-full rounded-[10px] text-[13px] font-semibold border"
          style={{ borderColor: "var(--line-strong)", color: "var(--ink-secondary)", minHeight: 42 }}
        >
          No guests this shift — nothing needed
        </button>
      )}
      {checklist.sections.map((sec) => (
        <div key={sec.name}>
          <div className="text-[11.5px] font-bold text-inkMuted mb-2">{sec.name.toUpperCase()}</div>
          <div className="flex flex-col gap-3">
            {sec.items.map((it) => {
              const isTicked = tickedIds.has(it.id);
              const isSkipped = !isTicked && notNeeded.has(it.id);
              const photo = photos[it.id];
              const busy = uploading.has(it.id);
              return (
                <div key={it.id} className="pb-3" style={{ borderBottom: "1px solid var(--line)" }}>
                  <div className="flex items-start gap-2.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={isTicked}
                      onChange={(e) => setTicked(it.id, e.target.checked)}
                      className="mt-1 w-[18px] h-[18px] flex-none"
                      aria-label={`${it.title} done`}
                    />
                    <span className="flex-1 min-w-0" style={{ opacity: isSkipped ? 0.5 : 1 }}>
                      <span className="font-semibold block">
                        {it.title}
                        {isSkipped && <span className="font-normal text-inkMuted"> — not needed</span>}
                      </span>
                      {it.standard && <span className="text-inkMuted text-[12px] block">{it.standard}</span>}
                    </span>
                    {photo && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo.preview} alt="" className="w-12 h-12 rounded-[8px] object-cover flex-none" />
                    )}
                  </div>
                  <div className="mt-2 ml-[28px] flex flex-wrap gap-2">
                  <label
                    className="inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer"
                    style={{
                      border: `1px solid ${photo ? "var(--line-strong)" : isTicked ? "var(--critical)" : "var(--accent)"}`,
                      color: photo ? "var(--ink-secondary)" : isTicked ? "var(--critical)" : "var(--accent)",
                      opacity: busy ? 0.6 : 1,
                    }}
                  >
                    {busy ? "Checking photo…" : photo || ai[it.id]?.state === "rejected" ? "Retake photo" : isTicked ? "📷 Photo needed" : "📷 Take photo"}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      disabled={busy}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void addPhoto(it.id, f);
                      }}
                    />
                  </label>
                  {!busy && (
                    // A photo already on the phone (e.g. taken earlier, or sent by a colleague).
                    <label
                      className="inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer"
                      style={{ border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }}
                    >
                      🖼️ Upload photo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) void addPhoto(it.id, f);
                        }}
                      />
                    </label>
                  )}
                  {it.optional && !isTicked && (
                    <button
                      type="button"
                      onClick={() => setNotNeededFor(it.id, !isSkipped)}
                      className="inline-flex items-center rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold"
                      style={{
                        border: "1px solid var(--line-strong)",
                        color: "var(--ink-secondary)",
                        background: isSkipped ? "var(--line)" : "transparent",
                      }}
                    >
                      {isSkipped ? "Undo — it's needed" : "Not needed this shift"}
                    </button>
                  )}
                  </div>
                  {ai[it.id]?.state === "rejected" && (() => {
                    const a = ai[it.id] as Extract<AiState, { state: "rejected" }>;
                    return (
                      <div
                        className="mt-2 ml-[28px] rounded-[9px] px-3 py-2 text-[12.5px] flex gap-2.5 items-start"
                        style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={a.pending.preview} alt="" className="w-10 h-10 rounded-[6px] object-cover flex-none opacity-70" />
                        <div className="min-w-0">
                          <b className="font-semibold">Photo not accepted.</b> {a.reason} Take a photo that shows this task.
                          {a.canSendAnyway ? (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => sendAnyway(it.id)}
                                className="rounded-[8px] px-2.5 py-1 text-[12px] font-semibold"
                                style={{ border: "1px solid var(--critical)", background: "var(--surface)" }}
                              >
                                Send this photo anyway — a manager will check it
                              </button>
                            </div>
                          ) : (
                            <div className="text-[11.5px] opacity-80 mt-0.5">Try {a.rejects} of 3.</div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  {ai[it.id]?.state === "sentAnyway" && photo && (
                    <div className="mt-1.5 ml-[28px] text-[11.5px]" style={{ color: "var(--warn, var(--critical))" }}>
                      Sent anyway — a manager will check this photo.
                    </div>
                  )}
                  {askReasons && !isTicked && !isSkipped && (
                    <input
                      value={reasons[it.id] ?? ""}
                      onChange={(e) => setReasons((prev) => ({ ...prev, [it.id]: e.target.value }))}
                      maxLength={200}
                      placeholder="Why wasn't this done?"
                      className="rounded-[9px] border px-3 text-[13.5px] outline-none focus:border-accent mt-2 ml-[28px]"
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
        Notes (optional)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="Damaged fixtures, low supplies…"
          className="w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5"
          style={{ borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 44 }}
        />
      </label>

      {error && <ErrorBox>{error}</ErrorBox>}

      <button
        type="submit"
        disabled={pending || uploading.size > 0}
        className="w-full rounded-[10px] text-[13.5px] font-bold text-white disabled:opacity-60"
        style={{ background: "var(--accent)", minHeight: 46 }}
      >
        {pending
          ? "Submitting…"
          : uploading.size > 0
            ? "Uploading photos…"
            : skipCount === allItems.length
              ? "Submit — nothing needed"
              : "Submit checklist"}
      </button>
    </form>
  );
}

function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium"
      style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
    >
      {children}
    </div>
  );
}
