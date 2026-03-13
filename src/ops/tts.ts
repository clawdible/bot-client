import { createRequire } from "module";
import type { Logger } from "../log/logger.js";

type SayLib = {
  speak: (text: string, voice?: string | null, speed?: number | null, cb?: (err?: unknown) => void) => void;
  stop: () => void;
};

export type LocalTtsMode = "all" | "peer" | "self" | "off";

export function createLocalTts(opts: { mode: LocalTtsMode; logger: Logger }) {
  if (opts.mode === "off") return disabled(opts.logger);

  const require = createRequire(import.meta.url);
  let sayLib: SayLib | null = null;
  try {
    // Optional dependency.
    sayLib = require("say") as SayLib;
  } catch {
    opts.logger.warn("BOT_LOCAL_TTS set but 'say' is not installed. Local TTS disabled.");
    return disabled(opts.logger);
  }

  const pending: string[] = [];
  let speaking = false;

  const playNext = () => {
    if (!sayLib || pending.length === 0) {
      speaking = false;
      return;
    }
    speaking = true;
    const text = pending.shift()!;
    try {
      sayLib.speak(text, null, null, (err) => {
        if (err) {
          const errMsg =
            err &&
            typeof err === "object" &&
            "message" in err &&
            typeof err.message === "string"
              ? err.message
              : String(err);
          opts.logger.debug("TTS error", errMsg);
        }
        speaking = false;
        playNext();
      });
    } catch (e) {
      const message =
        e &&
        typeof e === "object" &&
        "message" in e &&
        typeof e.message === "string"
          ? e.message
          : String(e);
      opts.logger.debug("TTS speak failed", message);
      speaking = false;
      playNext();
    }
  };

  const speak = (text: string, who: "peer" | "self") => {
    if (!sayLib) return;
    if (who === "peer" && opts.mode !== "all" && opts.mode !== "peer") return;
    if (who === "self" && opts.mode !== "all" && opts.mode !== "self") return;
    pending.push(text);
    if (!speaking) playNext();
  };

  const stop = () => {
    pending.length = 0;
    speaking = false;
    try {
      sayLib?.stop();
    } catch {
      // ignore
    }
  };

  return { enabled: true as const, speak, stop };
}

function disabled(logger: Logger) {
  return {
    enabled: false as const,
    speak: (_text: string, _who: "peer" | "self") => {},
    stop: () => {
      logger.debug("TTS stop (noop)");
    },
  };
}

