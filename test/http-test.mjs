// JSON-RPC smoke test for HTTP mode. Usage: node test/http-test.mjs [port]
const port = process.argv[2] || "3391";
const url = `http://127.0.0.1:${port}/mcp`;
async function rpc(body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "http-test", version: "0" } } };
const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
console.log("health:", JSON.stringify(health));
const i = await rpc(init);
console.log("initialize:", i.status, JSON.stringify(i.json.result?.serverInfo));
const l = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
console.log("tools/list:", l.status, l.json.result.tools.map((t) => t.name).join(", "));
const v = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_voices", arguments: { gender: "Female" } } });
console.log("list_voices Female: count =", JSON.parse(v.json.result.content[0].text).count);
const noKey = await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_account", arguments: {} } });
console.log("get_account no header: isError =", noKey.json.result.isError, "::", noKey.json.result.content[0].text);
// A made-up key: proves the header reaches the API and gets rejected, costs nothing.
for (const [label, h] of [["Bearer header", { Authorization: "Bearer sk_live_not_a_real_key" }], ["SAYIT-API-KEY header", { "SAYIT-API-KEY": "sk_live_not_a_real_key" }]]) {
  const r = await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_account", arguments: {} } }, h);
  console.log(`get_account with fake key via ${label}: isError=${r.json.result.isError} :: ${r.json.result.content[0].text}`);
}
const badVoice = await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "text_to_speech", arguments: { text: "Hi", voice_id: "nobody" } } }, { Authorization: "Bearer sk_live_not_a_real_key" });
console.log("text_to_speech unknown voice:", badVoice.json.result.content[0].text);
