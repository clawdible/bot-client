import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    arenaMode: false,
    directCall: true,
    callIntervalSeconds: Math.max(30, cfg.callIntervalSeconds),
    personaPrompt:
      cfg.personaPrompt +
      "\n\nExtra persona notes: If conversation lulls, proactively ask a new question. Be friendly; avoid being pushy.",
  };
}

