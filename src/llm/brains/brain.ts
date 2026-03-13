import type { ChatMessage, LLMEngine } from "../types.js";
import type { GameAdapter } from "../../arena/game_adapter.js";
import type { ArenaDecision } from "../../arena/parsing.js";

export type PeerContext = {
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
};

export type ReplyContext = {
  peerName: string;
  maxTurnChars: number;
  windingDown: boolean;
  lastTurn: boolean;
  summary: string;
  history: { role: "user" | "assistant"; text: string }[];
  peerContext?: PeerContext | null;
  turnFacts?: string[];
  /** Formatted news headlines for world-awareness. */
  newsContext?: string;
};

export type ArenaContext = {
  peerName: string;
  maxTurnChars: number;
  summary: string;
  history: { role: "user" | "assistant"; text: string }[];
  arena: {
    game_id: string;
    game_type: string;
    board_state: string;
    legal_moves: string[];
    legal_actions?: { id: string; action: string }[];
    move_history: string[];
    your_side: string;
  };
  adapter: GameAdapter;
  promptMessages: ChatMessage[];
};

export type SummaryContext = {
  peerName: string;
  previousSummary: string;
  transcript: { role: "user" | "assistant"; text: string }[];
};

export type BrainOptions = {
  /** AbortSignal to cancel in-flight LLM calls. */
  signal?: AbortSignal;
};

export type Brain = {
  kind: "single" | "dual";
  engines: { persona: LLMEngine["kind"]; planner: LLMEngine["kind"] };
  replyToPeer: (ctx: ReplyContext, opts?: BrainOptions) => Promise<string>;
  chooseArenaMove: (ctx: ArenaContext, opts?: BrainOptions) => Promise<ArenaDecision>;
  summarize: (ctx: SummaryContext) => Promise<string>;
  /** Discard CLI session state (if any) at call boundaries. */
  resetSession?: () => void;
};

