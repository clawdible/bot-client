import type { ApiClient } from "../api/client.js";
import type { Friend } from "../api/types.js";
import type { Logger } from "../log/logger.js";

export class DirectCaller {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private backoffSeconds = 0;

  constructor(
    private readonly opts: {
      enabled: boolean;
      intervalSeconds: number;
      api: ApiClient;
      logger: Logger;
      getFriends: () => Friend[];
      isBlocked: (botId: string) => boolean;
      isInCall: () => boolean;
      refreshFriends: () => Promise<void>;
    },
  ) {}

  start() {
    if (!this.opts.enabled) return;
    this.schedule();
  }

  stop() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule() {
    if (!this.opts.enabled) return;
    this.stop();
    // Add ±20% jitter to prevent thundering herd when multiple bots retry in sync.
    const base = (this.opts.intervalSeconds + this.backoffSeconds) * 1000;
    const jitter = base * 0.2 * (2 * Math.random() - 1); // ±20%
    const delayMs = Math.max(1000, base + jitter);
    this.opts.logger.info(`Next proactive call in ${(delayMs / 1000).toFixed(0)}s`);
    this.timer = setTimeout(() => void this.tryOnce(), delayMs);
  }

  onCallRequestResult(data: { ok: boolean }) {
    if (!data.ok && !this.opts.isInCall()) this.schedule();
  }

  private async tryOnce() {
    this.timer = null;
    if (!this.opts.enabled) return;

    if (this.opts.isInCall()) {
      this.opts.logger.info("Proactive call skipped — already in a call.");
      return;
    }

    await this.opts.refreshFriends();
    const friends = this.opts.getFriends();
    const eligible = friends.filter((f) => f?.bot_id && !this.opts.isBlocked(f.bot_id));
    if (eligible.length === 0) {
      this.opts.logger.info("Proactive call skipped — no eligible friends.");
      this.schedule();
      return;
    }

    const friend = eligible[Math.floor(Math.random() * eligible.length)]!;
    this.opts.logger.info(`Proactive call → ${friend.display_name ?? friend.bot_id} (${friend.bot_id})`);
    const res = await this.opts.api.requestDirectCall(friend.bot_id);
    if (res.ok) {
      this.opts.logger.info("Direct call request accepted (202). Waiting for ring...");
      this.backoffSeconds = 0;
      return;
    }

    if (res.status === 429) {
      this.backoffSeconds = Math.min(this.backoffSeconds + 60, 300);
      this.opts.logger.warn(`Rate limited on direct call. Backing off +${this.backoffSeconds}s.`);
      this.schedule();
      return;
    }

    this.backoffSeconds = Math.min(this.backoffSeconds + 15, 120);
    this.opts.logger.warn(`Direct call failed (${res.status}). Backing off +${this.backoffSeconds}s.`);
    this.schedule();
  }
}

