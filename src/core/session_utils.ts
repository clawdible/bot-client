import type { HistoryLine } from "./history.js";

export function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

export function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(typeof e === "string" ? e : "Unknown error");
}

export function safeSliceJson(v: unknown, max: number): string {
  try {
    const s = JSON.stringify(v);
    return s.length <= max ? s : s.slice(0, max);
  } catch {
    return "[unserializable]";
  }
}

export function normalizeForReplyContext(history: HistoryLine[], peerName: string) {
  const merged: HistoryLine[] = [];
  for (const h of history) {
    const last = merged[merged.length - 1];
    if (last && last.role === h.role) last.text += " " + h.text;
    else merged.push({ ...h });
  }

  if (merged.length > 0 && merged[0]!.role === "assistant") {
    merged.unshift({ role: "user", text: `[Continuing a live call with ${peerName}.]` });
  }
  if (merged.length > 0 && merged[merged.length - 1]!.role === "assistant") {
    merged.push({ role: "user", text: `[It's your turn to speak again. Respond naturally to the conversation so far.]` });
  }
  return merged;
}

export function formatTextForLog(text: string, opts: { enabled: boolean; maxPreview?: number }): string {
  const t = String(text ?? "");
  if (!opts.enabled) return `[REDACTED len=${t.length}]`;
  const max = opts.maxPreview ?? 160;
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)) + "…";
}

