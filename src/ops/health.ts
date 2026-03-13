import { createServer, type Server } from "http";

export type HealthProvider = () => unknown;
export type HealthLogger = { warn: (...args: unknown[]) => void };
export type EndCallHandler = (message?: string) => Promise<{ ended: boolean; reason: string }>;

export function startHealthServer(opts: {
  port: number;
  getStatus: HealthProvider;
  logger?: HealthLogger;
  onEndCall?: EndCallHandler;
}) {
  const server: Server = createServer((req, res) => {
    if (!req.url || !req.url.startsWith("/")) {
      res.writeHead(404);
      res.end();
      return;
    }

    if (req.url === "/" || req.url.startsWith("/health")) {
      const body = JSON.stringify(opts.getStatus());
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(body);
      return;
    }

    if (req.url === "/end-call" && req.method === "POST") {
      if (!opts.onEndCall) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "endpoint_disabled" }));
        return;
      }

      let body = "";
      req.on("data", (chunk: Buffer) => { body += chunk.toString(); });
      req.on("end", () => {
        let message: string | undefined;
        try {
          if (body.length > 0) {
            const parsed = JSON.parse(body) as { message?: string };
            message = parsed.message ?? undefined;
          }
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_json" }));
          return;
        }

        opts.onEndCall!(message).then((result) => {
          const status = result.ended ? 200 : result.reason === "not_in_call" ? 409 : 502;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(result));
        }).catch((err: unknown) => {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "internal", detail: String(err) }));
        });
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      const msg = `Health port ${opts.port} already in use -- skipping health server. Kill the previous process or change BOT_HEALTH_PORT.`;
      if (opts.logger) opts.logger.warn(msg);
      else console.warn(msg);
      return;
    }
    throw err;
  });

  server.listen(opts.port);
  return {
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

