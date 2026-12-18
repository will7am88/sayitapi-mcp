const url = process.argv[2] || "https://sayitapi.com/mcp";
async function rpc(body, headers = {}) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
  return { status: res.status, json };
}
console.log("GET /mcp:", (await fetch(url)).status);
const i = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-test", version: "0" } } });
console.log("initialize:", i.status, JSON.stringify(i.json?.result?.serverInfo ?? i.json));
const l = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
console.log("tools/list:", l.status, l.json?.result?.tools?.map((t) => t.name).join(", ") ?? JSON.stringify(l.json));
const v = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_voices", arguments: {} } });
const vt = v.json?.result?.content?.[0]?.text; const vj = vt ? JSON.parse(vt) : null;
console.log("list_voices:", v.status, "count =", vj?.count, "default =", vj?.default_voice);
const a = await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_account", arguments: {} } });
console.log("get_account no key:", a.status, "isError =", a.json?.result?.isError, "::", a.json?.result?.content?.[0]?.text);
const t = await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "text_to_speech", arguments: { text: "Hello" } } });
console.log("text_to_speech no key: isError =", t.json?.result?.isError, "::", t.json?.result?.content?.[0]?.text);
const f = await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "get_account", arguments: {} } }, { Authorization: "Bearer sk_live_not_a_real_key" });
console.log("get_account fake key: isError =", f.json?.result?.isError, "::", f.json?.result?.content?.[0]?.text);
const bad = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Host: "evil.example" }, body: "{}" });
console.log("bad host header (may be ignored by fetch):", bad.status);
