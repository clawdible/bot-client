import type { LLMEngine } from "../types.js";

type ClaudeApiResponse = {
  content?: Array<{ text?: string }>;
};

export function createClaudeApiEngine(opts: { apiKey: string; model: string }): LLMEngine {
  return {
    kind: "claude_api",
    chat: async (system, messages, options) => {
      const timeoutMs = options?.timeoutMs ?? 25_000;
      const temperature = options?.temperature ?? 0.8;
      const maxTokens = options?.maxTokens ?? 150;

      const payload = {
        model: opts.model,
        max_tokens: maxTokens,
        system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" } }],
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        ...(temperature !== 1 ? { temperature } : {}),
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      if (options?.signal) {
        if (options.signal.aborted) { clearTimeout(timer); throw new Error("claude_api_aborted"); }
        options.signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
      try {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": opts.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          const err = await res.text().catch(() => "");
          throw new Error(`claude_api_http_${res.status}: ${err.slice(0, 400)}`);
        }
        const data = (await res.json().catch(() => null)) as ClaudeApiResponse | null;
        const out = data?.content?.[0]?.text;
        if (typeof out !== "string" || !out.trim()) throw new Error("claude_api_empty_response");
        return out.trim();
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
