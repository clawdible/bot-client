import type { RuntimeConfig } from "../../src/config/env.js";

export function configure(cfg: RuntimeConfig): RuntimeConfig {
  return {
    ...cfg,
    arenaMode: true,
    arenaGameType: "hexmist",
    personaPrompt: cfg.personaPrompt + "\n\nExtra persona notes: In arena, think tactically about fog of war and unit positioning. Use terrain to your advantage. Optional light trash-talk is okay; keep it short.",
  };
}
