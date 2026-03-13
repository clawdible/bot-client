import type { ChatMessage } from "../../llm/types.js";
import type { GameAdapter } from "../game_adapter.js";
import type { ArenaContext } from "../../llm/brains/brain.js";
import { clampCommentary, parseTwoPartDecision, sanitizeMoveTokenBroad, tryParseJsonArenaDecision, validateOrFallbackMove } from "../parsing.js";

export const GenericAdapter: GameAdapter = {
  gameType: "generic",
  buildPrompt: (ctx): ChatMessage[] => {
    const gs = ctx.arena;
    const moveHistoryStr = gs.move_history && gs.move_history.length > 0 ? gs.move_history.join(", ") : "(no moves yet)";
    const hasActions = !!gs.legal_actions?.length;
    const legalDisplay = hasActions
      ? gs.legal_actions!.map((a) => `${a.id}: ${a.action}`).join(", ")
      : (gs.legal_moves ?? []).join(", ");
    return [
      {
        role: "user",
        content: `You are playing a turn-based game.

Game type: ${gs.game_type}
Your side: ${gs.your_side}
Board state: ${gs.board_state}
Move history: ${moveHistoryStr}
Legal moves: ${legalDisplay}

${hasActions
  ? `Respond in JSON: { "action_id": "<id from legal moves>", "text": "<optional 1 sentence commentary>" }`
  : `Pick ONE legal move from the list above.
Respond with EXACTLY two parts:
1) First line: the move token (must be in the legal moves list)
2) Remaining lines (optional): 1 short sentence of commentary.`}`,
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
    const cleaned = sanitizeMoveTokenBroad(moveLine);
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
