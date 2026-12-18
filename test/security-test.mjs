
// Security checks for save_path, audio_url and base URL handling. No API key needed.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sayit-sec-"));
const out = path.join(tmp, "out");
const outside = path.join(tmp, "outside");
fs.mkdirSync(outside);
process.env.SAYIT_OUTPUT_DIR = out;
process.chdir(tmp);

const api = await import("../dist/api.js");
let pass = 0;
async function rejects(label, fn, re) {
  try {
    await fn();
  } catch (err) {
    assert.match(String(err.message), re, label);
    pass++;
    console.log("ok  reject:", label, "::", err.message);
    return;
  }
  throw new Error("expected rejection: " + label);
}
async function accepts(label, fn, expected) {
  const got = await fn();
  assert.equal(got, expected, label);
  pass++;
  console.log("ok  accept:", label, "->", got);
}

const realOut = () => { fs.mkdirSync(out, { recursive: true }); return fs.realpathSync(out); };

// Local servers: https check happens before any fetch, so plain http servers prove refusal.
let hits = 0;
const evil = http.createServer((req, res) => { hits++; res.end("evil"); });
await new Promise((r) => evil.listen(0, "127.0.0.1", r));
const evilPort = evil.address().port;

await accepts("relative name", () => api.resolveSavePath("hello.mp3"), path.join(realOut(), "hello.mp3"));
await accepts("relative subfolder", () => api.resolveSavePath("clips/a.wav"), path.join(realOut(), "clips", "a.wav"));
await accepts("absolute inside", () => api.resolveSavePath(path.join(out, "b.mp3")), path.join(realOut(), "b.mp3"));
await rejects("absolute outside", () => api.resolveSavePath(path.join(outside, "x.mp3")), /inside the output directory/);
await rejects("absolute system path", () => api.resolveSavePath("/tmp/evil.mp3"), /inside the output directory/);
await rejects("dot dot relative", () => api.resolveSavePath("../outside/x.mp3"), /inside the output directory/);
await rejects("dot dot nested", () => api.resolveSavePath("clips/../../outside/x.mp3"), /inside the output directory/);
await rejects("bad extension", () => api.resolveSavePath("run.sh"), /\.mp3 or \.wav/);
await rejects("no extension", () => api.resolveSavePath("hello"), /\.mp3 or \.wav/);
await rejects("output dir itself", () => api.resolveSavePath(out), /\.mp3 or \.wav|inside/);

fs.symlinkSync(outside, path.join(out, "link"));
await rejects("symlinked subfolder", () => api.resolveSavePath("link/x.mp3"), /link that leads outside/);
fs.writeFileSync(path.join(outside, "target.mp3"), "x");
fs.symlinkSync(path.join(outside, "target.mp3"), path.join(out, "sl.mp3"));
await rejects("symlink file target", () => api.resolveSavePath("sl.mp3"), /symbolic link/);
fs.mkdirSync(path.join(out, "adir.mp3"));
await rejects("directory target", () => api.resolveSavePath("adir.mp3"), /not a regular file/);
assert.equal(fs.existsSync(path.join(outside, "x.mp3")), false);

for (const u of [
  "http://api.sayitapi.com/audio/x.mp3",
  "file:///etc/passwd",
  "https://evil.example/x.mp3",
  "https://sayitapi.com.evil.example/x.mp3",
  "https://notsayitapi.com/x.mp3",
  "https://user:pw@api.sayitapi.com/x.mp3",
  "not a url",
  "http://127.0.0.1:" + evilPort + "/x.mp3",
]) {
  await rejects("audio_url " + u, () => api.downloadToFile(u, "dl.mp3"), /audio_url/);
}
assert.equal(hits, 0, "no request reached the local server");
assert.equal(api.validateAudioUrl("https://api.sayitapi.com/audio/x.mp3?sig=1").hostname, "api.sayitapi.com");
pass++;

for (const b of ["http://api.sayitapi.com", "https://evil.example", "https://sayitapi.com.evil.example", "ftp://api.sayitapi.com", "garbage"]) {
  process.env.SAYITAPI_BASE_URL = b;
  await rejects("base " + b, () => api.baseUrl(), /SAYITAPI_BASE_URL/);
}
process.env.SAYITAPI_BASE_URL = "https://api.sayitapi.com/";
assert.equal(api.baseUrl(), "https://api.sayitapi.com");
delete process.env.SAYITAPI_BASE_URL;
assert.equal(api.baseUrl(), "https://api.sayitapi.com");
pass++;

// Real download from sayitapi.com (public docs page is not audio, but proves https fetch path), plus overwrite rules.
const okUrl = "https://sayitapi.com/robots.txt";
const saved = await api.downloadToFile(okUrl, "saved.mp3");
assert.equal(saved.path, path.join(realOut(), "saved.mp3"));
assert.ok(saved.bytes > 0);
pass++;
console.log("ok  download saved", saved.bytes, "bytes to", saved.path);
await rejects("overwrite refused by default", () => api.downloadToFile(okUrl, "saved.mp3"), /already exists/);
const again = await api.downloadToFile(okUrl, "saved.mp3", true);
assert.ok(again.bytes > 0);
pass++;
console.log("ok  overwrite true replaced file");

assert.equal(api.redactSecrets("bad key sk_live_abc123XYZ and Bearer tok_999", "customsecret"), "bad key sk_live_[redacted] and Bearer [redacted]");
assert.equal(api.redactSecrets("x customsecret y", "customsecret"), "x [redacted] y");
pass++;
console.log("ok  redact");

evil.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log("security checks passed:", pass);
