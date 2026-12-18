import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";

export const VERSION = "0.1.0";
export const SITE_URL = "https://sayitapi.com";

const DEFAULT_BASE_URL = "https://api.sayitapi.com";
const API_TIMEOUT_MS = 125_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_API_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const ALLOWED_AUDIO_EXTENSIONS = [".mp3", ".wav"];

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

/** Remove API keys and bearer tokens from text that may be shown to the caller or logged. */
export function redactSecrets(text: string, extraSecret?: string): string {
  let out = text;
  if (extraSecret && extraSecret.length >= 6) out = out.split(extraSecret).join("[redacted]");
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/sk_(live|test)_[A-Za-z0-9_-]+/g, "sk_$1_[redacted]");
}

function isSayitHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "sayitapi.com" || h.endsWith(".sayitapi.com");
}

/**
 * The API base URL. Only https:// URLs on sayitapi.com or a subdomain are accepted,
 * so a bad SAYITAPI_BASE_URL can never send the caller's API key to another host.
 */
export function baseUrl(): string {
  const raw = (process.env.SAYITAPI_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError("SAYITAPI_BASE_URL is not a valid URL. Use https://api.sayitapi.com.");
  }
  if (url.protocol !== "https:" || !isSayitHost(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new ApiError("SAYITAPI_BASE_URL must be an https:// URL on sayitapi.com or one of its subdomains.");
  }
  return raw;
}

type Method = "GET" | "POST";

interface RequestOptions {
  method?: Method;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
}

function friendlyError(status: number, code: string | undefined, message: string, retryAfter: string | null): string {
  switch (code) {
    case "invalid_api_key":
      return "SayIt API rejected the key (invalid_api_key). Check the key and try again.";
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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Read a response body, refusing bodies larger than maxBytes. */
async function readBodyLimited(res: Response, maxBytes: number, what: string): Promise<Buffer> {
  const limitMb = Math.round(maxBytes / 1024 / 1024);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ApiError(`The ${what} is larger than the ${limitMb} MB limit.`);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ApiError(`The ${what} is larger than the ${limitMb} MB limit.`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks);
}

export async function apiRequest<T = unknown>(apiKey: string, endpoint: string, opts: RequestOptions = {}): Promise<T> {
  const base = baseUrl();
  const url = new URL(base + endpoint);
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
      redirect: "error",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ApiError(redactSecrets(`Could not reach the SayIt API at ${base} (${reason}).`, apiKey));
  }

  let text: string;
  try {
    text = (await readBodyLimited(res, MAX_API_RESPONSE_BYTES, "SayIt API response")).toString("utf8");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError("Could not read the SayIt API response.");
  }
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  const errObj = asRecord(asRecord(data)?.error);

  if (!res.ok) {
    const code = typeof errObj?.code === "string" ? errObj.code.slice(0, 64) : undefined;
    const rawMessage = typeof errObj?.message === "string" ? errObj.message : text.slice(0, 200) || res.statusText;
    const message = redactSecrets(rawMessage.slice(0, 300), apiKey);
    throw new ApiError(redactSecrets(friendlyError(res.status, code, message, res.headers.get("retry-after")), apiKey), res.status, code);
  }
  return data as T;
}

/** Check that an audio link is an https:// URL on sayitapi.com or a subdomain. */
export function validateAudioUrl(audioUrl: string): URL {
  let url: URL;
  try {
    url = new URL(audioUrl);
  } catch {
    throw new ApiError("The clip was created but its audio_url is not a valid URL, so it was not saved.");
  }
  if (url.protocol !== "https:" || !isSayitHost(url.hostname) || url.username || url.password) {
    throw new ApiError("The clip was created but its audio_url is not an https:// link on sayitapi.com, so it was not downloaded.");
  }
  return url;
}

/** Directory that save_path is confined to: SAYIT_OUTPUT_DIR, or ./sayit-output in the current working directory. */
export function outputDir(): string {
  const configured = process.env.SAYIT_OUTPUT_DIR?.trim();
  return path.resolve(configured ? configured : path.join(process.cwd(), "sayit-output"));
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

async function realpathOrNull(p: string): Promise<string | null> {
  try {
    return await fs.realpath(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Resolve save_path inside the output directory. Relative paths are taken from the
 * output directory. Absolute paths must already point inside it. Traversal with
 * "..", links that lead outside, and extensions other than .mp3 or .wav are refused.
 */
export async function resolveSavePath(savePath: string): Promise<string> {
  if (savePath.includes("\0")) throw new ApiError("save_path contains an invalid character.");
  const dir = outputDir();
  const target = path.isAbsolute(savePath) ? path.resolve(savePath) : path.resolve(dir, savePath);
  const ext = path.extname(target).toLowerCase();
  if (!ALLOWED_AUDIO_EXTENSIONS.includes(ext)) {
    throw new ApiError(`save_path must end in .mp3 or .wav, got "${savePath}".`);
  }

  await fs.mkdir(dir, { recursive: true });
  const realDir = await fs.realpath(dir);

  // Map the target into the real output directory in case the output directory path contains links.
  let mapped: string | undefined;
  for (const base of new Set([dir, realDir])) {
    if (isInside(base, target)) mapped = path.join(realDir, path.relative(base, target));
  }
  if (!mapped) {
    throw new ApiError(
      `save_path must stay inside the output directory ${dir}. Use a file name such as "hello.mp3", or set SAYIT_OUTPUT_DIR.`,
    );
  }

  // Walk each parent folder and make sure no link leads outside the output directory.
  const parent = path.dirname(mapped);
  const relParent = path.relative(realDir, parent);
  let current = realDir;
  for (const part of relParent === "" ? [] : relParent.split(path.sep)) {
    const next = path.join(current, part);
    let real = await realpathOrNull(next);
    if (real === null) {
      await fs.mkdir(next).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "EEXIST") throw err;
      });
      real = await fs.realpath(next);
    }
    if (real !== realDir && !isInside(realDir, real)) {
      throw new ApiError("save_path goes through a link that leads outside the output directory.");
    }
    if (!(await fs.stat(real)).isDirectory()) throw new ApiError(`"${next}" is not a directory.`);
    current = real;
  }

  const finalPath = path.join(current, path.basename(mapped));
  try {
    const lst = await fs.lstat(finalPath);
    if (lst.isSymbolicLink()) throw new ApiError("save_path points to a symbolic link, which is not allowed.");
    if (!lst.isFile()) throw new ApiError(`"${finalPath}" exists and is not a regular file.`);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  return finalPath;
}

async function refuseIfExists(target: string): Promise<void> {
  try {
    await fs.lstat(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  throw new ApiError(`"${target}" already exists. Choose another save_path, or set overwrite to true to replace it.`);
}

export async function downloadToFile(
  audioUrl: string,
  savePath: string,
  overwrite = false,
): Promise<{ path: string; bytes: number }> {
  const url = validateAudioUrl(audioUrl);
  const target = await resolveSavePath(savePath);
  if (!overwrite) await refuseIfExists(target);

  let res: Response;
  try {
    res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch {
    throw new ApiError("The clip was created but could not be downloaded (network error or redirect). The audio_url still works.");
  }
  if (!res.ok) {
    throw new ApiError(`The clip was created but could not be downloaded (HTTP ${res.status}). The audio_url still works.`);
  }
  const buf = await readBodyLimited(res, MAX_AUDIO_BYTES, "audio download");

  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const flags = overwrite
    ? fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | noFollow
    : fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollow;
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(target, flags, 0o644);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      throw new ApiError(`"${target}" already exists. Choose another save_path, or set overwrite to true to replace it.`);
    }
    if (code === "ELOOP") throw new ApiError("save_path points to a symbolic link, which is not allowed.");
    throw err;
  }
  try {
    await handle.writeFile(buf);
  } finally {
    await handle.close();
  }
  return { path: target, bytes: buf.length };
}
