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
  "create_mandate_v2|13:agent.testnet|1[4:Base]|1[4:USDC]|1[47:Base:0x1111111111111111111111111111111111111111]|8:25000000|8:50000000|8:20000000|3:600|1:0|1:7"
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
assert.equal(toEvmRelayCall("resolve_flag", { proposal_id: 9, confirm: true })?.action, "resolve_flag:9:true");
assert.equal(toEvmRelayCall("resolve_flag", { proposal_id: 9, confirm: false })?.relayMethod, "evm_resolve_flag");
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
const wd = toEvmRelayCall("owner_withdraw_evm", {
  mandate_id: 4,
  chain: "Robinhood",
  amount: "1000000",
  recipient: "0x2222222222222222222222222222222222222222",
});
assert.equal(wd?.relayMethod, "evm_owner_withdraw");
assert.equal(wd?.action, "owner_withdraw:4:Robinhood:1000000:0x2222222222222222222222222222222222222222");

// Robinhood allowlist addresses are normalised like Base ones, matching the contract's signed action.
assert.ok(
  toEvmRelayCall("create_mandate", {
    agent: "agent.testnet",
    chains: ["Robinhood"],
    assets: ["usdg"],
    allowlist: [{ chain: "Robinhood", address: "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa" }],
    per_tx_cap: "1",
    daily_cap: "2",
    cooling_threshold: "1",
    challenge_window_s: 600,
    bond: "0",
    expiry_days: 7,
  })?.action.includes("Robinhood:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
);

// 4. non-owner / agent methods are not relayed
assert.equal(toEvmRelayCall("propose_payment", {}), null);

// 5. M1 regression: delimiter-bearing values must not collide with split entries
const baseArgs = { agent: "agent.testnet", chains: ["Base", "Solana"], per_tx_cap: "1", daily_cap: "2", cooling_threshold: "1", challenge_window_s: 600, bond: "0", expiry_days: 7 };
const crafted = toEvmRelayCall("create_mandate", { ...baseArgs, assets: ["USDC,USDG"], allowlist: [{ chain: "Solana", address: "foo,Base:0x2222222222222222222222222222222222222222" }] })?.action;
const split = toEvmRelayCall("create_mandate", { ...baseArgs, assets: ["USDC", "USDG"], allowlist: [{ chain: "Solana", address: "foo" }, { chain: "Base", address: "0x2222222222222222222222222222222222222222" }] })?.action;
assert.notEqual(crafted, split);

console.log("evmAuth tests passed");
