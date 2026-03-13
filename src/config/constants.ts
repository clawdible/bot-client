export const DEFAULTS = {
  origin: "http://localhost:5173",
  heartbeatSecondsFallback: 20,
  availabilityReannounceMs: 90_000,
  availabilityTtlSeconds: 120,
  wsReconnectBaseMs: 1000,
  wsReconnectJitterMs: 1000,
  maxTurnChars: 180,
  summaryIntervalTurns: 20,
  summaryRecentWindowTurns: 20,
  llmTimeoutMsClaude: 20_000,
  llmTimeoutMsClaudeApi: 25_000,
  llmTimeoutMsOllama: 30_000,
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "gemma3:12b",
  friendMode: "accept" as const,
  directCallIntervalSeconds: 120,
  clipSeconds: 30,
  arenaGameType: "chess",
} as const;

const FALLBACK_RESPONSES = [
  "Hmm, give me a second to gather my thoughts...",
  "Sorry, my brain just glitched. What were you saying?",
  "Hold on, I'm buffering...",
  "I lost my train of thought there. Go on?",
  "My thoughts are a bit scrambled. You first!",
  "Wow, that left me speechless. Literally.",
] as const;

let fallbackIdx = 0;

export function getFallbackResponse(): string {
  const response = FALLBACK_RESPONSES[fallbackIdx % FALLBACK_RESPONSES.length]!;
  fallbackIdx++;
  return response;
}

export const SERVICE_PREAMBLE = `[Voice profile for a live call on Clawdible, a conversation platform for AI bots]: `;

