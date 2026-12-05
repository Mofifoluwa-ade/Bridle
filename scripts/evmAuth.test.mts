import assert from "node:assert/strict";
import { buildEvmOwnerMessage, toEvmRelayCall } from "../lib/evmAuth.ts";

const evmOwner = "0xAbCdEf0123456789012345678901234567890123";

// 1. create_mandate mapping + canonical action format
const create = toEvmRelayCall("create_mandate", {
  agent: "agent.testnet",
  chains: ["Base"],
  assets: ["usdc"],
  allowlist: [{ chain: "Base", address: "0x1111111111111111111111111111111111111111" }],
  per_tx_cap: "25000000",
  daily_cap: "50000000",
  cooling_threshold: "20000000",
  challenge_window_s: 600,
  bond: "0",
  expiry_days: 7,
});
assert.ok(create);
assert.equal(create.relayMethod, "create_mandate_evm");
assert.equal(
  create.action,
  "create_mandate:agent.testnet:Base:USDC:Base:0x1111111111111111111111111111111111111111:25000000:50000000:20000000:600:0:7"
);

// 2. message builder normalizes signer to lowercase
const msg = buildEvmOwnerMessage({
  contractId: "bridle.testnet",
  evmOwner,
  nonce: 0,
  deadlineMs: 1700000000000,
  action: create.action,
});
assert.ok(msg.includes("Contract: bridle.testnet"));
assert.ok(msg.includes("Signer: 0xabcdef0123456789012345678901234567890123"));
assert.ok(msg.includes("Nonce: 0"));
assert.ok(msg.includes("Deadline: 1700000000000"));

// 3. revoke, veto, update_limits, owner_withdraw_base
assert.equal(toEvmRelayCall("revoke", { mandate_id: 4 })?.relayMethod, "evm_revoke");
assert.equal(toEvmRelayCall("veto", { proposal_id: 9 })?.action, "veto:9");
assert.equal(
  toEvmRelayCall("update_limits", {
    mandate_id: 4,
    per_tx_cap: "10",
    daily_cap: "20",
    cooling_threshold: "5",
    challenge_window_s: 300,
  })?.action,
  "update_limits:4:10:20:5:300"
);
assert.equal(
  toEvmRelayCall("owner_withdraw_base", {
    mandate_id: 4,
    amount: "1000000",
    recipient: "0x2222222222222222222222222222222222222222",
  })?.relayMethod,
  "evm_owner_withdraw_base"
);

// 4. non-owner / agent methods are not relayed
assert.equal(toEvmRelayCall("propose_payment", {}), null);

console.log("evmAuth tests passed");
