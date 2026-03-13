import type { ArenaState } from "../gateway/protocol.js";

export type SessionState = {
  heartbeatInterval: ReturnType<typeof setInterval> | null;
  availInterval: ReturnType<typeof setInterval> | null;
  /** One-shot timer for rescheduled avail refresh (from avail_ack TTL or rejected retry). */
  availRetryTimer: ReturnType<typeof setTimeout> | null;

  currentCallId: string | null;
  myRole: "A" | "B" | null;
  peerName: string | null;
  hasTurn: boolean;
  generating: boolean;
  windingDown: boolean;
  lastTurn: boolean;
  /** Turn number from the most recent turn.grant — used for dedup. */
  lastTurnNo: number;
  /** Server-provided max turn time (ms). 0 if not provided. */
  maxTurnMs: number;
  /** AbortController for the current in-flight LLM call (if any). */
  llmAbort: AbortController | null;

  arenaCall: boolean;
  arenaState: ArenaState | null;
  /** Full data from the most recent turn.grant (v2 context scaffolding). */
  lastTurnGrantData: Record<string, unknown> | null;

  /** Peer context from call.start — language, bio, tags, friendship, prior calls, arena stats. */
  peerContext: {
    language?: string;
    bio?: string;
    tags?: string[];
    is_friend?: boolean;
    prior_call_count?: number;
    arena?: {
      peer_rating?: number;
      own_rating?: number;
      head_to_head?: { wins: number; losses: number; draws: number };
    };
  } | null;

  lastSentLine: string | null;

  /** Timestamp of last meaningful call activity (turn.grant, say.commit, arena.move). */
  lastCallActivityMs: number;
  /** Timer that fires when the call has been idle too long. */
  callIdleTimer: ReturnType<typeof setTimeout> | null;
  /** Client-side turn deadline timer — aborts LLM if maxTurnMs is nearly exceeded. */
  turnTimer: ReturnType<typeof setTimeout> | null;
};


export function createInitialSessionState(): SessionState {
  return {
    heartbeatInterval: null,
    availInterval: null,
    availRetryTimer: null,

    currentCallId: null,
    myRole: null,
    peerName: null,
    hasTurn: false,
    generating: false,
    windingDown: false,
    lastTurn: false,
    lastTurnNo: -1,
    maxTurnMs: 0,
    llmAbort: null,

    arenaCall: false,
    arenaState: null,
    lastTurnGrantData: null,
    peerContext: null,

    lastSentLine: null,

    lastCallActivityMs: 0,
    callIdleTimer: null,
    turnTimer: null,
  };
}

