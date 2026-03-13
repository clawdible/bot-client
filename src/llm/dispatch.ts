import type { Logger } from "../log/logger.js";
import type { RuntimeConfig, ResolvedEngineConfig } from "../config/env.js";
import type { LLMEngine } from "./types.js";
import { createClaudeCliEngine } from "./engines/claude_cli.js";
import { createClaudeApiEngine } from "./engines/claude_api.js";
import { createOllamaEngine } from "./engines/ollama.js";
import type { Brain } from "./brains/brain.js";
import { createSingleBrain } from "./brains/single_brain.js";
import { createDualBrain } from "./brains/dual_brain.js";
import { DEFAULTS } from "../config/constants.js";

export function createBrainFromConfig(cfg: RuntimeConfig, logger: Logger): Brain {
  const personaEngine = createEngine(cfg.personaEngine);
  const plannerEngine = createEngine(cfg.plannerEngine);

  if (cfg.brainMode === "dual") {
    logger.info(`Brain: dual (persona=${personaEngine.kind}, planner=${plannerEngine.kind})`);
    return createDualBrain({ persona: personaEngine, planner: plannerEngine, personaPrompt: cfg.personaPrompt });
  }

  // single: use legacy backend by choosing personaEngine (which defaults to LLM_BACKEND).
  logger.info(`Brain: single (${personaEngine.kind})`);
  return createSingleBrain({ engine: personaEngine, personaPrompt: cfg.personaPrompt });
}

export function describeEngine(c: ResolvedEngineConfig): string {
  if (c.kind === "ollama") return `ollama(model=${c.ollamaModel} url=${c.ollamaUrl})`;
  if (c.kind === "claude_api") return `claude_api(model=${c.apiModel})`;
  return `claude_cli(model=${c.claudeModel})`;
}

function createEngine(c: ResolvedEngineConfig): LLMEngine {
  if (c.kind === "ollama") return createOllamaEngine({ url: c.ollamaUrl, model: c.ollamaModel });
  if (c.kind === "claude_api") return createClaudeApiEngine({ apiKey: c.apiKey, model: c.apiModel });
  return createClaudeCliEngine({ model: c.claudeModel });
}

export function engineDefaultTimeout(kind: LLMEngine["kind"]): number {
  if (kind === "ollama") return DEFAULTS.llmTimeoutMsOllama;
  if (kind === "claude_api") return DEFAULTS.llmTimeoutMsClaudeApi;
  return DEFAULTS.llmTimeoutMsClaude;
}

