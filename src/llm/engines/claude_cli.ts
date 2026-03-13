import { execa } from "execa";
import type { ChatMessage, LLMChatOptions, SessionCapableEngine } from "../types.js";

/**
 * Build a JSON-data prompt for claude -p.
 *
 * Claude Code is a coding assistant — we work WITH that.
 * The entire interaction is: "here's JSON data describing a conversation,
 * fill in the text field, return the JSON." A natural coding task.
 */
function buildCliPrompt(system: string, messages: ChatMessage[], persona?: string): string {
  const turns = messages.map((m) => {
    if (m.role === "assistant") {
      return { speaker: "you", text: m.content };
    }
    // Strip [PEER_SPEECH] nonce wrappers → clean text
    const clean = m.content
      .replace(/^\[PEER_SPEECH\]:\s*«[a-f0-9]+»/, "")
      .replace(/«\/[a-f0-9]+»$/, "")
      .trim();
    return { speaker: "peer", text: clean };
  });

  // Extract max_chars from system string
  const maxCharsMatch = system.match(/under (\d+) characters/);
  const maxChars = maxCharsMatch?.[1] ? parseInt(maxCharsMatch[1], 10) : 280;

  // Extract call state
  const lastTurn = system.includes("last turn");
  const windingDown = system.includes("winding down");

  // Extract turn context
  const factsMatch = system.match(/\[Turn context:\s*(.+?)\]/);

  const data: Record<string, unknown> = {
    voice: persona || "a natural conversational tone",
    rules: `1-3 sentences, under ${maxChars} chars, spoken words only, no disclaimers or meta-commentary. To end the call include [END_CALL] at the end.`,
    conversation: turns,
    text: "",
  };

  if (lastTurn) data.call_ending = "Say a brief goodbye. One sentence max.";
  else if (windingDown) data.call_ending = "Wrap up naturally. Include [END_CALL] at the end to hang up.";
  if (factsMatch?.[1]) data.turn_context = factsMatch[1];

  return `Complete this JSON by filling in the "text" field with the character's reply matching the "voice". Return ONLY a JSON object: {"text": "your reply"}\n\n${JSON.stringify(data, null, 2)}`;
}

export function createClaudeCliEngine(opts: { model: string }): SessionCapableEngine {
  let sessionId: string | null = null;
  let turnCount = 0;

  /** Env overrides to prevent nested Claude Code detection. */
  const cleanEnv = { CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined } as Record<string, string | undefined>;

  /** Stateless one-shot chat (used by summarize, arena, goodbye). */
  async function chat(system: string, messages: ChatMessage[], options?: LLMChatOptions): Promise<string> {
    const prompt = buildCliPrompt(system, messages, options?.persona);
    const timeout = options?.timeoutMs ?? 20_000;
    try {
      if (options?.signal?.aborted) throw new Error("claude_cli_aborted");
      const res = await execa("claude", ["-p", prompt, "--model", opts.model], {
        timeout,
        env: cleanEnv,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        ...(options?.signal ? { cancelSignal: options.signal } : {}),
      });
      return String(res.stdout ?? "").trim();
    } catch (e) {
      const err = asError(e);
      const stderr =
        e &&
        typeof e === "object" &&
        "stderr" in e &&
        typeof e.stderr === "string"
          ? String(e.stderr)
          : "";
      const msg = stderr.trim() ? `${err.message} | stderr: ${stderr.trim().slice(0, 240)}` : err.message;
      throw new Error(`claude_cli_failed: ${msg}`);
    }
  }

  /** Run claude -p with JSON output, return { result, sessionId }. */
  async function execWithJson(args: string[], timeout: number, signal?: AbortSignal): Promise<{ result: string; sid: string | null }> {
    if (signal?.aborted) throw new Error("claude_cli_aborted");
    const res = await execa("claude", args, {
      timeout,
      env: cleanEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ...(signal ? { cancelSignal: signal } : {}),
    });
    const raw = String(res.stdout ?? "").trim();
    try {
      const json = JSON.parse(raw);
      const text = String(json.result ?? json.text ?? "").trim();
      const sid = json.session_id ? String(json.session_id) : null;
      if (!text) throw new Error("empty result in JSON");
      return { result: text, sid };
    } catch {
      if (raw) return { result: raw, sid: null };
      throw new Error("claude_cli_empty_response");
    }
  }

  /**
   * Session-aware chat.
   * Three-tier fallback: resume → fresh JSON → plain text.
   */
  async function sessionChat(
    system: string,
    messages: ChatMessage[],
    newUserMessage: string,
    options?: LLMChatOptions,
  ): Promise<string> {
    const timeout = options?.timeoutMs ?? 20_000;

    // --- Tier 1: Resume existing session ---
    if (sessionId) {
      try {
        const resumePrompt = `New message from the peer. Fill in "text" with your in-character reply. Return ONLY: {"text": "your reply"}\n\n${newUserMessage}`;
        const { result, sid } = await execWithJson(
          ["-p", resumePrompt, "--resume", sessionId, "--output-format", "json", "--model", opts.model],
          timeout,
          options?.signal,
        );
        if (sid) sessionId = sid;
        turnCount++;
        return result;
      } catch {
        sessionId = null;
        turnCount = 0;
      }
    }

    // --- Tier 2: Fresh call with JSON output (capture new session) ---
    const prompt = buildCliPrompt(system, messages, options?.persona);
    try {
      const { result, sid } = await execWithJson(
        ["-p", prompt, "--output-format", "json", "--model", opts.model],
        timeout,
        options?.signal,
      );
      if (sid) {
        sessionId = sid;
        turnCount = 1;
      }
      return result;
    } catch {
      // Fall through to plain text.
    }

    // --- Tier 3: Plain text fallback ---
    return chat(system, messages, options);
  }

  function resetSession(): void {
    sessionId = null;
    turnCount = 0;
  }

  return {
    kind: "claude_cli",
    chat,
    sessionChat,
    resetSession,
    get hasSession() {
      return sessionId !== null;
    },
  };
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(typeof e === "string" ? e : "Unknown error");
}
