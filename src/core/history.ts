import type { Brain } from "../llm/brains/brain.js";
import type { Logger } from "../log/logger.js";

export type HistoryLine = { role: "user" | "assistant"; text: string };

export class HistoryManager {
  private history: HistoryLine[] = [];
  private summary = "";
  private turnsSinceSummary = 0;

  /** Maximum combined byte size of recent history returned for prompts. */
  private static readonly MAX_PROMPT_BYTES = 50_000;

  constructor(
    private readonly opts: {
      summaryIntervalTurns: number;
      recentWindowTurns: number;
      logger: Logger;
    },
  ) {}

  reset() {
    this.history = [];
    this.summary = "";
    this.turnsSinceSummary = 0;
  }

  seed(lines: HistoryLine[]) {
    this.history = [...lines];
  }

  addPeer(text: string) {
    this.history.push({ role: "user", text });
  }

  addSelf(text: string) {
    this.history.push({ role: "assistant", text });
    this.turnsSinceSummary++;
  }

  getSummary(): string {
    return this.summary;
  }

  getRecentHistory(): HistoryLine[] {
    const window = this.history.length <= this.opts.recentWindowTurns
      ? [...this.history]
      : this.history.slice(-this.opts.recentWindowTurns);
    // Enforce total byte-size cap to prevent context exhaustion.
    let totalBytes = 0;
    const capped: HistoryLine[] = [];
    for (let i = window.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(window[i]!.text, "utf8");
      if (totalBytes + lineBytes > HistoryManager.MAX_PROMPT_BYTES) break;
      totalBytes += lineBytes;
      capped.unshift(window[i]!);
    }
    return capped;
  }

  snapshot(): { summary: string; recent: HistoryLine[]; totalTurns: number } {
    return { summary: this.summary, recent: this.getRecentHistory(), totalTurns: this.history.length };
  }

  async maybeUpdateSummary(brain: Brain, peerName: string): Promise<void> {
    if (this.turnsSinceSummary < this.opts.summaryIntervalTurns) return;
    if (this.history.length <= this.opts.recentWindowTurns) {
      this.turnsSinceSummary = 0;
      return;
    }

    const toSummarize = this.history.slice(0, -this.opts.recentWindowTurns);
    const toKeep = this.history.slice(-this.opts.recentWindowTurns);

    try {
      this.opts.logger.debug("Generating rolling summary...");
      const next = await brain.summarize({
        peerName,
        previousSummary: this.summary,
        transcript: toSummarize,
      });
      const trimmed = String(next ?? "").trim();
      if (trimmed.length > 10) {
        this.summary = trimmed;
        this.history = toKeep;
        this.opts.logger.debug(`Summary updated (${trimmed.length} chars): "${trimmed.slice(0, 120)}..."`);
      }
    } catch (e) {
      this.opts.logger.debug("Summary generation failed", asError(e).message);
    } finally {
      this.turnsSinceSummary = 0;
    }
  }
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(typeof e === "string" ? e : "Unknown error");
}

