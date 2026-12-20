import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";

/**
 * AI check of a checklist photo: does it show what the task asks for?
 *
 * Uses Claude Haiku 5.5 (fast and cheap: well under ฿0.1 a photo). When the
 * task has a manager's reference photo, the AI compares against it (same
 * thing, roughly the same angle). Anything that stops the check — no API key,
 * the API down, an unreadable photo — returns "unchecked", and the photo is
 * accepted: the AI must never stop staff from submitting because it failed.
 */

export const PHOTO_CHECK_MODEL = "claude-haiku-5-5";
/** After this many rejected photos for one task, staff may send it anyway (flagged). */
export const MAX_AI_REJECTS = 3;

export type PhotoVerdict = { verdict: "match" | "mismatch" | "unchecked"; reason: string };

const SCHEMA = {
  type: "object",
  properties: {
    matches: { type: "boolean" },
    reason: { type: "string" },
  },
  required: ["matches", "reason"],
  additionalProperties: false,
} as const;

const SYSTEM = `You check photos that staff of a cannabis shop and hostel in Bangkok take to prove they finished a cleaning or opening/closing checklist task.

Decide whether the STAFF PHOTO shows the thing the task is about. Be practical, not picky:
- Accept it when the task's subject is clearly in view, even if the photo is a bit dark, blurry, or from a slightly different angle.
- Task names often list several things ("glass doors, windows & entrance mat"). Accept a photo that clearly shows the main area the task covers, even if not every listed item is in it.
- The shops are laid out differently: one shop's "entrance glass" may be a big glass shop front or window rather than a glass door, and not every shop has every item the task mentions. Judge whether the photo shows that area of THIS shop, not whether it looks like a typical shop.
- When a REFERENCE PHOTO is given, it was taken at the same shop and shows what the manager wants to see and from where. Accept the staff photo when it shows the same object or area from a broadly similar viewpoint. Reject it when it shows a different object or area, or only a tiny corner of it.
- Reject photos of something unrelated (a different room or object, a floor when the task is the toilet bowl, a screenshot, a selfie, a black or blank image).
- You are not judging how clean it is, only whether the photo shows the right thing.

"reason" is one short sentence in simple English that the staff member will read, e.g. "This shows the sink, not the toilet bowl." or "Shows the toilet bowl."`;

type Img = { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };

const MEDIA = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export async function toImage(blob: Blob | null): Promise<Img | null> {
  if (!blob) return null;
  const type = (blob.type || "image/jpeg").toLowerCase();
  if (!MEDIA.has(type)) return null;
  const data = Buffer.from(await blob.arrayBuffer()).toString("base64");
  return { data, mediaType: type as Img["mediaType"] };
}

export async function checkTaskPhoto(input: {
  task: string;
  section: string;
  standard: string | null;
  photo: Img;
  reference: Img | null;
  /** The shop the photo was taken at, e.g. "Sukhumvit 22". */
  shop?: string | null;
}): Promise<PhotoVerdict> {
  if (!process.env.ANTHROPIC_API_KEY) return { verdict: "unchecked", reason: "AI check not set up." };

  const content: Anthropic.ContentBlockParam[] = [];
  if (input.reference) {
    content.push({ type: "text", text: "REFERENCE PHOTO (what the manager wants to see):" });
    content.push({ type: "image", source: { type: "base64", media_type: input.reference.mediaType, data: input.reference.data } });
  }
  content.push({ type: "text", text: "STAFF PHOTO:" });
  content.push({ type: "image", source: { type: "base64", media_type: input.photo.mediaType, data: input.photo.data } });
  content.push({
    type: "text",
    text: [
      input.shop ? `Shop: ${input.shop}` : "",
      `Checklist section: ${input.section}`,
      `Task: ${input.task}`,
      input.standard ? `Standard: ${input.standard}` : "",
      "Does the staff photo show this task's subject?",
    ]
      .filter(Boolean)
      .join("\n"),
  });

  try {
    const client = new Anthropic({ timeout: 25_000, maxRetries: 1 });
    const response = await client.messages.parse({
      model: PHOTO_CHECK_MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      output_config: { effort: "low", format: jsonSchemaOutputFormat(SCHEMA) },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) {
      return { verdict: "unchecked", reason: "AI couldn't check this photo." };
    }
    const out = response.parsed_output as { matches: boolean; reason: string };
    return {
      verdict: out.matches ? "match" : "mismatch",
      reason: String(out.reason || "").slice(0, 300) || (out.matches ? "Looks right." : "Doesn't show this task."),
    };
  } catch (e) {
    if (e instanceof Anthropic.APIError) console.error("photo check API error", e.status, e.message);
    else console.error("photo check failed", e);
    return { verdict: "unchecked", reason: "AI check unavailable." };
  }
}
