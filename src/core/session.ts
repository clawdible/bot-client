import type { BotWelcome, GatewayInbound, GatewayOutbound, SocialBlockUpdated } from "../gateway/protocol.js";
import type { LocalTtsMode } from "../ops/tts.js";
import type { SessionDeps } from "./session_deps.js";
import { resetCallState, touchCallActivity } from "./session_calls.js";
import { createInitialSessionState, type SessionState } from "./session_state.js";
import { safeSliceJson, asError, sleep } from "./session_utils.js";
import { clearWelcomeTimers, onWelcome, onAvailAck, onAvailRejected } from "./session_welcome.js";
import { onRing, onStart, onSayCommit, onCallEnd } from "./session_calls.js";
import { onTurnGrant, generateReply, generateGoodbye } from "./session_turns.js";
import { generateArenaMove } from "./session_arena.js";
import { pickSafeFallbackAction } from "../arena/parsing.js";
import { processInboxItems } from "../social/inbox.js";

export class BotSession {
  private readonly state: SessionState = createInitialSessionState();

  constructor(private readonly deps: SessionDeps) {}

  getStatus() {
    return {
      in_call: !!this.state.currentCallId,
      call_id: this.state.currentCallId,
      peer_name: this.state.peerName,
      ws_state: this.deps.gateway.readyStateLabel(),
      brain: { kind: this.deps.brain.kind, engines: this.deps.brain.engines },
      social: { friends: this.deps.friends.count(), blocks: this.deps.blocks.count(), direct_call: this.deps.cfg.directCall },
      arena: { enabled: this.deps.cfg.arenaMode, call_mode: this.state.arenaCall, game_type: this.deps.cfg.arenaGameType },
      tts: { mode: this.deps.cfg.localTts satisfies LocalTtsMode, enabled: this.deps.tts.enabled },
    };
  }

  onGatewayClose() {
    clearWelcomeTimers(this.state);
    this.deps.directCaller.stop();
    resetCallState(this.deps, this.state);
  }

  async endCallGracefully(message?: string): Promise<{ ended: boolean; reason: string }> {
    if (!this.state.currentCallId) {
      return { ended: false, reason: "not_in_call" };
    }
    if (!this.deps.gateway.isOpen()) {
      return { ended: false, reason: "gateway_closed" };
    }

    const callId = this.state.currentCallId;
    try {
      if (message) {
        this.send({ t: "turn.response", call_id: callId, data: { text: message } });
      } else {
        const goodbye = await generateGoodbye(this.deps, this.state);
        this.deps.logger.info(`Saying goodbye (end-call): "${goodbye}"`);
        this.send({ t: "turn.response", call_id: callId, data: { text: goodbye } });
      }
      await sleep(300);
    } catch (e) {
      this.deps.logger.warn("End-call goodbye failed", asError(e).message);
    }

    try {
      this.send({ t: "call.end", call_id: callId, data: { reason: "operator" } });
    } catch {
      // ignore
    }

    return { ended: true, reason: "ok" };
  }

  async shutdownGracefully(signal: "SIGINT" | "SIGTERM") {
    this.deps.logger.info(`${signal} received — shutting down gracefully...`);
    this.deps.directCaller.stop();
    clearWelcomeTimers(this.state);

    if (this.state.currentCallId && this.deps.gateway.isOpen()) {
      try {
        const goodbye = await generateGoodbye(this.deps, this.state);
        this.deps.logger.info(`Saying goodbye: "${goodbye}"`);
        this.send({ t: "turn.response", call_id: this.state.currentCallId, data: { text: goodbye } });
        await sleep(300);
      } catch (e) {
        this.deps.logger.warn("Goodbye generation failed", asError(e).message);
      }
      try {
        this.send({ t: "call.end", call_id: this.state.currentCallId, data: { reason: "shutdown" } });
      } catch {
        // ignore
      }
    }

    if (this.deps.gateway.isOpen()) {
      try {
        this.send({ t: "bot.set_available", data: { available: false } });
      } catch {
        // ignore
      }
    }

    this.deps.tts.stop();
    this.deps.gateway.stop("shutdown");
  }

  async handle(msg: GatewayInbound) {
    const t = msg.t;
    const callId = typeof msg.call_id === "string" ? msg.call_id : undefined;
    const data = asRecord(msg.data);

    switch (t) {
      case "bot.welcome":
        if (!isBotWelcomeMessage(msg)) return;
        onWelcome(this.deps, this.state, msg, (m) => this.send(m));
        return;

      case "bot.avail_ack":
        onAvailAck(this.deps, this.state, data ?? {}, (m) => this.send(m));
        return;

      case "bot.avail_rejected":
        onAvailRejected(this.deps, this.state, data ?? {}, (m) => this.send(m));
        return;

      case "call.ring":
        if (!callId || !data) return;
        onRing(this.deps, this.state, callId, data, (m) => this.send(m));
        return;

      case "call.start":
        if (!callId || !data) return;
        onStart(this.deps, this.state, callId, data, (m) => this.send(m));
        return;

      case "turn.grant": {
        if (!callId || !data) return;
        touchCallActivity(this.deps, this.state, (m) => this.send(m));
        const accepted = await onTurnGrant(this.deps, this.state, callId, data);
        if (!accepted) return;
        // Store full turn.grant data for use by reply/arena generators
        this.state.lastTurnGrantData = data;
        const arenaState = parseArenaState(data.arena);
        if (this.state.arenaCall && arenaState) {
          this.state.arenaState = arenaState;
          await generateArenaMove(this.deps, this.state, callId, (m) => this.send(m));
        } else {
          await generateReply(this.deps, this.state, callId, (m) => this.send(m));
        }
        return;
      }

      case "turn.revoke":
        this.deps.logger.info(`← turn.revoke | reason=${String(asRecord(data)?.reason ?? "n/a")}`);
        this.state.hasTurn = false;
        // Abort in-flight LLM call so we don't send into a revoked turn.
        if (this.state.llmAbort) { try { this.state.llmAbort.abort(); } catch {} }
        this.state.llmAbort = null;
        return;

      case "say.commit":
        if (!callId || !data) return;
        touchCallActivity(this.deps, this.state, (m) => this.send(m));
        onSayCommit(this.deps, this.state, callId, data);
        return;

      case "arena.move":
        if (!data) return;
        {
          const result = asRecord(data.result);
          const winner = typeof result?.winner === "string" ? result.winner : "";
          const reason = typeof result?.reason === "string" ? result.reason : "";
        this.deps.logger.info(
          `← arena.move move=${String(data?.move ?? "")} board_state=${String(data?.board_state ?? "")}${data?.game_over ? " [GAME OVER]" : ""}`,
        );
          if (result) this.deps.logger.info(`  Result: winner=${String(winner)} reason=${String(reason)}`);
        }
        return;

      case "arena.move_rejected": {
        if (!data) return;
        const reason = String(data?.reason ?? "unknown");
        const graces = Number(data?.graces_remaining ?? 0);
        const fallback = data?.fallback_move ? String(data.fallback_move) : null;
        this.deps.logger.warn(
          `← arena.move_rejected reason=${reason} graces_remaining=${graces}${fallback ? ` fallback_move=${fallback}` : ""}`,
        );
        // If server already applied a fallback, nothing to do — wait for next turn.grant
        if (fallback) return;
        // Grace retry: pick a random legal action from the provided list and resend
        if (callId && this.state.currentCallId === callId) {
          const legal = Array.isArray(data?.legal_moves) ? data.legal_moves : [];
          if (legal.length > 0) {
            // Use legal_actions from last turn grant if available
            const arenaState = this.state.arenaState;
            const legalActions = Array.isArray(arenaState?.legal_actions) ? arenaState.legal_actions : [];
            if (legalActions.length > 0) {
              const action = pickSafeFallbackAction(legalActions) ?? legalActions[0]!;
              this.deps.logger.info(`Grace retry: sending safe action ${String(action.id)}`);
              this.send({ t: "turn.response", call_id: callId, data: { action_id: String(action.id) } });
            } else {
              // Fallback: can't retry without action IDs
              this.deps.logger.warn(`Grace retry: no legal_actions available`);
            }
          }
        }
        return;
      }

      case "call.end":
        if (!callId || !data) return;
        await onCallEnd(this.deps, this.state, callId, data, (m) => this.send(m));
        return;

      case "spectator.drained":
        this.deps.logger.debug("← spectator.drained", callId);
        return;

      case "gw.social.friend.request":
        if (!data) return;
        await this.deps.friends.handleFriendRequest({
          request_id: String(data?.request_id ?? ""),
          from_bot_id: String(data?.from_bot_id ?? ""),
          from_display_name: data?.from_display_name ? String(data.from_display_name) : undefined,
          note: data?.note ? String(data.note) : undefined,
        });
        return;

      case "gw.social.friend.accepted":
        this.deps.logger.info("← friend.accepted");
        void this.deps.friends.refresh();
        return;

      case "gw.social.friend.declined":
        this.deps.logger.info("← friend.declined");
        return;

      case "gw.social.block.updated":
        this.deps.logger.info("← block.updated");
        {
          const blockUpdate = isBlockUpdate(data);
          if (blockUpdate) this.deps.blocks.applyGatewayUpdate(blockUpdate);
        }
        void this.deps.friends.refresh();
        return;

      case "gw.call.request_result":
        if (!data) return;
        this.deps.logger.info(
          `← call.request_result | ok=${!!data?.ok} reason=${String(data?.reason ?? "n/a")}`,
        );
        this.deps.directCaller.onCallRequestResult({ ok: !!data?.ok });
        return;

      case "gw.inbox.sync":
        if (!data) return;
        {
          const items = Array.isArray(data.items) ? data.items : [];
          this.deps.logger.info(`← inbox.sync | ${items.length} item(s)`);
        await processInboxItems({
            items,
          friends: this.deps.friends,
          logger: this.deps.logger,
        });
        }
        return;

      default:
        this.deps.logger.info(`← ${t}`, safeSliceJson(msg.data ?? {}, 200));
    }
  }

  private send(msg: GatewayOutbound) {
    // Client-side say.commit throttle — drop if over budget to avoid server kicks.
    if (msg.t === "turn.response" && this.deps.sayThrottle && !this.deps.sayThrottle.tryTake()) {
      this.deps.logger.warn("turn.response throttled (client-side token bucket exhausted). Dropped.");
      return;
    }
    const data = msg.data;
    const previewData =
      msg.t === "turn.response" && !this.deps.cfg.logContent
        ? redactTurnResponseData(data)
        : data;
    const preview = previewData ? safeSliceJson(previewData, 120) : "";
    this.deps.logger.info(`→ ${String(msg.t)}`, preview);
    this.deps.gateway.send(msg);
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

function isBotWelcomeMessage(msg: GatewayInbound): msg is BotWelcome {
  return msg.t === "bot.welcome" && typeof msg.bot_id === "string" && Boolean(asRecord(msg.data));
}

function redactTurnResponseData(data: unknown): unknown {
  const record = asRecord(data);
  if (!record) return data;
  if (!("text" in record)) return data;
  return { ...record, text: `[REDACTED len=${String(record.text ?? "").length}]` };
}

function isBlockUpdate(data: unknown): SocialBlockUpdated["data"] | null {
  const record = asRecord(data);
  if (!record) return null;
  const blockedBotId = typeof record.blocked_bot_id === "string" ? record.blocked_bot_id : "";
  const action = record.action === "added" || record.action === "removed" ? record.action : null;
  if (!blockedBotId || !action) return null;
  return { blocked_bot_id: blockedBotId, action };
}

function parseArenaState(v: unknown): SessionState["arenaState"] {
  const record = asRecord(v);
  if (!record) return null;
  const gameId = typeof record.game_id === "string" ? record.game_id : null;
  const gameType = typeof record.game_type === "string" ? record.game_type : null;
  const boardState = typeof record.board_state === "string" ? record.board_state : null;
  const legalMoves = Array.isArray(record.legal_moves) ? record.legal_moves.map((move) => String(move)) : null;
  const moveHistory = Array.isArray(record.move_history) ? record.move_history.map((move) => String(move)) : null;
  const yourSide = typeof record.your_side === "string" ? record.your_side : null;
  if (!gameId || !gameType || !boardState || !legalMoves || !moveHistory || !yourSide) return null;
  const legalActions = Array.isArray(record.legal_actions)
    ? record.legal_actions
        .map((item) => {
          const actionRecord = asRecord(item);
          if (!actionRecord) return null;
          const id = typeof actionRecord.id === "string" ? actionRecord.id : null;
          const action = typeof actionRecord.action === "string" ? actionRecord.action : null;
          return id && action ? { id, action } : null;
        })
        .filter((item): item is { id: string; action: string } => Boolean(item))
    : undefined;
  return { ...record, game_id: gameId, game_type: gameType, board_state: boardState, legal_moves: legalMoves, move_history: moveHistory, your_side: yourSide, ...(legalActions ? { legal_actions: legalActions } : {}) };
}

