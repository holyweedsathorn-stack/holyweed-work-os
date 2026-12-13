"use client";

import { useEffect, useState } from "react";
import { isSubscribed, pushPermission, pushSupported, subscribeToPush } from "@/lib/push-client";
import { sendTestNotification } from "@/app/notification-test-actions";

/**
 * "Enable notifications" banner — same shape and dismissal pattern as
 * InstallPrompt.tsx (localStorage-remembered dismissal, hides itself once
 * unnecessary).
 *
 * Deliberately does NOT auto-prompt on mount: a permission prompt that
 * fires without a tap gets auto-denied by some browsers and, once denied,
 * can't be re-asked from script. The person has to tap first.
 */
export function EnableNotifications() {
  // "on" = this device is subscribed: show the small "send me a test" row
  // instead of the banner. "unsupported" / "denied" / "off" (banner was
  // dismissed) show a one-line row saying why, so staff are never left with
  // no way to turn notifications on and no idea why.
  const [status, setStatus] = useState<
    "checking" | "offer" | "asking" | "unsupported" | "denied" | "off" | "on"
  >("checking");
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<{ state: "idle" | "sending" } | { state: "sent" | "failed"; message: string }>({
    state: "idle",
  });

  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!pushSupported()) {
        if (!cancelled) setStatus("unsupported");
        return;
      }

      const permission = pushPermission();
      if (permission === "denied") {
        // Denied at the OS/browser level: the app can't re-ask, only explain.
        if (!cancelled) setStatus("denied");
        return;
      }

      if (await isSubscribed()) {
        if (!cancelled) setStatus("on");
        return;
      }

      try {
        if (window.localStorage.getItem("hw-notify-dismissed") === "1") {
          if (!cancelled) setStatus("off");
          return;
        }
      } catch {
        // Private mode or blocked storage — fall through and offer anyway.
      }

      if (!cancelled) setStatus("offer");
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setStatus("asking");
    setError(null);
    const result = await subscribeToPush();
    if (result.ok) {
      setStatus("on");
    } else {
      setError(result.error);
      setStatus("offer");
    }
  }

  function dismiss() {
    setStatus("off");
    try {
      window.localStorage.setItem("hw-notify-dismissed", "1");
    } catch {
      // Nothing to do — it just reappears next time.
    }
  }

  async function sendTest() {
    setTest({ state: "sending" });
    try {
      const result = await sendTestNotification();
      setTest(
        result.ok
          ? {
              state: "sent",
              message: `Sent to ${result.devices} device${result.devices === 1 ? "" : "s"}. It should pop up in a few seconds.`,
            }
          : { state: "failed", message: result.error }
      );
    } catch {
      setTest({ state: "failed", message: "Couldn't reach the server. Check your connection and try again." });
    }
  }

  if (status === "checking") return null;

  if (status === "unsupported" || status === "denied" || status === "off") {
    return (
      <div
        className="rounded-card px-4 py-3 flex items-center gap-3 flex-wrap"
        style={{ background: "var(--surface)", border: "1px solid var(--line)" }}
      >
        <span className="text-[12.5px] text-inkSecondary flex-1 min-w-[160px]">
          {status === "unsupported" &&
            "Notifications can't turn on here. On an iPhone, tap Share → Add to Home Screen, then open the app from your Home Screen."}
          {status === "denied" &&
            "Notifications are blocked for this app. Allow them in your phone's settings for this app, then reopen it."}
          {status === "off" && "Notifications are off on this device."}
        </span>
        {status === "off" && (
          <button
            type="button"
            onClick={enable}
            className="text-[12.5px] font-semibold px-3 py-1.5 rounded-[8px] text-white"
            style={{ background: "var(--accent)" }}
          >
            Turn on
          </button>
        )}
      </div>
    );
  }

  if (status === "on") {
    return (
      <div
        className="rounded-card px-4 py-3 flex items-center gap-3 flex-wrap"
        style={{ background: "var(--surface)", border: "1px solid var(--line)" }}
      >
        <span className="text-[12.5px] text-inkSecondary flex-1 min-w-[160px]">
          Notifications are on for this device.
          {test.state === "sent" || test.state === "failed" ? (
            <span
              className="block text-[12px] mt-0.5"
              style={{ color: test.state === "sent" ? "var(--good)" : "var(--critical)" }}
            >
              {test.message}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          onClick={sendTest}
          disabled={test.state === "sending"}
          className="text-[12.5px] font-semibold px-3 py-1.5 rounded-[8px]"
          style={{ border: "1px solid var(--line-strong)", color: "var(--ink)" }}
        >
          {test.state === "sending" ? "Sending…" : "Send me a test notification"}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-card p-4" style={{ background: "var(--accent-soft)", border: "1px solid var(--accent)" }}>
      <div className="flex items-start gap-3">
        <div
          className="w-9 h-9 rounded-[9px] flex-none flex items-center justify-center text-white font-display font-bold text-[16px]"
          style={{ background: "var(--accent)" }}
        >
          !
        </div>
        <div className="min-w-0 flex-1">
          <b className="text-[14px] font-semibold block" style={{ color: "var(--accent)" }}>
            Turn on notifications
          </b>
          <p className="text-[12.5px] text-inkSecondary m-0 mt-1 leading-relaxed">
            Get a phone alert for approval requests, assigned tasks, and clock-in/out reminders —
            even when the app isn't open.
          </p>
          {error && (
            <p className="text-[12px] m-0 mt-1" style={{ color: "var(--danger, #b3441c)" }}>
              {error}
            </p>
          )}
          <div className="flex gap-2 mt-3">
            <button
              type="button"
              onClick={enable}
              disabled={status === "asking"}
              className="text-[13px] font-semibold px-3 py-1.5 rounded-[8px] text-white"
              style={{ background: "var(--accent)" }}
            >
              {status === "asking" ? "Enabling…" : "Enable notifications"}
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="text-[13px] font-medium px-3 py-1.5 rounded-[8px]"
              style={{ color: "var(--ink-muted, #6b7066)" }}
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
