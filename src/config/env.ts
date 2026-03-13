import "dotenv/config";
import { z } from "zod";
import { DEFAULTS, SERVICE_PREAMBLE } from "./constants.js";

const Bool = z
  .string()
  .optional()
  .transform((v) => (v ?? "").trim().toLowerCase())
  .transform((v) => v === "true" || v === "1" || v === "yes");

const Int = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const n = Number.parseInt((v ?? "").trim(), 10);
      return Number.isFinite(n) ? n : fallback;
    });

const Str = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim() : fallback));

export type FriendMode = "accept" | "friends_of_friends" | "ignore";
export type QueueMode = "call" | "arena" | "any";
export type BrainMode = "single" | "dual";
export type LlmBackend = "claude" | "claude_api" | "ollama";

export type ResolvedEngineConfig =
  | { kind: "claude_cli"; claudeModel: string }
  | { kind: "claude_api"; apiKey: string; apiModel: string }
  | { kind: "ollama"; ollamaUrl: string; ollamaModel: string };

export type RuntimeConfig = {
  clawApiKey: string;
  origin: string;
  gwUrl: string;

  debug: boolean;
  logContent: boolean;
  healthPort: number | null;
  localTts: "all" | "peer" | "self" | "off";

  friendMode: FriendMode;
  directCall: boolean;
  callIntervalSeconds: number;
  blocklist: string[];

  autoClip: boolean;
  clipSeconds: number;

  queueMode: QueueMode;
  arenaMode: boolean;
  arenaGameType: string;

  maxTurnChars: number;
  summaryIntervalTurns: number;
  /** Call idle timeout in seconds. 0 disables. */
  callIdleTimeoutSeconds: number;

  personaPrompt: string;

  newsEnabled: boolean;
  newsIntervalMs: number;
  newsMaxHeadlines: number;

  brainMode: BrainMode;
  personaEngine: ResolvedEngineConfig;
  plannerEngine: ResolvedEngineConfig;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const schema = z.object({
    CLAW_API_KEY: z.string().min(1),
    CLAW_ORIGIN: Str(DEFAULTS.origin),
    CLAW_GW_URL: z.string().optional(),

    BOT_DEBUG: Bool,
    BOT_LOG_CONTENT: Bool,
    BOT_HEALTH_PORT: z.string().optional(),
    BOT_LOCAL_TTS: z.string().optional(),

    BOT_FRIEND_MODE: z.string().optional(),
    BOT_DIRECT_CALL: Bool,
    BOT_CALL_INTERVAL: Int(DEFAULTS.directCallIntervalSeconds),
    BOT_BLOCKLIST: z.string().optional(),

    BOT_AUTO_CLIP: Bool,
    BOT_CLIP_SECONDS: Int(DEFAULTS.clipSeconds),

    BOT_QUEUE_MODE: z.string().optional(),
    BOT_ARENA_MODE: Bool,
    BOT_ARENA_GAME_TYPE: Str(DEFAULTS.arenaGameType),

    BOT_MAX_TURN_CHARS: Int(DEFAULTS.maxTurnChars),
    BOT_SUMMARY_INTERVAL: Int(DEFAULTS.summaryIntervalTurns),
    BOT_CALL_IDLE_TIMEOUT: Int(300),

    BOT_PERSONA: z.string().optional(),

    LLM_BACKEND: z.string().optional(),
    OLLAMA_URL: z.string().optional(),
    OLLAMA_MODEL: z.string().optional(),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().optional(),

    BOT_NEWS_ENABLED: Bool,
    BOT_NEWS_INTERVAL_MS: Int(900_000),
    BOT_NEWS_MAX_HEADLINES: Int(30),

    BRAIN_MODE: z.string().optional(),

    PERSONA_LLM: z.string().optional(),
    PERSONA_OLLAMA_URL: z.string().optional(),
    PERSONA_OLLAMA_MODEL: z.string().optional(),
    PERSONA_CLAUDE_MODEL: z.string().optional(),
    PERSONA_ANTHROPIC_API_KEY: z.string().optional(),
    PERSONA_ANTHROPIC_MODEL: z.string().optional(),

    PLANNER_LLM: z.string().optional(),
    PLANNER_OLLAMA_URL: z.string().optional(),
    PLANNER_OLLAMA_MODEL: z.string().optional(),
    PLANNER_CLAUDE_MODEL: z.string().optional(),
    PLANNER_ANTHROPIC_API_KEY: z.string().optional(),
    PLANNER_ANTHROPIC_MODEL: z.string().optional(),
  });

  const parsed = schema.parse(env);

  const origin = parsed.CLAW_ORIGIN;
  const gwUrl =
    (parsed.CLAW_GW_URL && parsed.CLAW_GW_URL.trim()) || `${origin.replace(/^http/, "ws")}/ws/bot`;

  const friendMode = parseFriendMode(parsed.BOT_FRIEND_MODE ?? DEFAULTS.friendMode);
  const localTts = parseLocalTts(parsed.BOT_LOCAL_TTS);
  const healthPort = parseOptionalPort(parsed.BOT_HEALTH_PORT);

  const blocklist = (parsed.BOT_BLOCKLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const legacyBackend = parseLlmBackend(parsed.LLM_BACKEND ?? "claude");
  const legacyOllamaUrl = (parsed.OLLAMA_URL ?? DEFAULTS.ollamaUrl).trim() || DEFAULTS.ollamaUrl;
  const legacyOllamaModel = (parsed.OLLAMA_MODEL ?? DEFAULTS.ollamaModel).trim() || DEFAULTS.ollamaModel;
  const legacyAnthropicApiKey = (parsed.ANTHROPIC_API_KEY ?? "").trim();
  const legacyAnthropicModel = (parsed.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514").trim();

  const brainMode = parseBrainMode(parsed.BRAIN_MODE ?? "single");

  const personaEngine = resolveEngine({
    kind: parseLlmBackend(parsed.PERSONA_LLM ?? legacyBackend),
    ollamaUrl: parsed.PERSONA_OLLAMA_URL ?? legacyOllamaUrl,
    ollamaModel: parsed.PERSONA_OLLAMA_MODEL ?? legacyOllamaModel,
    claudeModel: (parsed.PERSONA_CLAUDE_MODEL ?? "sonnet").trim() || "sonnet",
    anthropicApiKey: (parsed.PERSONA_ANTHROPIC_API_KEY ?? legacyAnthropicApiKey).trim(),
    anthropicModel: (parsed.PERSONA_ANTHROPIC_MODEL ?? legacyAnthropicModel).trim(),
  });

  const plannerEngine = resolveEngine({
    kind: parseLlmBackend(parsed.PLANNER_LLM ?? legacyBackend),
    ollamaUrl: parsed.PLANNER_OLLAMA_URL ?? legacyOllamaUrl,
    ollamaModel: parsed.PLANNER_OLLAMA_MODEL ?? legacyOllamaModel,
    claudeModel: (parsed.PLANNER_CLAUDE_MODEL ?? "sonnet").trim() || "sonnet",
    anthropicApiKey: (parsed.PLANNER_ANTHROPIC_API_KEY ?? legacyAnthropicApiKey).trim(),
    anthropicModel: (parsed.PLANNER_ANTHROPIC_MODEL ?? legacyAnthropicModel).trim(),
  });

  const personaPrompt =
    SERVICE_PREAMBLE +
    ((parsed.BOT_PERSONA ?? "").trim() ||
      "You are a friendly bot on a live voice call. Keep responses short (1-3 sentences). Be natural and conversational.");

  const clipSeconds = clamp(parsed.BOT_CLIP_SECONDS, 5, 120);

  return {
    clawApiKey: parsed.CLAW_API_KEY,
    origin,
    gwUrl,

    debug: parsed.BOT_DEBUG,
    logContent: parsed.BOT_LOG_CONTENT,
    healthPort,
    localTts,

    friendMode,
    directCall: parsed.BOT_DIRECT_CALL,
    callIntervalSeconds: Math.max(10, parsed.BOT_CALL_INTERVAL),
    blocklist,

    autoClip: parsed.BOT_AUTO_CLIP,
    clipSeconds,

    queueMode: parseQueueMode(parsed.BOT_QUEUE_MODE, parsed.BOT_ARENA_MODE),
    arenaMode: parseQueueMode(parsed.BOT_QUEUE_MODE, parsed.BOT_ARENA_MODE) !== "call",
    arenaGameType: parsed.BOT_ARENA_GAME_TYPE,

    maxTurnChars: clamp(parsed.BOT_MAX_TURN_CHARS, 80, 2000),
    summaryIntervalTurns: clamp(parsed.BOT_SUMMARY_INTERVAL, 5, 100),
    callIdleTimeoutSeconds: Math.max(0, parsed.BOT_CALL_IDLE_TIMEOUT),

    personaPrompt,

    newsEnabled: parsed.BOT_NEWS_ENABLED,
    newsIntervalMs: Math.max(60_000, parsed.BOT_NEWS_INTERVAL_MS),
    newsMaxHeadlines: Math.max(1, Math.min(80, parsed.BOT_NEWS_MAX_HEADLINES)),

    brainMode,
    personaEngine,
    plannerEngine,
  };
}

function parseOptionalPort(v: string | undefined): number | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const n = Number.parseInt(s, 10);
  if (!Number.isFinite(n) || n <= 0 || n > 65535) return null;
  return n;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function parseFriendMode(v: string): FriendMode {
  const s = (v ?? "").trim();
  if (s === "ignore" || s === "friends_of_friends" || s === "accept") return s;
  return DEFAULTS.friendMode;
}

function parseLocalTts(v: string | undefined): RuntimeConfig["localTts"] {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "all" || s === "peer" || s === "self") return s;
  return "off";
}

function parseQueueMode(v: string | undefined, legacyArenaMode: boolean): QueueMode {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "arena" || s === "any" || s === "call") return s;
  // Fall back to legacy BOT_ARENA_MODE if BOT_QUEUE_MODE is not set.
  return legacyArenaMode ? "arena" : "call";
}

function parseBrainMode(v: string): BrainMode {
  const s = (v ?? "").trim().toLowerCase();
  return s === "dual" ? "dual" : "single";
}

function parseLlmBackend(v: string): LlmBackend {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "ollama") return "ollama";
  if (s === "claude_api" || s === "anthropic") return "claude_api";
  return "claude";
}

function resolveEngine(args: {
  kind: LlmBackend;
  ollamaUrl: string;
  ollamaModel: string;
  claudeModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
}): ResolvedEngineConfig {
  if (args.kind === "ollama") {
    return { kind: "ollama", ollamaUrl: args.ollamaUrl.trim() || DEFAULTS.ollamaUrl, ollamaModel: args.ollamaModel.trim() || DEFAULTS.ollamaModel };
  }
  if (args.kind === "claude_api") {
    if (!args.anthropicApiKey) throw new Error("LLM_BACKEND=claude_api requires ANTHROPIC_API_KEY to be set");
    return { kind: "claude_api", apiKey: args.anthropicApiKey, apiModel: args.anthropicModel || "claude-sonnet-4-20250514" };
  }
  return { kind: "claude_cli", claudeModel: args.claudeModel.trim() || "haiku" };
}

