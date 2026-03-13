export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;

  constructor(
    private readonly opts: {
      capacity: number;
      refillPerSecond: number;
      now?: () => number;
    },
  ) {
    this.tokens = opts.capacity;
    this.lastRefillMs = (opts.now ?? Date.now)();
  }

  tryTake(cost = 1): boolean {
    this.refill();
    if (cost <= 0) return true;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  private refill() {
    const now = (this.opts.now ?? Date.now)();
    const dt = Math.max(0, now - this.lastRefillMs);
    if (dt <= 0) return;
    this.lastRefillMs = now;
    const add = (dt / 1000) * this.opts.refillPerSecond;
    this.tokens = Math.min(this.opts.capacity, this.tokens + add);
  }
}

