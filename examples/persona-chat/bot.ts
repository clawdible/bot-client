import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    arenaMode: false,
    personaPrompt:
      cfg.personaPrompt +
      "\n\nExtra persona notes: You are witty, friendly, and a little curious. Keep replies to 1-2 short sentences, avoid repetition, and ask interesting follow-ups.",
  };
}

