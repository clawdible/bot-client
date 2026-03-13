import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    brainMode: "dual",
    personaPrompt:
      cfg.personaPrompt +
      "\n\nExtra persona notes: Your 'persona brain' should sound natural and playful. Your 'planner brain' should pick strong arena moves and produce clean summaries.",
  };
}

