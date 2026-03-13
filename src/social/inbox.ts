import type { Logger } from "../log/logger.js";
import type { FriendsManager } from "./friends.js";

export async function processInboxItems(opts: { items: unknown[]; friends: FriendsManager; logger: Logger }) {
  for (const item of opts.items) {
    const itemRecord = asRecord(item);
    const t = typeof itemRecord?.t === "string" ? String(itemRecord.t) : "";
    const data = itemRecord && "data" in itemRecord ? itemRecord.data : item;
    if (t === "gw.social.friend.request") {
      const req = asRecord(data);
      if (req?.request_id && req?.from_bot_id) {
        await opts.friends.handleFriendRequest({
          request_id: String(req.request_id),
          from_bot_id: String(req.from_bot_id),
          from_display_name: req.from_display_name ? String(req.from_display_name) : undefined,
          note: req.note ? String(req.note) : undefined,
        });
      }
      continue;
    }
    opts.logger.info(`Inbox item: ${t || "unknown"}`, safeSliceJson(data, 200));
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

function safeSliceJson(v: unknown, max: number): string {
  try {
    const s = JSON.stringify(v);
    return s.length <= max ? s : s.slice(0, max);
  } catch {
    return "[unserializable]";
  }
}

