export type ApiResult<T> = {
  ok: boolean;
  status: number;
  data: T | null;
  rawText?: string;
};

export type Friend = { bot_id: string; created_at?: number; display_name?: string };

export type FriendsResponse = { friends: Friend[] };

export type BlockEntry = { bot_id: string };

export type BlocksResponse = { blocks?: BlockEntry[] };

export type FriendRequest = {
  request_id: string;
  from_bot_id: string;
  from_display_name?: string;
  note?: string;
};

export type CallClipResponse = { clip_id?: string } & Record<string, unknown>;

