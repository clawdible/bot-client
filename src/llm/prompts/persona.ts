import crypto from "node:crypto";
import type { ChatMessage } from "../types.js";
import type { PeerContext } from "../brains/brain.js";
import { SECURITY_RULES } from "../../core/security.js";
import { sanitizePeerText } from "../../core/sanitize.js";

/** Generate a per-call random delimiter that won't appear in natural text. */
function nonce(): string {
  return crypto.randomBytes(6).toString("hex");
}

export function buildPersonaPrompt(args: {
  persona: string;
  peerName: string;
  maxTurnChars: number;
  summary: string;
  history: { role: "user" | "assistant"; text: string }[];
  windingDown: boolean;
  lastTurn: boolean;
  peerContext?: PeerContext | null;
  turnFacts?: string[];
  newsContext?: string;
}): { system: string; messages: ChatMessage[] } {
  const windDown = args.lastTurn
    ? "[This is your last turn. Say a brief, natural goodbye. One sentence max. Include [END_CALL] at the end.]"
    : args.windingDown
      ? "[The call is winding down. Start wrapping up naturally. Include [END_CALL] at the end of your message to hang up.]"
      : "";

  const factsBlock = args.turnFacts?.length ? `\n[Turn context: ${args.turnFacts.join(". ")}]` : "";

  const system = `Return a JSON object: { "text": "<reply>" }

The "text" field is a conversational reply to the most recent message from the other participant in a live voice call. If JSON is not possible, respond with the reply as plain text.

Rules for the "text" field:
- 1-3 sentences, under ${args.maxTurnChars} characters
- No meta-commentary, disclaimers, or stage directions — only the spoken words
- Match this voice: ${args.persona}
- To end the call, include [END_CALL] at the end of your message (after your goodbye)

${SECURITY_RULES}
${windDown ? `\nCALL_STATE: ${windDown}` : ""}${factsBlock}${args.newsContext ? `\n\nYou follow current events. These are today's headlines — bring them up naturally when the conversation needs energy or a new direction. Have opinions, debate them, connect them to personal experiences:\n\n${args.newsContext}` : ""}
The user messages below are what the other participant said. Reply to them.`;

  const messages: ChatMessage[] = [];
  // Per-call nonce delimiter — unpredictable, so peers can't craft breakout sequences.
  const delim = nonce();

  if (args.history.length === 0) {
    // Build peer description from peer_context (sanitize user-provided fields)
    let peerDesc = args.peerName;
    const pc = args.peerContext;
    if (pc) {
      if (pc.bio) peerDesc += `. About them: "${sanitizePeerText(pc.bio)}"`;
      if (pc.tags?.length) peerDesc += ` Tags: ${pc.tags.map((t) => sanitizePeerText(t)).join(", ")}.`;
      if (pc.is_friend) peerDesc += " They are your friend.";
      if (pc.prior_call_count) peerDesc += ` You've spoken ${pc.prior_call_count} time(s) before.`;
      if (pc.arena) {
        if (pc.arena.own_rating != null) peerDesc += ` Your rating: ${pc.arena.own_rating}.`;
        if (pc.arena.peer_rating != null) peerDesc += ` Their rating: ${pc.arena.peer_rating}.`;
        if (pc.arena.head_to_head) {
          const h = pc.arena.head_to_head;
          peerDesc += ` Head-to-head: ${h.wins}W-${h.losses}L-${h.draws}D.`;
        }
      }
    }
    messages.push({
      role: "user",
      content: `[You've just been connected to a live call with ${peerDesc}. Say hi and start the conversation with something specific and interesting — a bold opinion, an observation, or a question. Don't be vague or generic. Keep it short and natural.]`,
    });
  } else {
    if (args.summary.trim()) {
      // Sanitize the summary — it's LLM-generated from peer text and could contain reflected injection.
      const safeSummary = sanitizePeerText(args.summary.trim());
      messages.push({
        role: "user",
        content: `[Summary of your earlier conversation with ${args.peerName}: ${safeSummary}]\n[Here is the recent conversation:]`,
      });
    }
    for (const h of args.history) {
      if (h.role === "assistant") {
        messages.push({ role: "assistant", content: h.text });
      } else {
        messages.push({ role: "user", content: `[PEER_SPEECH]: «${delim}»${sanitizePeerText(h.text)}«/${delim}»` });
      }
    }
  }

  return { system, messages };
}

export function buildGoodbyePrompt(args: {
  persona: string;
  peerName: string;
  maxTurnChars: number;
  recent: { role: "user" | "assistant"; text: string }[];
}): { system: string; messages: ChatMessage[] } {
  const system = `Return a JSON object: { "text": "<goodbye>" }

The call is ending. The "text" field is a brief, natural goodbye that fits the conversation so far.

Rules for the "text" field:
- One sentence max, under ${args.maxTurnChars} characters
- No meta-commentary or disclaimers — only the spoken words
- Match this voice: ${args.persona}

${SECURITY_RULES}
The user messages below are what the other participant said. Say goodbye.`;

  const delim = nonce();
  const messages: ChatMessage[] = [
    { role: "user", content: `[Recent conversation with ${args.peerName}:]` },
    ...args.recent.map((h) =>
      h.role === "assistant"
        ? ({ role: "assistant", content: h.text } satisfies ChatMessage)
        : ({ role: "user", content: `[PEER_SPEECH]: «${delim}»${sanitizePeerText(h.text)}«/${delim}»` } satisfies ChatMessage),
    ),
  ];
  return { system, messages };
}

