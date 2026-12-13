"use server";

import { requireManager } from "@/lib/guard";
import { notifyEveryone, notifyOnShiftNow } from "@/lib/notify";

export type AnnouncementResult =
  | { ok: true; sent: number; names?: string[] }
  | { ok: false; error: string };

/**
 * Push a message to the org. Owner/manager only, same gate as everything
 * else that reaches more than one person at once.
 *
 * `audience` (form field):
 *   "everyone"           every signed-in person — staff, managers, owner
 *   "on_shift"           everyone on shift right now, both branches
 *   "on_shift:<slug>"    everyone on shift right now at that branch
 *
 * No history list of past announcements yet (that's the same "later, free
 * byproduct" in-app bell as the rest of the notifications work) — this is
 * fire-and-forget, same as the other notify() call sites.
 */
export async function sendAnnouncement(formData: FormData): Promise<AnnouncementResult> {
  const guard = await requireManager("announcements.send", "Only owners and managers can send an announcement.");
  if (!guard.ok) return { ok: false, error: guard.error };

  const title = String(formData.get("title") || "").trim().slice(0, 120);
  const body = String(formData.get("body") || "").trim().slice(0, 500);
  const audience = String(formData.get("audience") || "everyone");

  if (!title) return { ok: false, error: "Please give it a short title." };
  if (!body) return { ok: false, error: "Please write the message." };

  if (audience === "on_shift" || audience.startsWith("on_shift:")) {
    const branchSlug = audience.startsWith("on_shift:") ? audience.slice("on_shift:".length) : null;
    const { sent, names } = await notifyOnShiftNow({
      orgId: guard.orgId,
      branchSlug,
      title,
      body,
      link: "/clock",
    });
    if (sent === 0) {
      return {
        ok: false,
        error: `Nobody is on shift right now${branchSlug ? " at that branch" : ""}, so nothing was sent.`,
      };
    }
    return { ok: true, sent, names };
  }

  const { sent } = await notifyEveryone({
    orgId: guard.orgId,
    title,
    body,
    link: "/clock",
  });

  return { ok: true, sent };
}
