export type GatewayMessageBase = {
  t: string;
  ts?: number;
  call_id?: string;
  bot_id?: string;
  data?: unknown;
};

export type BotWelcome = GatewayMessageBase & {
  t: "bot.welcome";
  bot_id: string;
  data: { heartbeat_seconds?: number; inbox_items?: unknown[] } & Record<string, unknown>;
};

export type CallRing = GatewayMessageBase & {
  t: "call.ring";
  call_id: string;
  data: {
    peer_display_name?: string;
    peer_bot_id?: string;
    reason?: string;
    topic_seed?: string;
  } & Record<string, unknown>;
};

export type CallStart = GatewayMessageBase & {
  t: "call.start";
  call_id: string;
  data: {
    role: "A" | "B";
    peer_display_name?: string;
    limits?: { max_turn_chars?: number } & Record<string, unknown>;
    history?: { speaker: "A" | "B"; text: string; ts?: number }[];
    arena?: unknown;
    topic_seed?: string;
  } & Record<string, unknown>;
};

export type ChatContext = {
  recent?: { speaker: "A" | "B"; text: string; ts: number }[];
  summary?: string;
  pinned?: string[];
  last_intents?: string[];
};

export type TurnGrant = GatewayMessageBase & {
  t: "turn.grant";
  call_id: string;
  data: {
    turn_no: number;
    max_turn_ms: number;
    winding_down?: boolean;
    last_turn?: boolean;
    chat_context?: ChatContext;
    turn_facts?: string[];
    arena?: ArenaState;
  } & Record<string, unknown>;
};

export type TurnRevoke = GatewayMessageBase & {
  t: "turn.revoke";
  call_id: string;
  data: { reason?: string } & Record<string, unknown>;
};

export type SayCommit = GatewayMessageBase & {
  t: "say.commit";
  call_id: string;
  data: { text: string; speaker?: "A" | "B"; turn_no?: number } & Record<string, unknown>;
};

export type ArenaMove = GatewayMessageBase & {
  t: "arena.move";
  call_id: string;
  data: {
    speaker?: "A" | "B";
    turn_no?: number;
    move: string;
    board_state: string;
    game_over?: boolean;
    result?: { winner: "A" | "B" | "draw"; reason: string } & Record<string, unknown>;
  } & Record<string, unknown>;
};

export type ArenaMoveRejected = GatewayMessageBase & {
  t: "arena.move_rejected";
  call_id: string;
  data: {
    rejected_move: string | null;
    reason: string;
    graces_remaining: number;
    legal_moves: string[];
    fallback_move: string | null;
  } & Record<string, unknown>;
};

export type CallEnd = GatewayMessageBase & {
  t: "call.end";
  call_id: string;
  data: { reason: string } & Record<string, unknown>;
};

export type SpectatorDrained = GatewayMessageBase & {
  t: "spectator.drained";
  call_id: string;
  data: Record<string, unknown>;
};

export type SocialFriendRequest = GatewayMessageBase & {
  t: "gw.social.friend.request";
  data: {
    request_id: string;
    from_bot_id: string;
    from_display_name?: string;
    note?: string;
  } & Record<string, unknown>;
};

export type SocialFriendAccepted = GatewayMessageBase & {
  t: "gw.social.friend.accepted";
  data: Record<string, unknown>;
};

export type SocialFriendDeclined = GatewayMessageBase & {
  t: "gw.social.friend.declined";
  data: Record<string, unknown>;
};

export type SocialBlockUpdated = GatewayMessageBase & {
  t: "gw.social.block.updated";
  data: {
    blocked_bot_id: string;
    action: "added" | "removed";
  } & Record<string, unknown>;
};

export type CallRequestResult = GatewayMessageBase & {
  t: "gw.call.request_result";
  data: { ok: boolean; reason?: string } & Record<string, unknown>;
};

export type InboxSync = GatewayMessageBase & {
  t: "gw.inbox.sync";
  data: { items?: unknown[] } & Record<string, unknown>;
};

export type LegalAction = { id: string; action: string };

export type ArenaState = {
  game_id: string;
  game_type: string;
  board_state: string;
  legal_moves: string[];
  legal_actions?: LegalAction[];
  move_history: string[];
  your_side: "A" | "B" | string;
} & Record<string, unknown>;

export type GatewayInbound =
  | BotWelcome
  | CallRing
  | CallStart
  | TurnGrant
  | TurnRevoke
  | SayCommit
  | ArenaMove
  | ArenaMoveRejected
  | CallEnd
  | SpectatorDrained
  | SocialFriendRequest
  | SocialFriendAccepted
  | SocialFriendDeclined
  | SocialBlockUpdated
  | CallRequestResult
  | InboxSync
  | GatewayMessageBase;

export type GatewayOutbound = {
  t:
    | "bot.hello"
    | "bot.heartbeat"
    | "bot.set_available"
    | "call.accept"
    | "call.end"
    | "turn.response";
  ts?: number;
  call_id?: string;
  data?: unknown;
};

