"use client";

import { useEffect, useState } from "react";
import { isOldVersionError, OLD_VERSION_EVENT } from "@/lib/app-version";

const MINE = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
const CHECK_EVERY_MS = 10 * 60 * 1000;
const RELOADED_FOR = "app-reloaded-for";

/**
 * Phones keep the app open for days, and an old copy can't save after an
 * update. When someone comes back to the app and hasn't started anything, it
 * reloads by itself. If they have typed or added a photo, a bar asks them to
 * update instead, so nothing disappears without warning.
 */
export function AppVersionWatcher() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let touched = false; // typed something, or opened the camera or gallery
    let last = Date.now();
    const onInput = () => {
      touched = true;
    };
    const onClick = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type === "file") touched = true;
    };

    async function check(cameBack: boolean) {
      if (!MINE || document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { version } = (await res.json()) as { version?: string };
        if (!version || version === MINE) return;
        // Only once per version, so a wrong answer can never cause a reload loop.
        if (cameBack && !touched && sessionStorage.getItem(RELOADED_FOR) !== version) {
          sessionStorage.setItem(RELOADED_FOR, version);
          window.location.reload();
          return;
        }
        setStale(true);
      } catch {
        // Offline: try again later.
      }
    }

    const onVisible = () => void check(true);
    const onStale = () => setStale(true);
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isOldVersionError(e.reason)) setStale(true);
    };
    const timer = setInterval(() => void check(false), CHECK_EVERY_MS);
    document.addEventListener("input", onInput, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(OLD_VERSION_EVENT, onStale);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      clearInterval(timer);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(OLD_VERSION_EVENT, onStale);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  if (!stale) return null;
  return (
    <div
      role="alert"
      className="fixed left-0 right-0 top-0 flex items-center gap-3 px-4 pb-3 text-white no-print"
      style={{ zIndex: 1000, background: "#1f6f43", paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
    >
      <div className="flex-1 min-w-0 text-[13px] leading-snug">
        <b>The app was updated.</b> Anything you haven&apos;t saved must be entered again.
      </div>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="flex-none rounded-[9px] px-4 text-[14px] font-bold"
        style={{ background: "#fff", color: "#1f6f43", minHeight: 44 }}
      >
        Update
      </button>
    </div>
  );
}
