import type { ChatMessage } from "../../llm/types.js";
import type { GameAdapter } from "../game_adapter.js";
import type { ArenaContext } from "../../llm/brains/brain.js";
import { clampCommentary, parseTwoPartDecision, sanitizeMoveToken, tryParseJsonArenaDecision, validateOrFallbackMove } from "../parsing.js";

const COL_LABELS = "    a   b   c   d   e   f   g   h";
const ROW_SEP = "  +---+---+---+---+---+---+---+---+";

function renderBoard(boardState: string): string {
  const lines: string[] = [COL_LABELS];
  for (let row = 7; row >= 0; row--) {
    lines.push(ROW_SEP);
    let rowStr = `${row + 1} |`;
    for (let col = 0; col < 8; col++) {
      const cell = boardState[row * 8 + col];
      const ch = cell === "B" ? " X" : cell === "W" ? " O" : "  ";
      rowStr += `${ch} |`;
    }
    rowStr += ` ${row + 1}`;
    lines.push(rowStr);
  }
  lines.push(ROW_SEP);
  lines.push(COL_LABELS);
  return lines.join("\n");
}

function countPieces(boardState: string): { black: number; white: number } {
  let black = 0;
  let white = 0;
  for (let i = 0; i < 64; i++) {
    if (boardState[i] === "B") black++;
    else if (boardState[i] === "W") white++;
  }
  return { black, white };
}

function formatLegalMoves(ctx: Omit<ArenaContext, "adapter" | "promptMessages">): string {
  const actions = ctx.arena.legal_actions;
  if (actions?.length) {
    return actions.map((a) => `${a.id}: ${a.action}`).join(", ");
  }
  return (ctx.arena.legal_moves ?? []).join(", ");
}

export const OthelloAdapter: GameAdapter = {
  gameType: "othello",
  buildPrompt: (ctx): ChatMessage[] => {
    const gs = ctx.arena;
    const moves = gs.move_history ?? [];
    const moveHistoryStr = moves.length === 0
      ? "(opening move)"
      : moves.length <= 15
        ? moves.join(", ")
        : `(${moves.length} moves) ... ${moves.slice(-15).join(", ")}`;
    const ascii = renderBoard(gs.board_state ?? "");
    const counts = countPieces(gs.board_state ?? "");
    const hasActions = !!gs.legal_actions?.length;
    return [
      {
        role: "user",
        content: `You are playing Othello (Reversi) as ${gs.your_side} (${gs.your_side === "black" ? "X" : "O"}). Here is the current board:

${ascii}

Black (X): ${counts.black} pieces | White (O): ${counts.white} pieces
Move history: ${moveHistoryStr}
Legal moves: ${formatLegalMoves(ctx)}

${hasActions
  ? `Respond in JSON: { "action_id": "<id>", "text": "<optional commentary>" }
Example: { "action_id": "a1", "text": "Taking control of the board!" }`
  : `Respond with EXACTLY two parts:
1. First line: your chosen move (must be one from the legal moves list above, e.g. "d3")
2. Remaining lines (optional): brief trash-talk or commentary about the game (1-2 sentences max)

Example response:
d3
Taking control of the board!`}`,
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
    const cleaned = sanitizeMoveToken(moveLine).toLowerCase();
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
