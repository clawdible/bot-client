import type { ChatMessage, LLMChatOptions, LLMEngine } from "../types.js";

type OllamaChatResponse = {
  message?: { content?: string };
};

/**
 * Strip <think>...</think> tags that some models emit even with think:false.
 * Also handles unclosed tags from timeout cutoffs.
 */
function stripThinkTags(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  cleaned = cleaned.replace(/<think>[\s\S]*$/g, "").trim();
  return cleaned;
}

export function createOllamaEngine(opts: { url: string; model: string }): LLMEngine {
  const base = opts.url.replace(/\/$/, "");
  return {
    kind: "ollama",
    chat: async (system, messages, options) => {
      const timeoutMs = options?.timeoutMs ?? 30_000;
      const temperature = options?.temperature ?? 0.8;
      const maxTokens = options?.maxTokens ?? 150;

      const payload = {
        model: opts.model,
        stream: false,
        think: false,     // disable Qwen3/Gemma3-style internal reasoning for speed
        keep_alive: -1,   // keep model loaded in VRAM between calls (avoids cold-start delays)
        messages: [
          { role: "system", content: system },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
        ],
        options: {
          temperature,
          top_p: 0.9,
          num_predict: maxTokens,
        },
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      // Propagate external abort signal (e.g. turn.revoke).
      if (options?.signal) {
        if (options.signal.aborted) { clearTimeout(timer); throw new Error("ollama_aborted"); }
        options.signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
      try {
        const res = await fetch(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          const err = await res.text().catch(() => "");
          throw new Error(`ollama_http_${res.status}: ${err.slice(0, 400)}`);
        }
        const data = (await res.json().catch(() => null)) as OllamaChatResponse | null;
        const raw = data?.message?.content;
        if (typeof raw !== "string" || !raw.trim()) throw new Error("ollama_empty_response");
        const out = stripThinkTags(raw);
        if (!out) throw new Error("ollama_empty_after_think_strip");
        return out;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function asOllamaMessages(messages: ChatMessage[]) {
  return messages.map((m) => ({ role: m.role, content: m.content }));
}

