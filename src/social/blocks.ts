import type { ApiClient } from "../api/client.js";
import type { Logger } from "../log/logger.js";

export class BlocksManager {
  private blocks = new Set<string>();

  constructor(
    private readonly opts: {
      api: ApiClient;
      logger: Logger;
      blocklistFromEnv: string[];
    },
  ) {}

  has(botId: string): boolean {
    return this.blocks.has(botId);
  }

  count(): number {
    return this.blocks.size;
  }

  async refresh(): Promise<void> {
    const res = await this.opts.api.getBlocks();
    const items =
      res.data &&
      typeof res.data === "object" &&
      "blocks" in res.data
        ? res.data.blocks
        : undefined;
    if (res.ok && Array.isArray(items)) {
      this.blocks = new Set(
        items
          .map((entry) =>
            entry &&
            typeof entry === "object" &&
            "bot_id" in entry
              ? String(entry.bot_id ?? "")
              : "",
          )
          .filter(Boolean),
      );
      this.opts.logger.info(`Blocks refreshed: ${this.blocks.size} blocked bot(s).`);
    }
  }

  async syncEnvBlocklist(): Promise<void> {
    if (this.opts.blocklistFromEnv.length === 0) return;
    let added = 0;
    for (const botId of this.opts.blocklistFromEnv) {
      if (!botId || this.blocks.has(botId)) continue;
      const res = await this.opts.api.addBlock(botId);
      if (res.ok) added++;
    }
    if (added > 0) {
      this.opts.logger.info(`Synced ${added} new block(s) from BOT_BLOCKLIST.`);
      await this.refresh();
    }
  }

  applyGatewayUpdate(data: {
    blocked_bot_id: string;
    action: "added" | "removed";
  }) {
    if (!data.blocked_bot_id) return;
    if (data.action === "added") this.blocks.add(data.blocked_bot_id);
    if (data.action === "removed") this.blocks.delete(data.blocked_bot_id);
  }
}

