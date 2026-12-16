import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { requireManager } from "@/lib/guard";
import { askAssistant, assistantConfigured, type ChatTurn } from "@/lib/assistant/claude";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_TURNS = 20;
const MAX_CHARS = 4000;

/** Manager assistant: POST { turns: [{role, content}] } -> { answer }. Owners and managers only. */
export async function POST(req: NextRequest) {
  const guard = await requireManager("assistant.ask", "Only owners and managers can use the assistant.");
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: 403 });
  if (!assistantConfigured()) {
    return NextResponse.json(
      { error: "The assistant isn't set up yet: add ANTHROPIC_API_KEY in Vercel, then redeploy." },
      { status: 503 }
    );
  }

  let turns: ChatTurn[];
  try {
    const body = await req.json();
    turns = (Array.isArray(body?.turns) ? body.turns : [])
      .filter((t: any) => (t?.role === "user" || t?.role === "assistant") && typeof t?.content === "string" && t.content.trim())
      .map((t: any) => ({ role: t.role, content: String(t.content).slice(0, MAX_CHARS) }))
      .slice(-MAX_TURNS);
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  // The conversation must start with a question and end with the new one.
  while (turns.length > 0 && turns[0].role !== "user") turns.shift();
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return NextResponse.json({ error: "Type a question first." }, { status: 400 });
  }

  try {
    return NextResponse.json({ answer: await askAssistant(guard.orgId, turns) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "The Anthropic API key in Vercel isn't valid. Check ANTHROPIC_API_KEY." }, { status: 502 });
    }
    if (e instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Too many questions at once — wait a minute and try again." }, { status: 429 });
    }
    if (e instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `Claude couldn't answer (${e.status ?? "error"}). Try again.` }, { status: 502 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status: 500 });
  }
}
