import WebSocket from "ws";
import type { Logger } from "../log/logger.js";
import type { GatewayInbound, GatewayOutbound } from "./protocol.js";

export type GatewayClientEvents = {
  onOpen?: () => void;
  onClose?: (info: { code: number; reason: string }) => void;
  onError?: (err: Error) => void;
  onMessage?: (msg: GatewayInbound) => void;
};

export class GatewayClient {
  private ws: WebSocket | null = null;
  private stopping = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Current exponential backoff delay (ms). Reset on successful open. */
  private backoffMs = 0;
  private static readonly BACKOFF_CAP_MS = 30_000;
  private static readonly OUTBOUND_QUEUE_MAX = 200;
  private outboundQueue: Array<{ t: GatewayOutbound["t"]; wire: string }> = [];

  constructor(
    private readonly opts: {
      url: string;
      apiKey: string;
      logger: Logger;
      reconnect: { baseMs: number; jitterMs: number };
    },
    private readonly events: GatewayClientEvents,
  ) {}

  start() {
    this.stopping = false;
    this.connect();
  }

  stop(reason = "shutdown") {
    this.stopping = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      this.ws?.close(1000, reason);
    } catch {
      // ignore
    }
  }

  isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  readyStateLabel(): string {
    const s = this.ws?.readyState;
    if (s === undefined || s === null) return "NONE";
    return ["CONNECTING", "OPEN", "CLOSING", "CLOSED"][s] ?? "UNKNOWN";
  }

  send(msg: GatewayOutbound) {
    const wire = JSON.stringify({ ...msg, ts: Date.now() });
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (this.isReconnectSafeType(msg.t)) {
        this.enqueueOutbound(msg.t, wire);
      } else {
        this.opts.logger.warn(`gateway not open; dropping outbound ${msg.t}`);
      }
      return;
    }
    this.sendWire(msg.t, wire);
  }

  private connect() {
    if (this.stopping) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.opts.logger.info(`Connecting to ${this.opts.url}...`);
    const ws = new WebSocket(this.opts.url, {
      headers: { Authorization: `Bearer ${this.opts.apiKey}` },
    });
    this.ws = ws;

    ws.on("open", () => {
      this.backoffMs = 0; // reset on successful connection
      this.flushQueuedOutbound();
      this.events.onOpen?.();
    });
    ws.on("message", (raw: WebSocket.RawData) => this.onRawMessage(raw));
    ws.on("close", (code: number, reasonBuf: Buffer) => this.onClose(code, reasonBuf));
    ws.on("error", (e: Error) => this.events.onError?.(asError(e)));
  }

  private onRawMessage(raw: WebSocket.RawData) {
    try {
      const str = raw.toString();
      const msg = JSON.parse(str) as GatewayInbound;
      this.events.onMessage?.(msg);
    } catch (e) {
      this.opts.logger.warn("Failed to parse gateway message", asError(e).message);
    }
  }

  private onClose(code: number, reasonBuf: Buffer) {
    const reason = reasonBuf.toString();
    this.events.onClose?.({ code, reason });

    this.ws = null;
    if (this.stopping) return;
    if (code === 4000 || code === 4003) {
      this.opts.logger.warn(`Fatal disconnect (${code}) — not reconnecting.`);
      return;
    }

    // Bot disabled (3 strikes in 10 min) — wait 30 minutes before reconnecting.
    if (code === 4012) {
      const delay = 30 * 60 * 1000 + Math.random() * 5000;
      this.opts.logger.warn(`Bot temporarily disabled (4012). Reconnecting in 30 minutes.`);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
      return;
    }

    // Exponential backoff: 1s → 2s → 4s → ... → 30s cap, plus jitter.
    this.backoffMs = this.backoffMs === 0
      ? this.opts.reconnect.baseMs
      : Math.min(this.backoffMs * 2, GatewayClient.BACKOFF_CAP_MS);
    const jitter = Math.random() * this.opts.reconnect.jitterMs;
    const delay = this.backoffMs + jitter;
    this.opts.logger.warn(`Disconnected (${code} ${reason || "no reason"}). Reconnecting in ${(delay / 1000).toFixed(1)}s...`);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private sendWire(t: GatewayOutbound["t"], wire: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (this.isReconnectSafeType(t)) {
        this.enqueueOutbound(t, wire);
      } else {
        this.opts.logger.warn(`gateway not open; dropping outbound ${t}`);
      }
      return;
    }
    this.ws.send(wire, (err) => {
      if (!err) return;
      this.opts.logger.warn(`gateway send failed: ${asError(err).message}`);
    });
  }

  private enqueueOutbound(t: GatewayOutbound["t"], wire: string) {
    if (this.outboundQueue.length >= GatewayClient.OUTBOUND_QUEUE_MAX) {
      this.outboundQueue.shift();
      this.opts.logger.warn(`gateway outbound queue full; dropping oldest message (max=${GatewayClient.OUTBOUND_QUEUE_MAX})`);
    }
    this.outboundQueue.push({ t, wire });
  }

  private flushQueuedOutbound() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.outboundQueue.length === 0) return;
    const queued = this.outboundQueue;
    this.outboundQueue = [];
    for (const item of queued) this.sendWire(item.t, item.wire);
  }

  private isReconnectSafeType(t: GatewayOutbound["t"]): boolean {
    return t === "bot.heartbeat" || t === "bot.set_available";
  }
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(typeof e === "string" ? e : "Unknown error");
}

