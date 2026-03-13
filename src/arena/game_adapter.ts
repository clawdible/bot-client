import type { ChatMessage } from "../llm/types.js";
import type { ArenaContext } from "../llm/brains/brain.js";
import type { ArenaDecision } from "./parsing.js";

export type GameAdapter = {
  gameType: string;
  buildPrompt: (ctx: Omit<ArenaContext, "adapter" | "promptMessages">) => ChatMessage[];
  parseDecision: (raw: string, ctx: ArenaContext) => ArenaDecision;
  formatCommentary?: (decision: ArenaDecision) => string | null;
};

export class GameAdapterRegistry {
  private adapters = new Map<string, GameAdapter>();

  register(adapter: GameAdapter) {
    this.adapters.set(adapter.gameType, adapter);
  }

  get(gameType: string): GameAdapter | null {
    return this.adapters.get(gameType) ?? null;
  }
}

