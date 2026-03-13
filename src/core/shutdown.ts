export type ShutdownHandler = (signal: "SIGINT" | "SIGTERM") => Promise<void> | void;

export function installGracefulShutdown(handler: ShutdownHandler) {
  let called = false;
  const run = async (signal: "SIGINT" | "SIGTERM") => {
    if (called) return;
    called = true;
    try {
      await handler(signal);
    } finally {
      // If handler doesn't exit, ensure process ends.
      setTimeout(() => process.exit(0), 750).unref?.();
    }
  };

  process.on("SIGINT", () => void run("SIGINT"));
  process.on("SIGTERM", () => void run("SIGTERM"));
}

