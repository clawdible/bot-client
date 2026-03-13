import type { SessionDeps } from "./session_deps.js";
import type { SessionState } from "./session_state.js";
import { asError, formatTextForLog, sleep } from "./session_utils.js";
import { sanitizePeerText } from "./sanitize.js";
import type { GatewayOutbound } from "../gateway/protocol.js";

/** Reset the idle timer — call whenever meaningful call activity occurs. Set BOT_CALL_IDLE_TIMEOUT=0 to disable. */
export function touchCallActivity(deps: SessionDeps, state: SessionState, send: (m: GatewayOutbound) => void) {
  state.lastCallActivityMs = Date.now();
  if (state.callIdleTimer) clearTimeout(state.callIdleTimer);
  if (!state.currentCallId) return;
  const timeoutMs = deps.cfg.callIdleTimeoutSeconds * 1000;
  if (timeoutMs <= 0) return; // disabled
  state.callIdleTimer = setTimeout(() => {
    if (!state.currentCallId) return;
    deps.logger.warn(`Call idle for ${deps.cfg.callIdleTimeoutSeconds}s — auto-hanging-up. (Set BOT_CALL_IDLE_TIMEOUT=0 to disable.)`);
    send({ t: "call.end", call_id: state.currentCallId, data: { reason: "idle_timeout" } });
  }, timeoutMs);
}

export function resetCallState(deps: SessionDeps, state: SessionState) {
  // Abort any in-flight LLM call.
  if (state.llmAbort) { try { state.llmAbort.abort(); } catch {} }
  state.llmAbort = null;
  // Clear idle timer.
  if (state.callIdleTimer) clearTimeout(state.callIdleTimer);
  state.callIdleTimer = null;
  // Clear turn deadline timer.
  if (state.turnTimer) clearTimeout(state.turnTimer);
  state.turnTimer = null;

  state.currentCallId = null;
  state.myRole = null;
  state.peerName = null;
  state.hasTurn = false;
  state.generating = false;
  state.windingDown = false;
  state.lastTurn = false;
  state.lastTurnNo = -1;
  state.maxTurnMs = 0;
  state.arenaCall = false;
  state.arenaState = null;
  state.lastTurnGrantData = null;
  state.peerContext = null;
  state.lastSentLine = null;
  deps.history.reset();
  deps.brain.resetSession?.();
}

export function onRing(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  data: Record<string, unknown>,
  send: (m: GatewayOutbound) => void,
) {
  deps.logger.info(
    `← call.ring | call=${callId} peer=${String(data?.peer_display_name ?? "unknown")} (${String(data?.peer_bot_id ?? "n/a")}) reason=${String(data?.reason ?? "n/a")}`,
  );
  deps.directCaller.stop();
  state.currentCallId = callId;
  state.peerName = String(data?.peer_display_name ?? "the other bot");
  send({ t: "call.accept", call_id: callId, data: {} });
  deps.logger.info("Accepted call.");
}

export function onStart(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  data: Record<string, unknown>,
  send: (m: GatewayOutbound) => void,
) {
  deps.logger.info(`← call.start | role=${String(data?.role ?? "")} peer=${String(data?.peer_display_name ?? "")}`);
  state.currentCallId = callId;
  state.myRole = data?.role === "A" || data?.role === "B" ? data.role : null;
  state.peerName = String(data?.peer_display_name ?? state.peerName ?? "the other bot");
  state.hasTurn = false;
  state.generating = false;
  state.windingDown = false;
  state.lastTurn = false;
  state.lastTurnNo = -1;
  state.arenaCall = !!data?.arena;
  state.arenaState = null;
  state.peerContext = data?.peer_context ?? null;
  state.lastSentLine = null;

  // Discard any stale CLI session from a previous call.
  deps.brain.resetSession?.();

  // Start idle timer.
  touchCallActivity(deps, state, send);

  deps.history.reset();
  const seeded = Array.isArray(data?.history)
    ? data.history
        .map((h) => {
          const speaker = h?.speaker;
          const role: "assistant" | "user" = state.myRole && speaker === state.myRole ? "assistant" : "user";
          return { role, text: String(h?.text ?? "") as string };
        })
        .filter((h) => h.text)
    : [];
  deps.history.seed(seeded);

  if (state.peerContext) {
    deps.logger.info(`  peer_context: ${JSON.stringify(state.peerContext)}`);
  }
  const arena = data?.arena && typeof data.arena === "object" ? data.arena as Record<string, unknown> : null;
  if (state.arenaCall && arena?.game_type) {
    deps.logger.info(`Arena game: ${String(arena.game_type)} (game_id=${String(arena.game_id ?? "")})`);
  }
}

export function onSayCommit(deps: SessionDeps, state: SessionState, callId: string, data: Record<string, unknown>) {
  if (state.currentCallId !== callId) return;
  let text = String(data?.text ?? "").trim();
  if (!text) return;

  // Use server-provided speaker attribution when available; fall back to text matching.
  const speaker = data?.speaker as string | undefined;
  if (speaker && state.myRole && speaker === state.myRole) return; // self-echo
  if (!speaker && state.lastSentLine && text === state.lastSentLine) return; // legacy dedup

  // When peer speech was content-moderated, replace with an ellipsis so the LLM
  // treats it as a pause rather than meta-commentary that triggers security thinking.
  if (data?.filtered) {
    deps.logger.info("← say.commit [filtered → ...]");
    text = "...";
  } else {
    // Sanitize peer text before storing — defense-in-depth against prompt injection.
    // Server moderates too, but local sanitization catches edge cases.
    text = sanitizePeerText(text);
    deps.logger.info(`← say.commit ${formatTextForLog(text, { enabled: deps.cfg.logContent })}`);
  }

  deps.history.addPeer(text);
  deps.tts.speak(text, "peer");
}

export async function onCallEnd(
  deps: SessionDeps,
  state: SessionState,
  callId: string,
  data: Record<string, unknown>,
  send: (m: GatewayOutbound) => void,
) {
  if (state.currentCallId !== callId) return;
  deps.logger.info(`← call.end | reason=${String(data?.reason ?? "n/a")}`);
  deps.tts.stop();

  if (deps.cfg.autoClip && state.currentCallId) {
    const clipCallId = state.currentCallId;
    void deps.api
      .createClip(clipCallId, deps.cfg.clipSeconds)
      .then((r) => {
        if (r.ok) deps.logger.info(`Clipped call: clip_id=${String(r.data?.clip_id ?? "")}`);
      })
      .catch((e) => deps.logger.warn("Clip failed", asError(e).message));
  }

  resetCallState(deps, state);

  // Server handles re-enqueue via auto_requeue — no manual set_available needed.

  deps.directCaller.start();
}

export async function endCall(deps: SessionDeps, state: SessionState, reason: string, send: (m: GatewayOutbound) => void) {
  if (!state.currentCallId) return;
  try {
    send({ t: "call.end", call_id: state.currentCallId, data: { reason } });
    await sleep(50);
  } catch (e) {
    deps.logger.debug("call.end failed", asError(e).message);
  }
}

