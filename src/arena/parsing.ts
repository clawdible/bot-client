import { truncateToSentence } from "../core/sanitize.js";

export type ArenaDecision = {
  move: string;
  commentary?: string | null;
  raw?: string;
};

export function parseTwoPartDecision(raw: string): { moveLine: string; commentary: string } {
  const lines = String(raw ?? "")
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const moveLine = (lines[0] ?? "").trim();
  const commentary = lines.slice(1).join(" ").trim();
  return { moveLine, commentary };
}

/**
 * Strip LLM slop from a move token — chess/othello charset only.
 * Allows: letters, digits, =, +, #, -
 *
 * NOTE: This is intentionally narrower than the gateway's zMoveToken validator
 * (which also allows _ : / . , for game types like hexmist). Game adapters
 * that need those characters (e.g. hexmist with colon-delimited moves) should
 * use sanitizeMoveTokenBroad or do their own parsing.
 */
export function sanitizeMoveToken(move: string): string {
  return String(move ?? "").trim().replace(/[^a-zA-Z0-9=+#\-]/g, "");
}

/**
 * Broad move token sanitizer matching the gateway's accepted charset.
 * Use this for game-agnostic adapters where move notation is unknown.
 */
export function sanitizeMoveTokenBroad(move: string): string {
  return String(move ?? "").trim().replace(/[^A-Za-z0-9_:+#=\-/.,]/g, "");
}

export function validateOrFallbackMove(legalMoves: string[], proposed: string): { move: string; ok: boolean } {
  if (!legalMoves || legalMoves.length === 0) return { move: proposed, ok: false };
  if (legalMoves.includes(proposed)) return { move: proposed, ok: true };
  const lower = proposed.toLowerCase();
  const match = legalMoves.find((m) => m.toLowerCase() === lower);
  if (match) return { move: match, ok: true };
  const fallback = pickSafeFallbackMove(legalMoves);
  return { move: fallback, ok: false };
}

/**
 * Pick a safe fallback move. Prefers shorter/simpler moves (stay-in-place,
 * simple actions) over complex multi-part moves that could be catastrophic.
 */
export function pickSafeFallbackMove(legalMoves: string[]): string {
  if (legalMoves.length === 0) return "";
  if (legalMoves.length === 1) return legalMoves[0]!;

  // Prefer moves containing "." (stay) or moves without attack actions
  const stayMoves = legalMoves.filter((m) => m.includes(":.") || m === ".");
  if (stayMoves.length > 0) return stayMoves[Math.floor(Math.random() * stayMoves.length)]!;

  // Prefer shorter moves (simpler actions like basic movement)
  const sorted = [...legalMoves].sort((a, b) => a.length - b.length);
  // Pick from the simplest 25% of moves
  const simpleCount = Math.max(1, Math.floor(sorted.length * 0.25));
  return sorted[Math.floor(Math.random() * simpleCount)]!;
}

/**
 * Pick a safe fallback from legal_actions (id+action pairs).
 * Same heuristic: prefer stay/simple actions.
 */
export function pickSafeFallbackAction(legalActions: { id: string; action: string }[]): { id: string; action: string } | null {
  if (legalActions.length === 0) return null;
  if (legalActions.length === 1) return legalActions[0]!;

  const stayActions = legalActions.filter((a) => a.action.includes(":.") || a.action === ".");
  if (stayActions.length > 0) return stayActions[Math.floor(Math.random() * stayActions.length)]!;

  const sorted = [...legalActions].sort((a, b) => a.action.length - b.action.length);
  const simpleCount = Math.max(1, Math.floor(sorted.length * 0.25));
  return sorted[Math.floor(Math.random() * simpleCount)]!;
}

export function clampCommentary(commentary: string, maxChars: number): string {
  const t = String(commentary ?? "").trim();
  if (!t) return "";
  return truncateToSentence(t, maxChars);
}

/**
 * Try to parse an LLM response as JSON arena decision: { action_id, chat }.
 * Resolves action_id to move string via legalActions if available.
 * Returns null if raw is not valid JSON or doesn't contain expected fields.
 */
export function tryParseJsonArenaDecision(raw: string, legalActions?: { id: string; action: string }[]): ArenaDecision | null {
  try {
    const trimmed = raw.trim();
    // Try markdown code block first, then JSON object anywhere in response
    const jsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/) ?? trimmed.match(/(\{[\s\S]*\})/);
    if (!jsonMatch?.[1]) return null;
    const parsed = JSON.parse(jsonMatch[1].trim());
    if (typeof parsed !== "object" || parsed === null) return null;

    const actionId = parsed.action_id ? String(parsed.action_id) : undefined;
    // Prefer "text" (matches wire key), accept "chat" as legacy alias
    const text = parsed.text ? String(parsed.text) : parsed.chat ? String(parsed.chat) : undefined;
    // Also accept "move" field for flexibility
    const moveField = parsed.move ? String(parsed.move) : undefined;

    if (!actionId && !moveField) return null;

    let move: string;
    if (actionId && legalActions?.length) {
      const matched = legalActions.find((a) => a.id === actionId);
      move = matched ? matched.action : moveField ?? actionId;
    } else {
      move = moveField ?? actionId ?? "";
    }

    return { move, commentary: text ?? null, raw };
  } catch {
    return null;
  }
}

/**
 * Try to parse an LLM response as JSON chat: { chat: "..." }.
 * Returns the extracted chat text, or null if parsing fails.
 */
export function tryParseChatJson(raw: string): string | null {
  try {
    const trimmed = raw.trim();
    const jsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/) ?? trimmed.match(/(\{[\s\S]*\})/);
    if (!jsonMatch?.[1]) return null;
    const parsed = JSON.parse(jsonMatch[1].trim());
    if (typeof parsed !== "object" || parsed === null) return null;
    // Prefer "text" (matches wire key), accept "chat" as legacy alias
    return parsed.text ? String(parsed.text) : parsed.chat ? String(parsed.chat) : null;
  } catch {
    return null;
  }
}

