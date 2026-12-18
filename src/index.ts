#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VERSION, redactSecrets } from "./api.js";
import { createServer } from "./server.js";

const HELP = `sayitapi-mcp ${VERSION}

MCP server for SayIt API text to speech (https://sayitapi.com).

Usage:
  sayitapi-mcp            Run over stdio (default, for Claude Desktop, Cursor and other local clients)
  sayitapi-mcp --http     Run as a Streamable HTTP server on PORT (default 3030)
  sayitapi-mcp --version  Print the version
  sayitapi-mcp --help     Show this help

Environment:
  SAYITAPI_API_KEY   Your SayIt API key. Used in stdio mode only.
  SAYITAPI_BASE_URL  Override the API base URL (default https://api.sayitapi.com).
                     Must be an https:// URL on sayitapi.com or a subdomain.
  SAYIT_OUTPUT_DIR   Folder that save_path is limited to (default ./sayit-output)
`;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(VERSION + "\n");
    return;
  }
  if (args.includes("--http")) {
    await import("./http.js");
    return;
  }

  // stdio mode: the key comes from the local user's environment.
  const server = createServer({
    mode: "stdio",
    getApiKey: () => process.env.SAYITAPI_API_KEY,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`sayitapi-mcp ${VERSION} running on stdio`);
}

main().catch((err) => {
  console.error("sayitapi-mcp failed to start:", redactSecrets(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
