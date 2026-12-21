"use client";

import type { Fix } from "@/lib/geo";

/**
 * Ask the phone where it is.
 *
 * Never throws and never rejects: on a denial, a timeout, or a device with no
 * GPS it resolves to null and the caller decides what that means. The clock
 * screen sends null to the server rather than refusing locally, because a
 * branch with no location set must still let people clock in.
 */
export function getFix(timeoutMs = 12000): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    let settled = false;
    const done = (v: Fix | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(v);
      }
    };
    const LOW_MS = 6000;
    // Belt and braces: some Android browsers never call either callback.
    const timer = setTimeout(() => done(null), timeoutMs + LOW_MS + 1000);
    const toFix = (pos: GeolocationPosition): Fix => ({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? 9999,
    });

    navigator.geolocation.getCurrentPosition(
      (pos) => done(toFix(pos)),
      (err) => {
        // Location switched off for the site: asking again won't help.
        if (err.code === err.PERMISSION_DENIED) return done(null);
        // GPS couldn't get a satellite fix indoors in time. The quicker
        // Wi-Fi/cell position is usually good to 20-100m, plenty for the shop.
        navigator.geolocation.getCurrentPosition(
          (pos) => done(toFix(pos)),
          () => done(null),
          { enableHighAccuracy: false, timeout: LOW_MS, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}
