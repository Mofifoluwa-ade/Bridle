// The read-only connector must never offer a tool that prepares, signs or sends a transaction.
import assert from "node:assert/strict";
import { READ_INSTRUCTIONS, READ_TOOL_NAMES, isReadTool, readAccountOk, readOnlyTools, rulesFor } from "../lib/mcpRead.ts";

const FULL = ["list_mandates", "get_mandate", "check_payment", "propose_payment", "get_proposal", "get_supported_networks", "get_agent_status", "get_payment_receipt", "get_claim_link", "list_claim_links", "list_proposals"]
  .map((name) => ({ name, description: `full ${name}`, inputSchema: { type: "object" }, annotations: { readOnlyHint: name !== "propose_payment" } }));

// No payment tool, no dry run before a payment, no agent identity.
for (const n of ["propose_payment", "check_payment", "get_agent_status"]) {
  assert.equal(isReadTool(n), false, n);
  assert.ok(!(READ_TOOL_NAMES as readonly string[]).includes(n), n);
}
assert.equal(isReadTool(undefined), false);
assert.equal(isReadTool("list_mandates"), true);

const tools = readOnlyTools(FULL);
assert.deepEqual(tools.map((t) => t.name), [...READ_TOOL_NAMES]);
for (const t of tools) {
  assert.deepEqual(t.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, t.name);
  assert.doesNotMatch(`${t.title ?? ""} ${t.description}`, /propose|send a payment|\bsigns?\b(?!-in)/i, t.name);
}
assert.throws(() => readOnlyTools(FULL.filter((t) => t.name !== "get_mandate")), /get_mandate/);

// Instructions never point at a way to pay.
assert.doesNotMatch(READ_INSTRUCTIONS, /propose_payment|check_payment|create_rule_url/);
assert.match(READ_INSTRUCTIONS, /cannot move money/);

// Rules the account owns or is the agent of.
const rules = [{ id: 1, owner: "a.testnet", agent: "x.testnet" }, { id: 2, owner: "b.testnet", agent: "a.testnet" }, { id: 3, owner: "b.testnet", agent: "c.testnet" }];
assert.deepEqual(rulesFor(rules, "a.testnet").map((r) => r.id), [1, 2]);

// Account names only.
for (const ok of ["alice.testnet", "a1", "7f3c0de5a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c", "GCOOTQ5LN2QXHJ3WSY6VNO6U5LCSSFRGZBAHWWYYSPOVTPFBO6A477KB"]) assert.ok(readAccountOk(ok), ok);
for (const bad of ["", "A.testnet", "ed25519:abc", "bk2_" + "a".repeat(64) + ".3Kf9Xq", "0xAbC1", "a".repeat(65), 5, null]) assert.ok(!readAccountOk(bad), String(bad));

console.log("mcp read: ok");
