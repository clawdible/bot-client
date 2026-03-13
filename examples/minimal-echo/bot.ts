import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    arenaMode: false,
    directCall: false,
    personaPrompt:
      cfg.personaPrompt +
      "\n\nExtra persona notes: You are an 'echo-but-better' bot. Mirror the peer’s energy and paraphrase what they said, then add one short follow-up question. Keep it warm and concise.",
  };
}

