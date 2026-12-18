import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError, NO_KEY_MESSAGE, SITE_URL, VERSION, apiRequest, downloadToFile, redactSecrets } from "./api.js";
import { LANGUAGES, LANGUAGE_CODES } from "./languages.js";
import { DEFAULT_VOICE, VOICES, VOICE_IDS } from "./voices.js";

export interface ServerOptions {
  /** Returns the caller's API key, or undefined if none was provided. */
  getApiKey: () => string | undefined;
  mode: "stdio" | "http";
}

type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function ok(data: unknown, structured?: Record<string, unknown>): ToolResult {
  const result: ToolResult = { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  if (structured) result.structuredContent = structured;
  return result;
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return redactSecrets(err.message);
  if (err instanceof Error) return redactSecrets(err.message);
  return redactSecrets(String(err));
}

const voiceField = z
  .string()
  .max(64)
  .optional()
  .describe(`Voice name, for example "poppy", "arthur" or "isla". Defaults to "${DEFAULT_VOICE}". Call list_voices to see all 28.`);

const speechShape = {
  text: z.string().min(1).max(10_000).describe("The text to speak. Up to 1,000 characters on free keys and 10,000 on paid keys."),
  voice_id: voiceField,
  language: z
    .string()
    .max(16)
    .optional()
    .describe('Language code such as "en", "es" or "ja", or "auto" (the default). Any value other than auto translates the text into that language before speaking. Call list_languages for the full list.'),
  output_format: z.enum(["mp3", "wav"]).optional().describe('Audio format, "mp3" (default) or "wav".'),
  speed: z.number().min(0.5).max(2).optional().describe("Speaking speed from 0.5 to 2.0. Default 1. The engine applies 0.7 to 1.5."),
  sample_rate: z
    .union([z.literal(8000), z.literal(16000), z.literal(22050), z.literal(44100)])
    .optional()
    .describe("Sample rate in Hz: 8000, 16000, 22050 (default) or 44100."),
  speech_tags: z
    .boolean()
    .optional()
    .describe("Set true to interpret inline tags in the text such as <emphasis>, <whisper>, <soft>, [pause] and [laugh]."),
};

type SpeechInput = {
  text: string;
  voice_id?: string;
  language?: string;
  output_format?: "mp3" | "wav";
  speed?: number;
  sample_rate?: number;
  speech_tags?: boolean;
};

function normaliseSpeech(input: SpeechInput): { body?: Record<string, unknown>; error?: string } {
  const body: Record<string, unknown> = { text: input.text };
  if (input.voice_id !== undefined) {
    const v = input.voice_id.trim().toLowerCase();
    if (!VOICE_IDS.includes(v)) {
      return { error: `Unknown voice "${input.voice_id}". Valid voices: ${VOICE_IDS.join(", ")}.` };
    }
    body.voice_id = v;
  }
  if (input.language !== undefined) {
    const l = input.language.trim().toLowerCase();
    if (!LANGUAGE_CODES.includes(l)) {
      return { error: `Unknown language "${input.language}". Use "auto" or one of: ${LANGUAGE_CODES.filter((c) => c !== "auto").join(", ")}.` };
    }
    body.language = l;
  }
  for (const k of ["output_format", "speed", "sample_rate", "speech_tags"] as const) {
    if (input[k] !== undefined) body[k] = input[k];
  }
  return { body };
}

export function createServer(opts: ServerOptions): McpServer {
  const server = new McpServer(
    { name: "sayitapi-mcp", version: VERSION },
    {
      instructions:
        "Text to speech with SayIt API (https://sayitapi.com). Use list_voices and list_languages first; they need no API key. text_to_speech turns text into an MP3 or WAV link that lasts 24 hours, and uses the caller's own SayIt API key. get_account shows the remaining character balance.",
    },
  );

  const requireKey = (): string | undefined => {
    const key = opts.getApiKey()?.trim();
    return key ? key : undefined;
  };

  server.registerTool(
    "list_voices",
    {
      title: "List SayIt API voices",
      description:
        "List the 28 SayIt API text to speech voices with gender, accent, description and suggested uses. Needs no API key. Optional filters narrow the list.",
      inputSchema: {
        gender: z.enum(["Female", "Male"]).optional().describe("Only return voices of this gender."),
        accent: z.string().max(64).optional().describe('Only return voices with this accent, for example "British", "Australian" or "Indian".'),
        search: z.string().max(100).optional().describe("Only return voices whose name, description or suggested uses contain this text."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ gender, accent, search }) => {
      let list = VOICES;
      if (gender) list = list.filter((v) => v.gender === gender);
      if (accent) list = list.filter((v) => v.accent.toLowerCase() === accent.trim().toLowerCase());
      if (search) {
        const q = search.trim().toLowerCase();
        list = list.filter((v) =>
          [v.id, v.name, v.description, v.group, ...v.best_for].some((s) => s.toLowerCase().includes(q)),
        );
      }
      return ok({
        count: list.length,
        default_voice: DEFAULT_VOICE,
        voices: list,
        samples: `${SITE_URL}/voices`,
      });
    },
  );

  server.registerTool(
    "list_languages",
    {
      title: "List supported languages",
      description:
        'List the language codes SayIt API accepts. "auto" speaks the text as written. Any other code translates the text into that language before speaking. Needs no API key.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ok({ count: LANGUAGES.length, languages: LANGUAGES }),
  );

  server.registerTool(
    "text_to_speech",
    {
      title: "Generate speech",
      description:
        "Turn text into speech with one of the 28 SayIt API voices. Returns a signed MP3 or WAV link that works for 24 hours. Uses the caller's own SayIt API key and spends characters from that key's balance (one character per character of text).",
      inputSchema: {
        ...speechShape,
        save_path: z
          .string()
          .min(1)
          .max(1024)
          .optional()
          .describe(
            "Optional file name or path to save the audio to, ending in .mp3 or .wav, for example hello.mp3. Only works when running locally over stdio. Files are saved inside the output directory (SAYIT_OUTPUT_DIR, or ./sayit-output by default) and paths outside it are refused. Existing files are not replaced unless overwrite is true.",
          ),
        overwrite: z
          .boolean()
          .optional()
          .describe("Set true to replace an existing file at save_path. Default false."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      const key = requireKey();
      if (!key) return fail(NO_KEY_MESSAGE);
      const { save_path, overwrite, ...speech } = args;
      const { body, error } = normaliseSpeech(speech);
      if (error || !body) return fail(error ?? "Invalid input.");
      try {
        const result = await apiRequest<Record<string, unknown>>(key, "/v1/tts", { method: "POST", body });
        const out: Record<string, unknown> = { ...result, note: "The audio_url is a signed link and expires after 24 hours." };
        if (save_path) {
          if (opts.mode === "http") {
            out.save_note = "save_path was ignored because saving to disk is only available in local stdio mode.";
          } else if (typeof result.audio_url === "string") {
            const saved = await downloadToFile(result.audio_url, save_path, overwrite === true);
            out.saved_to = saved.path;
            out.saved_bytes = saved.bytes;
          }
        }
        return ok(out, out);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  server.registerTool(
    "text_to_speech_batch",
    {
      title: "Generate several speech clips",
      description:
        "Turn up to 50 texts into speech in one call. Paid SayIt API keys only. Each result is either a finished clip with an audio_url or a failure with an error. Uses the caller's own key.",
      inputSchema: {
        requests: z.array(z.object(speechShape)).min(1).max(50).describe("The clips to generate, 1 to 50 items."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ requests }) => {
      const key = requireKey();
      if (!key) return fail(NO_KEY_MESSAGE);
      const bodies: Record<string, unknown>[] = [];
      for (let i = 0; i < requests.length; i++) {
        const { body, error } = normaliseSpeech(requests[i]);
        if (error || !body) return fail(`Item ${i + 1}: ${error}`);
        bodies.push(body);
      }
      try {
        const result = await apiRequest<Record<string, unknown>>(key, "/v1/tts/batch", {
          method: "POST",
          body: { requests: bodies },
        });
        const out = { ...result, note: "Each audio_url is a signed link and expires after 24 hours." };
        return ok(out, out);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  server.registerTool(
    "get_account",
    {
      title: "Check character balance",
      description:
        "Show the plan, remaining character balance, characters used and limits for the caller's SayIt API key.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const key = requireKey();
      if (!key) return fail(NO_KEY_MESSAGE);
      try {
        const a = await apiRequest<Record<string, unknown>>(key, "/v1/account");
        const out = {
          plan: a.plan,
          chars_balance: a.chars_balance,
          chars_used: a.chars_used,
          max_text_length: a.max_text_length,
          requests_per_minute: a.rpm,
          batch_size: a.batch_size,
        };
        return ok(out, out);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  server.registerTool(
    "get_usage",
    {
      title: "Daily character usage",
      description: "Show characters used per day over the last 30 days for the caller's SayIt API key, plus the total.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const key = requireKey();
      if (!key) return fail(NO_KEY_MESSAGE);
      try {
        const u = await apiRequest<{ days: { date: string; characters: number }[] }>(key, "/v1/account/usage");
        const days = Array.isArray(u?.days) ? u.days : [];
        const total = days.reduce((sum, d) => sum + (d.characters ?? 0), 0);
        const out = { total_characters_30_days: total, days };
        return ok(out, out);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  server.registerTool(
    "list_history",
    {
      title: "Recent speech requests",
      description:
        "List the caller's SayIt API speech requests from the last 24 hours, 10 per page, with voice, characters and audio links.",
      inputSchema: {
        page: z.number().int().min(1).max(10_000).optional().describe("Page number, starting at 1."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ page }) => {
      const key = requireKey();
      if (!key) return fail(NO_KEY_MESSAGE);
      try {
        const h = await apiRequest<Record<string, unknown>>(key, "/v1/history", { query: { page } });
        return ok(h, h);
      } catch (err) {
        return fail(errorMessage(err));
      }
    },
  );

  return server;
}
