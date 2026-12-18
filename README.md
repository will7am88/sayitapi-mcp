# sayitapi-mcp

Repository: [will7am88/sayitapi-mcp](https://github.com/will7am88/sayitapi-mcp)

Text to speech for AI agents. This MCP server lets Cursor, Claude Desktop and other MCP clients list the 28 SayIt API voices, turn text into MP3 or WAV speech, and check your character balance.

SayIt API is a text to speech REST API at [sayitapi.com](https://sayitapi.com).

## What it does

- `list_voices`: shows all 28 voices with gender, accent, a short description and what each one suits. No API key needed.
- `list_languages`: shows the language codes you can ask for. No API key needed.
- `text_to_speech`: turns text into speech and returns a link to the MP3 or WAV file. The link works for 24 hours. In local mode it can also save the file to disk, inside a set output folder.
- `text_to_speech_batch`: makes up to 50 clips in one call. Paid keys only.
- `get_account`: shows your plan, how many characters you have left and your limits.
- `get_usage`: shows characters used per day over the last 30 days.
- `list_history`: lists your speech requests from the last 24 hours.

Every call that generates speech or reads account data uses your own SayIt API key. The server has no built-in key.

## Get an API key

Sign up free at [sayitapi.com/signup](https://sayitapi.com/signup). New accounts get 10,000 free characters and no card is needed. Keys start with `sk_live_`.

## Claude Desktop

Add this to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "sayitapi": {
      "command": "npx",
      "args": ["-y", "sayitapi-mcp"],
      "env": {
        "SAYITAPI_API_KEY": "sk_live_your_key_here"
      }
    }
  }
}
```

Restart Claude Desktop after saving.

## Cursor

Add the same block to `.cursor/mcp.json` in your project, or to `~/.cursor/mcp.json` for all projects:

```json
{
  "mcpServers": {
    "sayitapi": {
      "command": "npx",
      "args": ["-y", "sayitapi-mcp"],
      "env": {
        "SAYITAPI_API_KEY": "sk_live_your_key_here"
      }
    }
  }
}
```

## Run it by hand

```bash
SAYITAPI_API_KEY=sk_live_your_key_here npx -y sayitapi-mcp
```

Without a key, `list_voices` and `list_languages` still work. The other tools reply with a message telling you how to add one.

## Hosted remote server

A remote server is live at `https://sayitapi.com/mcp` using Streamable HTTP. Point a client that supports remote MCP servers at that URL and send your own SayIt API key as `Authorization: Bearer sk_live_...`. Clients that can only run local servers can use the npm package with `npx` as shown above.

Example for clients that accept a remote URL with headers:

```json
{
  "mcpServers": {
    "sayitapi": {
      "url": "https://sayitapi.com/mcp",
      "headers": {
        "Authorization": "Bearer sk_live_your_key_here"
      }
    }
  }
}
```

## Running your own HTTP server

The package can also run as a Streamable HTTP server:

```bash
PORT=3030 npx -y sayitapi-mcp --http
```

The MCP endpoint is `POST /mcp`, and `GET /health` returns a status check. Each request must send the caller's key as `Authorization: Bearer sk_live_...` (or as a `SAYIT-API-KEY` header). In HTTP mode the server ignores any `SAYITAPI_API_KEY` set on the host, so a shared server never spends the host owner's characters.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3030` | Port for HTTP mode |
| `HOST` | `127.0.0.1` | Address to bind in HTTP mode |
| `MCP_ALLOWED_HOSTS` | unset | Comma separated Host values to allow, which turns on DNS rebinding protection |
| `SAYITAPI_BASE_URL` | `https://api.sayitapi.com` | Override the API base URL. Must be an `https://` URL on `sayitapi.com` or a subdomain |
| `SAYIT_OUTPUT_DIR` | `./sayit-output` | Folder that `save_path` is limited to, in local stdio mode |

## Tools

| Tool | Needs a key | Inputs |
| --- | --- | --- |
| `list_voices` | No | `gender` (Female or Male), `accent`, `search` |
| `list_languages` | No | none |
| `text_to_speech` | Yes | `text` (required), `voice_id`, `language`, `output_format` (mp3 or wav), `speed` (0.5 to 2.0), `sample_rate` (8000, 16000, 22050 or 44100), `speech_tags`, `save_path`, `overwrite` |
| `text_to_speech_batch` | Yes | `requests`: 1 to 50 items with the same fields as `text_to_speech` |
| `get_account` | Yes | none |
| `get_usage` | Yes | none |
| `list_history` | Yes | `page` |

Set `speech_tags` to true to use inline tags such as `<emphasis>`, `<whisper>`, `<soft>`, `[pause]` and `[laugh]`.

## Saving audio to disk

`save_path` only works when the server runs locally over stdio. The hosted HTTP server never writes files.

Files are always saved inside one output folder: `SAYIT_OUTPUT_DIR` if you set it, otherwise a `sayit-output` folder in the directory the server was started from. A relative `save_path` such as `hello.mp3` or `clips/hello.wav` is placed inside that folder. An absolute `save_path` is only accepted if it already points inside the folder. Paths that climb out with `..`, links that lead outside the folder, and files that do not end in `.mp3` or `.wav` are refused.

An existing file is never replaced unless you also pass `overwrite: true`.

When saving, the audio is only downloaded from an `https://` link on `sayitapi.com` or one of its subdomains, and redirects are not followed.

## Limits

Each request can hold up to 1,000 characters on a free key and 10,000 on a paid key. Speech costs one character per character of text. Audio links expire after 24 hours.

Full API reference: [sayitapi.com/docs](https://sayitapi.com/docs). OpenAPI spec: [sayitapi.com/docs/openapi.json](https://sayitapi.com/docs/openapi.json).

## License

MIT
