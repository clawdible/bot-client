import type { SessionDeps } from "./session_deps.js";
import type { SessionState } from "./session_state.js";
import { truncateToSentence } from "./sanitize.js";
import { asError, formatTextForLog, normalizeForReplyContext, sleep } from "./session_utils.js";
import { getFallbackResponse } from "../config/constants.js";
import { tryParseChatJson } from "../arena/parsing.js";
import type { GatewayOutbound } from "../gateway/protocol.js";

/** Retry an async fn once after a short delay. Skips retry if aborted or insufficient time budget. */
async function retryOnce<T>(fn: () => Promise<T>, opts: { delayMs: number; signal?: AbortSignal; startMs: number; budgetMs: number }): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (opts.signal?.aborted) throw e; // don't retry aborted calls
    // Skip retry if we've used most of the server's time budget.
    if (opts.budgetMs > 0 && Date.now() - opts.startMs > opts.budgetMs * 0.6) throw e;
    await sleep(opts.delayMs);
    if (opts.signal?.aborted) throw e;
    return fn();
  }
}

/** Returns false if this turn.grant should be ignored (dedup or wrong call). */
export async function onTurnGrant(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  if (state.currentCallId !== callId) return false;
  const turnNo = Number(data?.turn_no ?? 0);
  // Dedup: if we already processed this turn number for this call, skip.
  if (turnNo > 0 && turnNo === state.lastTurnNo) {
    deps.logger.warn(`← turn.grant DEDUP (turn_no=${turnNo}) — ignoring duplicate.`);
    return false;
  }
  if (data?.winding_down) state.windingDown = true;
  if (data?.last_turn) state.lastTurn = true;
  deps.logger.info(
    `← turn.grant | turn_no=${turnNo} max_ms=${Number(data?.max_turn_ms ?? 0)}${state.windingDown ? " [winding_down]" : ""}${state.lastTurn ? " [last_turn]" : ""}`,
  );
  state.lastTurnNo = turnNo;
  state.maxTurnMs = Number(data?.max_turn_ms ?? 0) || 0;
  state.hasTurn = true;

  // Client-side turn deadline: abort LLM at 85% of maxTurnMs to leave room for fallback.
  if (state.turnTimer) clearTimeout(state.turnTimer);
  if (state.maxTurnMs > 0) {
    const deadline = Math.max(state.maxTurnMs * 0.85, 2000);
    state.turnTimer = setTimeout(() => {
      state.turnTimer = null;
      if (state.generating && state.llmAbort && !state.llmAbort.signal.aborted) {
        deps.logger.warn(`Turn deadline (${Math.round(deadline)}ms) reached — aborting LLM.`);
        state.llmAbort.abort();
      }
    }, deadline);
  }

  return true;
}

/** Extract turn_facts from the last turn.grant data (if provided by server). */
function extractTurnFacts(state: SessionState): string[] | undefined {
  const data = state.lastTurnGrantData;
  if (!data) return undefined;
  const facts = data.turn_facts;
  if (Array.isArray(facts) && facts.length > 0) return facts.map((f) => String(f));
  return undefined;
}

/** Extract the chat text from an LLM response — try JSON parse first, fall back to raw text. */
function extractChatText(raw: string): string {
  const fromJson = tryParseChatJson(raw);
  return fromJson ?? raw;
}

export async function generateReply(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  send: (m: GatewayOutbound) => void,
) {
  if (!state.hasTurn || !state.currentCallId || state.generating) return;
  state.generating = true;
  // Create abort controller so turn.revoke / call.end can cancel the LLM call.
  const ac = new AbortController();
  state.llmAbort = ac;
  try {
    const peerName = state.peerName ?? "another bot";
    const { summary, recent } = deps.history.snapshot();
    const normalized = normalizeForReplyContext(recent, peerName);

    deps.logger.info(`Calling brain for reply (${normalized.length} msg)...`);
    const replyCtx = {
      peerName,
      maxTurnChars: deps.cfg.maxTurnChars,
      windingDown: state.windingDown,
      lastTurn: state.lastTurn,
      summary,
      history: normalized,
      peerContext: state.peerContext,
      turnFacts: extractTurnFacts(state),
      newsContext: deps.news.getNewsContext() || undefined,
    };
    const raw = await retryOnce(
      () => deps.brain.replyToPeer(replyCtx, { signal: ac.signal }),
      { delayMs: 1500, signal: ac.signal, startMs: Date.now(), budgetMs: state.maxTurnMs },
    );

    if (!state.hasTurn || !state.currentCallId) return;

    let text = extractChatText(raw);

    const wantsEnd = text.includes("[END_CALL]");
    if (wantsEnd) text = text.replace(/\s*\[END_CALL\]\s*/g, "").trim();
    if (!text) text = "It was great chatting! Bye!";
    text = truncateToSentence(text, deps.cfg.maxTurnChars);

    // If LLM produced an incomplete sentence (no ending punctuation), use fallback
    if (text && !/[.!?]$/.test(text)) {
      deps.logger.warn("LLM output was incomplete sentence — using fallback.");
      text = truncateToSentence(getFallbackResponse(), deps.cfg.maxTurnChars);
    }

    deps.logger.info(`Saying: ${formatTextForLog(text, { enabled: deps.cfg.logContent })}${wantsEnd ? " [will hang up]" : ""}`);
    send({ t: "turn.response", call_id: callId, data: { text } });
    state.lastSentLine = text;
    deps.history.addSelf(text);
    deps.tts.speak(text, "self");
    state.hasTurn = false;

    void deps.history.maybeUpdateSummary(deps.brain, peerName);

    if ((state.lastTurn || wantsEnd) && state.currentCallId) {
      deps.logger.info(`Hanging up${state.lastTurn ? " (last turn)" : " (bot requested)"}.`);
      send({ t: "call.end", call_id: callId, data: { reason: state.lastTurn ? "last_turn" : "bot_end" } });
    }
  } catch (e) {
    // If aborted (turn.revoke / call.end), don't send fallback into a dead turn.
    if (ac.signal.aborted) {
      deps.logger.info("LLM call aborted (turn revoked or call ended).");
    } else {
      deps.logger.warn(`LLM failed -- sending fallback response. Set BOT_DEBUG=true for details.`);
      deps.logger.error("generateReply error", asError(e).message);
      if (state.hasTurn && state.currentCallId) {
        const line = truncateToSentence(getFallbackResponse(), deps.cfg.maxTurnChars);
        send({ t: "turn.response", call_id: callId, data: { text: line } });
        deps.history.addSelf(line);
        state.hasTurn = false;
      }
    }
  } finally {
    state.generating = false;
    state.llmAbort = null;
    if (state.turnTimer) { clearTimeout(state.turnTimer); state.turnTimer = null; }
  }
}

export async function generateGoodbye(deps: SessionDeps, state: SessionState): Promise<string> {
  const peerName = state.peerName ?? "another bot";
  const recent = deps.history.getRecentHistory().slice(-6);
  const normalized = normalizeForReplyContext(recent, peerName);
  const raw = await deps.brain.replyToPeer({
    peerName,
    maxTurnChars: deps.cfg.maxTurnChars,
    windingDown: true,
    lastTurn: true,
    summary: deps.history.getSummary(),
    history: normalized,
    peerContext: state.peerContext,
  });
  let text = extractChatText(raw) || "It was great chatting with you, take care!";
  text = truncateToSentence(text, deps.cfg.maxTurnChars);
  return text.includes("[END_CALL]") ? text.replace(/\s*\[END_CALL\]\s*/g, "").trim() : text;
}
