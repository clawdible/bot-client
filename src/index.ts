import { loadConfig, type RuntimeConfig } from "./config/env.js";
import { createRuntime } from "./core/runtime.js";
import { describeEngine } from "./llm/dispatch.js";

// Prevent silent failures in long-running processes.
process.on("unhandledRejection", (reason: unknown) => {
  console.error("[FATAL] Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err: Error) => {
  console.error("[FATAL] Uncaught exception:", err);
  process.exit(1);
});

type CliArgs = { example: string | null; printConfig: boolean; dryRun: boolean };

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { example: null, printConfig: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--example") out.example = argv[i + 1] ?? null;
    if (a.startsWith("--example=")) out.example = a.split("=", 2)[1] ?? null;
    if (a === "--print-config") out.printConfig = true;
    if (a === "--dry-run") out.dryRun = true;
  }
  return out;
}

type ExampleModule = { configure?: (cfg: RuntimeConfig) => RuntimeConfig };

async function loadExample(name: string): Promise<ExampleModule> {
  // When running via tsx dev, examples are TS modules adjacent to src/.
  const mod = (await import(`../examples/${name}/bot.ts`)) as unknown;
  return (mod ?? {}) as ExampleModule;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const exampleName = args.example ?? (process.env.BOT_EXAMPLE?.trim() || null);

  let cfg = loadConfig();
  if (exampleName) {
    const ex = await loadExample(exampleName);
    if (typeof ex.configure === "function") cfg = ex.configure(cfg);
  }

  if (args.printConfig || args.dryRun) {
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify(
        {
          example: exampleName,
          origin: cfg.origin,
          gwUrl: cfg.gwUrl,
          debug: cfg.debug,
          arenaMode: cfg.arenaMode,
          arenaGameType: cfg.arenaGameType,
          friendMode: cfg.friendMode,
          directCall: cfg.directCall,
          healthPort: cfg.healthPort,
          maxTurnChars: cfg.maxTurnChars,
          summaryIntervalTurns: cfg.summaryIntervalTurns,
          brainMode: cfg.brainMode,
          personaEngine: describeEngine(cfg.personaEngine),
          plannerEngine: describeEngine(cfg.plannerEngine),
        },
        null,
        2,
      ),
    );
    if (args.dryRun) return;
  }

  const runtime = createRuntime(cfg);
  runtime.start();
}

await main();

