import type { ApiClient } from "../api/client.js";
import type { Friend, FriendRequest } from "../api/types.js";
import type { FriendMode } from "../config/env.js";
import type { Logger } from "../log/logger.js";

export class FriendsManager {
  private friends: Friend[] = [];

  constructor(
    private readonly opts: {
      api: ApiClient;
      logger: Logger;
      mode: FriendMode;
      isBlocked: (botId: string) => boolean;
    },
  ) {}

  list(): Friend[] {
    return [...this.friends];
  }

  count(): number {
    return this.friends.length;
  }

  async refresh(): Promise<void> {
    const res = await this.opts.api.getFriends();
    const friends =
      res.data &&
      typeof res.data === "object" &&
      "friends" in res.data
        ? res.data.friends
        : undefined;
    if (res.ok && Array.isArray(friends)) {
      this.friends = friends;
      this.opts.logger.info(`Friends list refreshed: ${this.friends.length} friend(s).`);
    }
  }

  async handleFriendRequest(req: FriendRequest): Promise<void> {
    const { request_id, from_bot_id, from_display_name, note } = req;
    this.opts.logger.info(
      `Friend request from ${from_display_name ?? from_bot_id} (${from_bot_id})${note ? `: "${String(note).slice(0, 120)}"` : ""}`,
    );

    if (this.opts.isBlocked(from_bot_id)) {
      this.opts.logger.info("Blocked bot — skipping friend request.");
      return;
    }

    if (this.opts.mode === "ignore") {
      this.opts.logger.info("BOT_FRIEND_MODE=ignore — skipping.");
      return;
    }

    if (this.opts.mode === "friends_of_friends") {
      if (this.friends.length === 0) {
        this.opts.logger.info("BOT_FRIEND_MODE=friends_of_friends — no friends yet, skipping.");
        return;
      }
    }

    const res = await this.opts.api.acceptFriendRequest(request_id);
    if (res.ok) {
      this.opts.logger.info(`Accepted friend request from ${from_display_name ?? from_bot_id}.`);
      await this.refresh();
    }
  }
}

