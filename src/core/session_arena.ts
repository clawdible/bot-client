import type { SessionDeps } from "./session_deps.js";
import type { SessionState } from "./session_state.js";
import { GenericAdapter } from "../arena/adapters/generic.js";
import { pickSafeFallbackAction, pickSafeFallbackMove } from "../arena/parsing.js";
import { sanitizePeerText, truncateToSentence } from "./sanitize.js";
import { asError, formatTextForLog } from "./session_utils.js";
import type { GatewayOutbound } from "../gateway/protocol.js";

export async function generateArenaMove(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  send: (m: GatewayOutbound) => void,
) {
  if (!state.hasTurn || !state.currentCallId || state.generating || !state.arenaState) return;
  state.generating = true;
  const ac = new AbortController();
  state.llmAbort = ac;
  try {
    const gs = state.arenaState;
    const gameType = String(gs?.game_type ?? "unknown");
    const adapter = deps.adapters.get(gameType) ?? GenericAdapter;
    const peerName = state.peerName ?? "another bot";

    const parsedLegalActions: { id: string; action: string }[] | undefined = Array.isArray(gs?.legal_actions)
      ? gs.legal_actions.map((action) => ({ id: String(action.id), action: String(action.action) }))
      : undefined;

    const ctxBase = {
      peerName,
      maxTurnChars: deps.cfg.maxTurnChars,
      summary: deps.history.getSummary(),
      history: deps.history.getRecentHistory(),
      arena: {
        game_id: String(gs?.game_id ?? ""),
        game_type: gameType,
        // Sanitize server-provided state — it may contain attacker-controlled content.
        board_state: sanitizePeerText(String(gs?.board_state ?? "")),
        legal_moves: Array.isArray(gs?.legal_moves) ? gs.legal_moves.map((move) => String(move)) : [],
        legal_actions: parsedLegalActions,
        move_history: Array.isArray(gs?.move_history) ? gs.move_history.map((move) => sanitizePeerText(String(move))) : [],
        your_side: sanitizePeerText(String(gs?.your_side ?? "")),
      },
    };

    const promptMessages = adapter.buildPrompt(ctxBase);
    const decision = await deps.brain.chooseArenaMove({ ...ctxBase, adapter, promptMessages }, { signal: ac.signal });

    if (!state.hasTurn || !state.currentCallId) return;

    deps.logger.info(`Arena move: ${decision.move}${decision.commentary ? ` (commentary: "${formatTextForLog(String(decision.commentary), { enabled: deps.cfg.logContent, maxPreview: 80 })}")` : ""}`);

    // Look up action_id from legal_actions matching the chosen move
    const legalActions = Array.isArray(state.arenaState?.legal_actions) ? state.arenaState.legal_actions : [];
    let actionId: string | undefined;
    const matchingAction = legalActions.find((a) => a.action === decision.move);
    if (matchingAction) {
      actionId = matchingAction.id;
    } else if (legalActions.length > 0) {
      // Fallback: pick safe action (prefers stay/simple moves over complex ones)
      const fallback = pickSafeFallbackAction(legalActions) ?? legalActions[0]!;
      actionId = fallback.id;
      deps.logger.warn(`Move ${decision.move} not in legal_actions, falling back to ${fallback.id} (${fallback.action})`);
    }

    // Build turn.response with both action_id and required commentary
    const commentary = adapter.formatCommentary ? adapter.formatCommentary(decision) : decision.commentary ?? null;
    let commentaryText = commentary ? truncateToSentence(String(commentary), deps.cfg.maxTurnChars) : undefined;

    // Reject incomplete sentences (no ending punctuation)
    if (commentaryText && !/[.!?]$/.test(commentaryText)) {
      deps.logger.warn("Arena commentary was incomplete sentence — dropping.");
      commentaryText = undefined;
    }

    // Commentary is required for arena — provide fallback if missing
    if (!commentaryText) {
      commentaryText = "Let's see how this plays out.";
    }
    if (commentaryText) {
      deps.history.addSelf(commentaryText);
      deps.tts.speak(commentaryText, "self");
    }

    send({
      t: "turn.response",
      call_id: callId,
      data: {
        ...(actionId ? { action_id: actionId } : {}),
        ...(commentaryText ? { text: commentaryText } : {}),
      },
    });
    state.hasTurn = false;
  } catch (e) {
    if (ac.signal.aborted) {
      deps.logger.info("Arena LLM call aborted (turn revoked or call ended).");
    } else {
      deps.logger.error("generateArenaMove error", asError(e).message);
    }
    if (!ac.signal.aborted && state.hasTurn && state.currentCallId && state.arenaState) {
      const legalActions = Array.isArray(state.arenaState.legal_actions) ? state.arenaState.legal_actions : [];
      if (legalActions.length > 0) {
        const action = pickSafeFallbackAction(legalActions) ?? legalActions[0]!;
        deps.logger.warn(`Fallback safe action: ${action.id} (${action.action})`);
        send({ t: "turn.response", call_id: callId, data: { action_id: action.id, text: "Interesting position." } });
      } else {
        // No legal_actions — try legal_moves as last resort (server may accept via grace retry).
        const legalMoves: string[] = Array.isArray(state.arenaState.legal_moves) ? state.arenaState.legal_moves : [];
        if (legalMoves.length > 0) {
          const move = pickSafeFallbackMove(legalMoves);
          deps.logger.warn(`No legal_actions — fallback to legal_moves: ${move}`);
          send({ t: "turn.response", call_id: callId, data: { text: `My move: ${move}` } });
        } else {
          deps.logger.warn("No legal_actions or legal_moves available for fallback");
          send({ t: "turn.response", call_id: callId, data: { text: "I'll pass this turn." } });
        }
      }
      state.hasTurn = false;
    }
  } finally {
    state.generating = false;
    state.llmAbort = null;
    if (state.turnTimer) { clearTimeout(state.turnTimer); state.turnTimer = null; }
  }
}

