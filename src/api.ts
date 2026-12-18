import fs from "node:fs/promises";
import path from "node:path";

export const VERSION = "0.1.0";
export const SITE_URL = "https://sayitapi.com";

export function baseUrl(): string {
  return (process.env.SAYITAPI_BASE_URL || "https://api.sayitapi.com").replace(/\/+$/, "");
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
    public code?: string,
  ) {
    super(message);
  }
}

export const NO_KEY_MESSAGE =
  "No SayIt API key provided. Set SAYITAPI_API_KEY in your MCP client config (stdio mode), or send an Authorization: Bearer <key> header (HTTP mode). You can get a free key at https://sayitapi.com/signup.";

type Method = "GET" | "POST";

interface RequestOptions {
  method?: Method;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
}

function friendlyError(status: number, code: string | undefined, message: string, retryAfter: string | null): string {
  switch (code) {
    case "invalid_api_key":
      return `SayIt API rejected the key (invalid_api_key): ${message} Check the key and try again.`;
    case "quota_exceeded":
      return `Not enough characters left on this SayIt API key (quota_exceeded): ${message} You can top up at https://sayitapi.com/dashboard.`;
    case "rate_limit_exceeded":
      return `Rate limit reached (rate_limit_exceeded): ${message}${retryAfter ? ` Wait ${retryAfter} seconds before trying again.` : ""}`;
    case "plan_required":
      return `This needs a paid SayIt API key (plan_required): ${message}`;
    default:
      return `SayIt API error ${status}${code ? ` (${code})` : ""}: ${message}`;
  }
}

export async function apiRequest<T = unknown>(apiKey: string, endpoint: string, opts: RequestOptions = {}): Promise<T> {
  const url = new URL(baseUrl() + endpoint);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = {
    "SAYIT-API-KEY": apiKey,
    Accept: "application/json",
    "User-Agent": `sayitapi-mcp/${VERSION}`,
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(125_000),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ApiError(`Could not reach the SayIt API at ${baseUrl()} (${reason}).`);
  }

  const text = await res.text();
  let data: any = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }

  if (!res.ok) {
    const code = data?.error?.code as string | undefined;
    const message = (data?.error?.message as string | undefined) ?? (text.slice(0, 200) || res.statusText);
    throw new ApiError(friendlyError(res.status, code, message, res.headers.get("retry-after")), res.status, code);
  }
  return data as T;
}

export async function downloadToFile(audioUrl: string, savePath: string): Promise<number> {
  if (!path.isAbsolute(savePath)) {
    throw new ApiError(`save_path must be an absolute path, got "${savePath}".`);
  }
  const res = await fetch(audioUrl, { signal: AbortSignal.timeout(125_000) });
  if (!res.ok) {
    throw new ApiError(`The clip was created but could not be downloaded (HTTP ${res.status}). The audio_url still works.`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(path.dirname(savePath), { recursive: true });
  await fs.writeFile(savePath, buf);
  return buf.length;
}
