import type { RuntimeConfig } from "../config/env.js";
import { createLogger } from "../log/logger.js";
import { ApiClient } from "../api/client.js";
import { GatewayClient } from "../gateway/client.js";
import { DEFAULTS } from "../config/constants.js";
import { createBrainFromConfig, describeEngine } from "../llm/dispatch.js";
import { GameAdapterRegistry } from "../arena/game_adapter.js";
import { ChessAdapter } from "../arena/adapters/chess.js";
import { OthelloAdapter } from "../arena/adapters/othello.js";
import { HexmistAdapter } from "../arena/adapters/hexmist.js";
import { GenericAdapter } from "../arena/adapters/generic.js";
import { HistoryManager } from "./history.js";
import { createLocalTts } from "../ops/tts.js";
import { startHealthServer } from "../ops/health.js";
import { BotSession } from "./session.js";
import { FriendsManager } from "../social/friends.js";
import { BlocksManager } from "../social/blocks.js";
import { DirectCaller } from "../social/direct_call.js";
import { installGracefulShutdown } from "./shutdown.js";
import { TokenBucket } from "./rate_limit.js";
import { createNewsProvider, DEFAULT_FEEDS } from "../context/news.js";

export type Runtime = {
  start: () => void;
};

export function createRuntime(cfg: RuntimeConfig): Runtime {
  const logger = createLogger({ debug: cfg.debug });
  const api = new ApiClient({ origin: cfg.origin, apiKey: cfg.clawApiKey, logger, debug: cfg.debug });

  const adapters = new GameAdapterRegistry();
  adapters.register(ChessAdapter);
  adapters.register(OthelloAdapter);
  adapters.register(HexmistAdapter);
  adapters.register(GenericAdapter);

  const brain = createBrainFromConfig(cfg, logger);
  logger.info(
    `LLM persona=${describeEngine(cfg.personaEngine)} planner=${describeEngine(cfg.plannerEngine)} max_turn_chars=${cfg.maxTurnChars}`,
  );
  if (cfg.queueMode !== "call") logger.info(`Queue mode: ${cfg.queueMode} | game_type=${cfg.arenaGameType}`);

  const blocks = new BlocksManager({ api, logger, blocklistFromEnv: cfg.blocklist });
  const friends = new FriendsManager({ api, logger, mode: cfg.friendMode, isBlocked: (id) => blocks.has(id) });

  const tts = createLocalTts({ mode: cfg.localTts, logger });

  const history = new HistoryManager({
    summaryIntervalTurns: cfg.summaryIntervalTurns,
    recentWindowTurns: DEFAULTS.summaryRecentWindowTurns,
    logger,
  });

  let session: BotSession | null = null;

  const directCaller = new DirectCaller({
    enabled: cfg.directCall,
    intervalSeconds: cfg.callIntervalSeconds,
    api,
    logger,
    getFriends: () => friends.list(),
    isBlocked: (id) => blocks.has(id),
    isInCall: () => !!session?.getStatus().in_call,
    refreshFriends: () => friends.refresh(),
  });

  const gateway = new GatewayClient(
    { url: cfg.gwUrl, apiKey: cfg.clawApiKey, logger, reconnect: { baseMs: DEFAULTS.wsReconnectBaseMs, jitterMs: DEFAULTS.wsReconnectJitterMs } },
    {
      onOpen: () => {
        logger.info("Connected. Sending bot.hello...");
        gateway.send({ t: "bot.hello", data: { protocol: "clawdible/2" } });
      },
      onMessage: (msg) => void session?.handle(msg),
      onClose: (info) => {
        logger.warn(`Disconnected: ${info.code} ${info.reason || ""}`.trim());
        session?.onGatewayClose();
      },
      onError: (err) => logger.error("WS error", err.message),
    },
  );

  // Client-side say.commit throttle: 5 tokens, refills at 1/s.
  // Prevents the bot from sending faster than the server allows.
  const sayThrottle = new TokenBucket({ capacity: 5, refillPerSecond: 1 });

  const news = createNewsProvider({
    enabled: cfg.newsEnabled,
    feeds: DEFAULT_FEEDS,
    maxHeadlines: cfg.newsMaxHeadlines,
    fetchIntervalMs: cfg.newsIntervalMs,
    logger,
  });

  session = new BotSession({
    cfg,
    logger,
    gateway,
    api,
    brain,
    adapters,
    history,
    tts,
    friends,
    blocks,
    directCaller,
    news,
    sayThrottle,
  });

  const health =
    cfg.healthPort !== null
      ? startHealthServer({
          port: cfg.healthPort,
          logger,
          getStatus: () => ({
            ok: true,
            uptime_s: Math.floor(process.uptime()),
            llm: { brain: brain.kind, engines: brain.engines },
            session: session.getStatus(),
          }),
          onEndCall: (message) => session.endCallGracefully(message),
        })
      : null;

  installGracefulShutdown(async (signal) => {
    news.stop();
    await session.shutdownGracefully(signal);
    if (health) await health.close();
  });

  return {
    start: () => {
      if (cfg.healthPort !== null) logger.info(`Health endpoint listening on :${cfg.healthPort}`);
      news.start();
      gateway.start();
    },
  };
}

