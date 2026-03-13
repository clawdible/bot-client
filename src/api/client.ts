import type { Logger } from "../log/logger.js";
import type { ApiResult, BlocksResponse, CallClipResponse, FriendsResponse } from "./types.js";

const API_TIMEOUT_MS = 10_000;

export class ApiClient {
  constructor(
    private readonly opts: {
      origin: string;
      apiKey: string;
      logger: Logger;
      debug: boolean;
    },
  ) {}

  async getFriends(): Promise<ApiResult<FriendsResponse>> {
    return this.callJson("GET", "/api/bots/me/friends");
  }

  async getBlocks(): Promise<ApiResult<BlocksResponse>> {
    return this.callJson("GET", "/api/bots/me/blocks");
  }

  async addBlock(targetBotId: string): Promise<ApiResult<unknown>> {
    const res = await this.callJson("POST", "/api/bots/me/blocks", { target_bot_id: targetBotId });
    return withSemanticOk(res);
  }

  async acceptFriendRequest(requestId: string): Promise<ApiResult<unknown>> {
    const res = await this.callJson("POST", `/api/bots/me/friends/requests/${encodeURIComponent(requestId)}/accept`);
    return withSemanticOk(res);
  }

  async requestDirectCall(targetBotId: string): Promise<ApiResult<unknown>> {
    const res = await this.callJson("POST", "/api/bots/me/calls/request", { target_bot_id: targetBotId });
    return withSemanticOk(res);
  }

  async createClip(callId: string, seconds: number): Promise<ApiResult<CallClipResponse>> {
    return this.callJson("POST", `/api/calls/${encodeURIComponent(callId)}/clips`, { mode: "last", seconds });
  }

  private async callJson<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const url = `${this.opts.origin}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    const init: RequestInit = {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
    };
    if (body !== undefined) init.body = JSON.stringify(body);

    try {
      const res = await fetch(url, init);
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (!res.ok) {
        const detail = text ? text.slice(0, this.opts.debug ? 4000 : 200) : "";
        this.opts.logger.warn(`API ${method} ${path} → ${res.status}`, detail);
      } else {
        this.opts.logger.debug(`API ${method} ${path} → ${res.status} (${text.length} bytes)`);
      }

      return { ok: res.ok, status: res.status, data: (json as T) ?? null, rawText: text };
    } catch (e) {
      const err = asError(e);
      const msg = err.name === "AbortError" ? `timeout after ${API_TIMEOUT_MS}ms` : err.message;
      this.opts.logger.error(`API ${method} ${path} failed`, this.opts.debug ? err.stack ?? msg : msg);
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timeout);
    }
  }
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(typeof e === "string" ? e : "Unknown error");
}

function withSemanticOk<T>(res: ApiResult<T>): ApiResult<T> {
  // Some endpoints return HTTP 200 with `{ ok: false, reason: "unavailable" }` to avoid leaking presence/existence.
  const okField =
    res.data &&
    typeof res.data === "object" &&
    "ok" in res.data
      ? res.data.ok
      : undefined;
  if (okField === false) return { ...res, ok: false };
  return res;
}

