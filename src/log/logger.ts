export type LogLevel = "debug" | "info" | "warn" | "error";

export type Logger = {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  child: (meta: Record<string, unknown>) => Logger;
};

function fmtTs(t0: number) {
  return `[+${((Date.now() - t0) / 1000).toFixed(2)}s]`;
}

export function createLogger(opts: { debug: boolean; meta?: Record<string, unknown> }): Logger {
  const t0 = Date.now();
  const baseMeta = opts.meta ?? {};

  const write =
    (level: LogLevel) =>
    (...args: unknown[]) => {
      if (level === "debug" && !opts.debug) return;
      const meta = Object.keys(baseMeta).length ? ` ${safeJson(baseMeta)}` : "";
      const tag = level === "info" ? "" : ` [${level}]`;
      // eslint-disable-next-line no-console
      console.log(`${fmtTs(t0)}${tag}${meta}`, ...args);
    };

  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    child: (meta) => createLogger({ debug: opts.debug, meta: { ...baseMeta, ...meta } }),
  };
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return '"[unserializable]"';
  }
}

