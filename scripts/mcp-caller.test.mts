// MCP caller logging keeps the facts and drops everything else: no token,
// no tool arguments, no account name in the clear, no IP anywhere.
import assert from "node:assert/strict";
import { callerHash, mcpCallRows } from "../lib/mcpCallerLog.ts";

// Hash is stable, short, and does not contain the account.
const h = callerHash("alice.testnet");
assert.equal(h, callerHash("alice.testnet"));
assert.notEqual(h, callerHash("bob.testnet"));
assert.match(h, /^[a-f0-9]{16}$/);
assert.ok(!h.includes("alice"));

// Initialize carries clientInfo.
const init = mcpCallRows("/mcp", "alice.testnet", {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-ai", version: "1.2.3" } },
});
assert.deepEqual(init, [
  {
    endpoint: "/mcp",
    method: "initialize",
    tool: null,
    client_name: "claude-ai",
    client_version: "1.2.3",
    caller_hash: h,
  },
]);

// Tool call keeps the tool name and drops the arguments.
const call = mcpCallRows("/mcp/read", "alice.testnet", {
  jsonrpc: "2.0",
  id: 2,
  method: "tools/call",
  params: { name: "list_mandates", arguments: { account_id: "alice.testnet", secret: "bk2_nope" } },
});
assert.equal(call.length, 1);
assert.equal(call[0].tool, "list_mandates");
assert.equal(call[0].client_name, null);
assert.ok(!JSON.stringify(call).includes("bk2_nope"));
assert.ok(!JSON.stringify(call).includes("alice.testnet"));

// Handshakes and notifications still count as messages.
const batch = mcpCallRows("/mcp", "bob.testnet", [
  { jsonrpc: "2.0", id: 1, method: "ping" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
  { jsonrpc: "2.0", method: "notifications/initialized" },
]);
assert.deepEqual(
  batch.map((r) => r.method),
  ["ping", "tools/list", "notifications/initialized"],
);

// Junk is skipped, long strings are capped, control characters are stripped.
assert.deepEqual(mcpCallRows("/mcp", "a.testnet", null), []);
assert.deepEqual(mcpCallRows("/mcp", "a.testnet", { nope: true }), []);
assert.deepEqual(mcpCallRows("/mcp", "a.testnet", "initialize"), []);
const long = mcpCallRows("/mcp", "a.testnet", {
  method: "initialize",
  params: { clientInfo: { name: "x".repeat(500) + "\u0000evil", version: 42 } },
});
assert.equal(long[0].client_name?.length, 80);
assert.equal(long[0].client_version, null);

// A batch is capped so one request cannot flood the table.
const flood = mcpCallRows(
  "/mcp",
  "a.testnet",
  Array.from({ length: 100 }, () => ({ method: "ping" })),
);
assert.equal(flood.length, 20);

console.log("mcp caller: ok");
