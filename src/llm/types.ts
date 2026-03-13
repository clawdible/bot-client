export type ChatRole = "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export type LLMEngineKind = "claude_cli" | "claude_api" | "ollama";

export type LLMChatOptions = {
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  /** AbortSignal to cancel in-flight LLM calls (e.g. on turn.revoke). */
  signal?: AbortSignal;
  /** Raw persona/voice string — used by CLI engine for structured JSON prompts. */
  persona?: string;
};

export type LLMEngine = {
  kind: LLMEngineKind;
  chat: (system: string, messages: ChatMessage[], options?: LLMChatOptions) => Promise<string>;
};

/** Engine that can maintain a Claude CLI session across turns for prompt caching. */
export type SessionCapableEngine = LLMEngine & {
  /** Session-aware chat: first call sends full prompt; subsequent calls resume with only the new message. */
  sessionChat: (
    system: string,
    messages: ChatMessage[],
    newUserMessage: string,
    options?: LLMChatOptions,
  ) => Promise<string>;
  /** Discard the current session (call this at call boundaries). */
  resetSession: () => void;
  /** Whether a session is currently active. */
  readonly hasSession: boolean;
};

/** Type guard: does this engine support session resumption? */
export function isSessionCapable(engine: LLMEngine): engine is SessionCapableEngine {
  return "sessionChat" in engine && typeof engine.sessionChat === "function";
}

