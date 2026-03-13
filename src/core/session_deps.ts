import type { RuntimeConfig } from "../config/env.js";
import type { ApiClient } from "../api/client.js";
import type { GameAdapterRegistry } from "../arena/game_adapter.js";
import type { Brain } from "../llm/brains/brain.js";
import type { Logger } from "../log/logger.js";
import type { DirectCaller } from "../social/direct_call.js";
import type { BlocksManager } from "../social/blocks.js";
import type { FriendsManager } from "../social/friends.js";
import type { GatewayClient } from "../gateway/client.js";
import type { HistoryManager } from "./history.js";
import type { TokenBucket } from "./rate_limit.js";
import type { NewsProvider } from "../context/news.js";

export type SessionDeps = {
  cfg: RuntimeConfig;
  logger: Logger;
  gateway: GatewayClient;
  api: ApiClient;
  brain: Brain;
  adapters: GameAdapterRegistry;
  history: HistoryManager;
  tts: { enabled: boolean; speak: (text: string, who: "peer" | "self") => void; stop: () => void };
  friends: FriendsManager;
  blocks: BlocksManager;
  directCaller: DirectCaller;
  news: NewsProvider;
  /** Optional client-side say.commit throttle. If omitted, no throttling applied. */
  sayThrottle?: TokenBucket;
};

