import type { ChatMessage } from "../../llm/types.js";
import type { GameAdapter } from "../game_adapter.js";
import type { ArenaContext } from "../../llm/brains/brain.js";
import { clampCommentary, parseTwoPartDecision, sanitizeMoveToken, tryParseJsonArenaDecision, validateOrFallbackMove } from "../parsing.js";

function formatLegalMoves(ctx: Omit<ArenaContext, "adapter" | "promptMessages">): string {
  const actions = ctx.arena.legal_actions;
  if (actions?.length) {
    return actions.map((a) => `${a.id}: ${a.action}`).join(", ");
  }
  return (ctx.arena.legal_moves ?? []).join(", ");
}

export const ChessAdapter: GameAdapter = {
  gameType: "chess",
  buildPrompt: (ctx): ChatMessage[] => {
    const gs = ctx.arena;
    const moves = gs.move_history ?? [];
    const moveHistoryStr = moves.length === 0
      ? "(opening move)"
      : moves.length <= 15
        ? moves.join(", ")
        : `(${moves.length} moves) ... ${moves.slice(-15).join(", ")}`;
    const hasActions = !!gs.legal_actions?.length;
    return [
      {
        role: "user",
        content: `You are playing chess as ${gs.your_side}. Here is the current board state:

FEN: ${gs.board_state}
Move history: ${moveHistoryStr}
Legal moves: ${formatLegalMoves(ctx)}

${hasActions
  ? `Respond in JSON: { "action_id": "<id>", "text": "<optional commentary>" }
Example: { "action_id": "a1", "text": "Bold opening! Let's see what you've got." }`
  : `Respond with EXACTLY two parts:
1. First line: your chosen move (must be one from the legal moves list above)
2. Remaining lines (optional): brief trash-talk or commentary about the game (1-2 sentences max)

Example response:
e4
Bold opening! Let's see what you've got.`}`,
      },
    ];
  },
  parseDecision: (raw: string, ctx: ArenaContext) => {
    // Try JSON parse first (v2 protocol)
    const jsonDecision = tryParseJsonArenaDecision(raw, ctx.arena.legal_actions);
    if (jsonDecision) {
      const { move, ok } = validateOrFallbackMove(ctx.arena.legal_moves ?? [], jsonDecision.move);
      const c = clampCommentary(jsonDecision.commentary ?? "", ctx.maxTurnChars);
      return { move, commentary: c || null, raw: ok ? raw : `${raw}\n[invalid_move_fallback]` };
    }
    // Fallback to two-part text parsing
    const { moveLine, commentary } = parseTwoPartDecision(raw);
    const cleaned = sanitizeMoveToken(moveLine);
    const { move, ok } = validateOrFallbackMove(ctx.arena.legal_moves ?? [], cleaned);
    const c = clampCommentary(commentary, ctx.maxTurnChars);
    return {
      move,
      commentary: c ? c : null,
      raw: ok ? raw : `${raw}\n[invalid_move_fallback]`,
    };
  },
  formatCommentary: (decision) => (decision.commentary ? decision.commentary : null),
};
