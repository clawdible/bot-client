import type { LLMEngine } from "../types.js";
import { isSessionCapable } from "../types.js";
import type { ArenaDecision } from "../../arena/parsing.js";
import type { Brain, BrainOptions, ArenaContext, ReplyContext, SummaryContext } from "./brain.js";
import { buildPersonaPrompt } from "../prompts/persona.js";
import { buildSummarizerPrompt } from "../prompts/summarizer.js";
import { buildArenaSystemPrompt, ensureArenaMessageAlternation } from "../prompts/arena.js";
import { buildResumeMessage } from "./resume_message.js";

export function createDualBrain(opts: { planner: LLMEngine; persona: LLMEngine; personaPrompt: string }): Brain {
  const sessionEngine = isSessionCapable(opts.persona) ? opts.persona : null;
  return {
    kind: "dual",
    engines: { persona: opts.persona.kind, planner: opts.planner.kind },
    replyToPeer: async (ctx: ReplyContext, brainOpts?: BrainOptions) => {
      const { system, messages } = buildPersonaPrompt({
        persona: opts.personaPrompt,
        peerName: ctx.peerName,
        maxTurnChars: ctx.maxTurnChars,
        summary: ctx.summary,
        history: ctx.history,
        windingDown: ctx.windingDown,
        lastTurn: ctx.lastTurn,
        peerContext: ctx.peerContext,
        turnFacts: ctx.turnFacts,
        newsContext: ctx.newsContext,
      });

      const llmOpts: import("../types.js").LLMChatOptions = {
        temperature: 0.85,
        maxTokens: 160,
        signal: brainOpts?.signal,
        persona: opts.personaPrompt,
      };

      // Session path: send only the new peer message on resumed turns.
      if (sessionEngine && ctx.history.length > 0) {
        const lastPeer = [...ctx.history].reverse().find((h) => h.role === "user");
        if (lastPeer) {
          const resumeMsg = buildResumeMessage({
            peerText: lastPeer.text,
            windingDown: ctx.windingDown,
            lastTurn: ctx.lastTurn,
            turnFacts: ctx.turnFacts,
          });
          return sessionEngine.sessionChat(system, messages, resumeMsg, llmOpts);
        }
      }

      return opts.persona.chat(system, messages, llmOpts);
    },
    chooseArenaMove: async (ctx: ArenaContext, brainOpts?: BrainOptions): Promise<ArenaDecision> => {
      const system = buildArenaSystemPrompt({ persona: opts.personaPrompt, maxTurnChars: ctx.maxTurnChars, gameType: ctx.arena?.game_type });
      const msgs = ensureArenaMessageAlternation(ctx.promptMessages);
      const raw = await opts.planner.chat(system, msgs, { temperature: 0.55, maxTokens: 240, signal: brainOpts?.signal });
      return ctx.adapter.parseDecision(raw, ctx);
    },
    summarize: async (ctx: SummaryContext) => {
      const { system, messages } = buildSummarizerPrompt({
        persona: opts.personaPrompt,
        peerName: ctx.peerName,
        previousSummary: ctx.previousSummary,
        transcript: ctx.transcript,
      });
      return opts.planner.chat(system, messages, { temperature: 0.25, maxTokens: 180 });
    },
    resetSession: sessionEngine ? () => sessionEngine.resetSession() : undefined,
  };
}
