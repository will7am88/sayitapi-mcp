#!/usr/bin/env node
import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import express, { type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { VERSION, redactSecrets } from "./api.js";
import { createServer } from "./server.js";

// HTTP mode never uses a key from the server environment. Each request must
// bring its own key, so a hosted server cannot spend the host owner's credits.
const requestKey = new AsyncLocalStorage<string | undefined>();

export function keyFromHeaders(req: Pick<IncomingMessage, "headers">): string | undefined {
  const auth = req.headers["authorization"];
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1].trim()) return m[1].trim();
  }
  const direct = req.headers["sayit-api-key"];
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  return undefined;
}

function methodNotAllowed(res: Response) {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Send MCP requests with POST /mcp." },
    id: null,
  });
}

export function createHttpApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", name: "sayitapi-mcp", version: VERSION });
  });

  const allowedHosts = (process.env.MCP_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

  app.post("/mcp", async (req: Request, res: Response) => {
    const key = keyFromHeaders(req);
    const server = createServer({ mode: "http", getApiKey: () => requestKey.getStore() });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      ...(allowedHosts.length > 0 ? { enableDnsRebindingProtection: true, allowedHosts } : {}),
    });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await requestKey.run(key, () => transport.handleRequest(req, res, req.body));
    } catch (err) {
      console.error("MCP request failed:", redactSecrets(err instanceof Error ? err.message : String(err)));
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  app.get("/mcp", (_req, res) => methodNotAllowed(res));
  app.delete("/mcp", (_req, res) => methodNotAllowed(res));

  return app;
}

export function startHttpServer() {
  const port = Number(process.env.PORT ?? 3030);
  const host = process.env.HOST ?? "127.0.0.1";
  const app = createHttpApp();
  return app.listen(port, host, () => {
    console.error(`sayitapi-mcp ${VERSION} Streamable HTTP listening on http://${host}:${port}/mcp`);
  });
}

startHttpServer();
