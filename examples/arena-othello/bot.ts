import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    arenaMode: true,
    arenaGameType: "othello",
    personaPrompt: cfg.personaPrompt + "\n\nExtra persona notes: In arena, be competitive but not toxic. Optional light trash-talk is okay; keep it short.",
  };
}
