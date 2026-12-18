// JSON-RPC smoke test for the stdio server. Usage: node test/stdio-test.mjs
import { spawn } from "node:child_process";
import readline from "node:readline";

const env = { ...process.env };
delete env.SAYITAPI_API_KEY;
const child = spawn("node", ["dist/index.js"], { env, stdio: ["pipe", "pipe", "inherit"] });
const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    setTimeout(() => reject(new Error("timeout " + method)), 30000);
  });
}
const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stdio-test", version: "0" } });
console.log("initialize:", JSON.stringify(init.result.serverInfo), "protocol", init.result.protocolVersion);
notify("notifications/initialized", {});
const list = await rpc("tools/list", {});
console.log("tools/list:", list.result.tools.map((t) => t.name).join(", "));
const voices = await rpc("tools/call", { name: "list_voices", arguments: {} });
const v = JSON.parse(voices.result.content[0].text);
console.log("list_voices: count =", v.count, "default =", v.default_voice, "ids =", v.voices.map((x) => x.id).join(","));
const filtered = await rpc("tools/call", { name: "list_voices", arguments: { accent: "British" } });
console.log("list_voices accent=British:", JSON.parse(filtered.result.content[0].text).voices.map((x) => x.id).join(","));
const langs = await rpc("tools/call", { name: "list_languages", arguments: {} });
console.log("list_languages: count =", JSON.parse(langs.result.content[0].text).count);
for (const name of ["text_to_speech", "get_account", "get_usage", "list_history", "text_to_speech_batch"]) {
  const args = name === "text_to_speech" ? { text: "Hello" } : name === "text_to_speech_batch" ? { requests: [{ text: "Hello" }] } : {};
  const r = await rpc("tools/call", { name, arguments: args });
  console.log(`${name} without key: isError=${r.result?.isError} :: ${r.result?.content?.[0]?.text ?? JSON.stringify(r.error)}`);
}
const bad = await rpc("tools/call", { name: "text_to_speech", arguments: { text: "Hi", voice_id: "nobody" } });
console.log("bad voice without key:", bad.result?.content?.[0]?.text);
child.kill();
