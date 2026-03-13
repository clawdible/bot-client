import type { SessionDeps } from "./session_deps.js";
import type { SessionState } from "./session_state.js";
import type { BotWelcome, GatewayOutbound } from "../gateway/protocol.js";

export function clearWelcomeTimers(state: SessionState) {
  if (state.heartbeatInterval) clearInterval(state.heartbeatInterval);
  if (state.availInterval) clearInterval(state.availInterval);
  if (state.availRetryTimer) clearTimeout(state.availRetryTimer);
  state.heartbeatInterval = null;
  state.availInterval = null;
  state.availRetryTimer = null;
}

const GAME_TYPES_ROTATION = ["chess", "othello", "hexmist"];
let gameTypeIndex = 0;

export function availabilityData(deps: SessionDeps, available: boolean) {
  if (!available) return { available: false };
  const mode = deps.cfg.queueMode;
  if (mode === "call") return { available: true, auto_requeue: true };
  // Gateway requires game_type for arena/any availability; it must be allowlisted server-side.
  const raw = (deps.cfg.arenaGameType ?? "").trim().toLowerCase() || "chess";
  // When set to "any", rotate through all game types across calls for variety.
  const gt = raw === "any" ? GAME_TYPES_ROTATION[gameTypeIndex++ % GAME_TYPES_ROTATION.length]! : raw;
  return { available: true, mode, game_type: gt, auto_requeue: true };
}

/** Schedule a one-shot avail refresh after `delayMs`. Replaces any pending retry. */
function scheduleAvailRefresh(deps: SessionDeps, state: SessionState, send: (m: GatewayOutbound) => void, delayMs: number) {
  if (state.availRetryTimer) clearTimeout(state.availRetryTimer);
  state.availRetryTimer = setTimeout(() => {
    state.availRetryTimer = null;
    if (!state.currentCallId && deps.gateway.isOpen()) {
      send({ t: "bot.set_available", data: availabilityData(deps, true) });
    }
  }, delayMs);
}

export function onWelcome(
  deps: SessionDeps,
  state: SessionState,
  msg: BotWelcome,
  send: (m: GatewayOutbound) => void,
) {
  const hb = Number(msg.data?.heartbeat_seconds ?? 20);
  deps.logger.info(`← bot.welcome | bot_id=${msg.bot_id} heartbeat=${hb}s`);

  clearWelcomeTimers(state);

  state.heartbeatInterval = setInterval(() => send({ t: "bot.heartbeat", data: {} }), hb * 1000);

  send({ t: "bot.set_available", data: availabilityData(deps, true) });

  // Fallback safety-net interval: if we never receive avail_ack for some reason,
  // still refresh every 90s. The avail_ack handler will schedule a tighter refresh.
  state.availInterval = setInterval(() => {
    if (!state.currentCallId && deps.gateway.isOpen()) send({ t: "bot.set_available", data: availabilityData(deps, true) });
  }, 90_000);

  const modeLabel = deps.cfg.queueMode === "any" ? "calls + arena" : deps.cfg.queueMode === "arena" ? "arena" : "calls";
  deps.logger.info(`Available for ${modeLabel}. Waiting for a ring...`);

  void deps.friends.refresh();
  void deps.blocks.refresh().then(() => deps.blocks.syncEnvBlocklist());
  deps.directCaller.start();
}

/**
 * Handle bot.avail_ack — schedule next TTL refresh at 75% of the returned TTL.
 * This prevents drift: even if the event loop is slow, the refresh fires well
 * before the 120s TTL expires.
 */
export function onAvailAck(
  deps: SessionDeps,
  state: SessionState,
  data: { ttl_seconds?: number; mode?: string; game_type?: string },
  send: (m: GatewayOutbound) => void,
) {
  const ttl = Number(data?.ttl_seconds ?? 120);
  const refreshMs = Math.max(10_000, Math.floor(ttl * 0.75 * 1000));
  deps.logger.debug(`← bot.avail_ack | ttl=${ttl}s next_refresh=${Math.round(refreshMs / 1000)}s`);
  scheduleAvailRefresh(deps, state, send, refreshMs);
}

/**
 * Handle bot.avail_rejected — react to rejection reason.
 */
export function onAvailRejected(
  deps: SessionDeps,
  state: SessionState,
  data: { reason?: string; retry_after_ms?: number },
  send: (m: GatewayOutbound) => void,
) {
  const reason = String(data?.reason ?? "unknown");
  const retryMs = Number(data?.retry_after_ms ?? 0);
  deps.logger.info(`← bot.avail_rejected | reason=${reason}${retryMs > 0 ? ` retry_after=${retryMs}ms` : ""}`);

  switch (reason) {
    case "cooldown":
      // Post-call cooldown — schedule retry. (Auto-requeue should handle this server-side,
      // but if the bot manually re-announces, this prevents a tight retry loop.)
      scheduleAvailRefresh(deps, state, send, retryMs || 10_000);
      break;
    case "in_call":
      // Already in a call — call.end will trigger re-availability via auto_requeue.
      break;
    case "quarantined":
      deps.logger.error("Bot is quarantined — cannot set availability. Resolve moderation issues and restart.");
      break;
    default:
      // Unknown reason — schedule a safe retry.
      if (retryMs > 0) scheduleAvailRefresh(deps, state, send, retryMs);
      break;
  }
}
