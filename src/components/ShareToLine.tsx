"use client";

import { useEffect, useState } from "react";

/**
 * After submitting: post the photos and report to the LINE group from the
 * staff member's own LINE. Apps can't post as a personal LINE account, so
 * this opens the phone's share sheet with everything ready — pick LINE, pick
 * the group, send. The report text is also copied, because some phones only
 * pass the photos through to LINE; then it's a long-press → Paste.
 */
export function ShareToLine({
  files,
  text,
  onDone,
  title = "Submitted ✅ Now send it to the LINE report group.",
}: {
  files: File[];
  text: string;
  onDone: () => void;
  title?: string;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const canShareFiles =
    files.length > 0 && typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files });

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
      await navigator.share({ files, text });
      setStatus(copied ? "Shared. If the report text didn't come through, paste it in the chat." : "Shared.");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setStatus("Couldn't open sharing — post the photos in LINE yourself.");
    }
  }

  async function lineTextOnly() {
    await copyText();
    window.location.href = `https://line.me/R/share?text=${encodeURIComponent(text)}`;
  }

  return (
    <div className="card flex flex-col gap-3 text-[13px]">
      <div className="font-semibold" style={{ color: "var(--accent)" }}>
        {title}
      </div>
      <pre className="whitespace-pre-wrap text-[12px] rounded-[9px] p-2.5 m-0" style={{ background: "var(--surface-2)", fontFamily: "inherit" }}>
        {text}
      </pre>
      {canShareFiles ? (
        <button
          type="button"
          onClick={share}
          className="w-full rounded-[10px] text-[13.5px] font-bold text-white"
          style={{ background: "#06C755", minHeight: 46 }}
        >
          Share {files.length} photo{files.length === 1 ? "" : "s"} + report to LINE
        </button>
      ) : (
        <button
          type="button"
          onClick={lineTextOnly}
          className="w-full rounded-[10px] text-[13.5px] font-bold text-white"
          style={{ background: "#06C755", minHeight: 46 }}
        >
          {files.length > 0 ? "Open LINE with the report (then attach the photos)" : "Open LINE with the report"}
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

/**
 * Ask for the LINE share screen from anywhere (e.g. a hostel row that is
 * about to disappear from the list after check-out). LineShareHost, mounted
 * once on the page, shows it as an overlay so it survives that re-render.
 */
export type LineShareRequest = { files: File[]; text: string; title?: string };

const SHARE_EVENT = "hw-line-share";

export function requestLineShare(req: LineShareRequest) {
  window.dispatchEvent(new CustomEvent<LineShareRequest>(SHARE_EVENT, { detail: req }));
}

export function LineShareHost() {
  const [req, setReq] = useState<LineShareRequest | null>(null);

  useEffect(() => {
    const on = (e: Event) => setReq((e as CustomEvent<LineShareRequest>).detail);
    window.addEventListener(SHARE_EVENT, on);
    return () => window.removeEventListener(SHARE_EVENT, on);
  }, []);

  if (!req) return null;
  return (
    <div
      className="fixed inset-0 flex items-end justify-center px-4 pb-6"
      style={{ background: "rgba(0,0,0,0.55)", zIndex: 60 }}
    >
      <div className="w-full max-w-sm">
        <ShareToLine files={req.files} text={req.text} title={req.title} onDone={() => setReq(null)} />
      </div>
    </div>
  );
}
