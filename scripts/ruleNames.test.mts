import assert from "node:assert/strict";
import { cleanRuleName, ruleNameMessage, ruleNameMessageValid } from "../lib/ruleNamesProof.ts";

const now = Date.parse("2026-12-14T20:00:00.000Z");
const at = new Date(now).toISOString();
const msg = ruleNameMessage("sage.testnet", 11, "Rent agent", at);

assert.equal(cleanRuleName("  Rent    agent  "), "Rent agent");
assert.equal(cleanRuleName("x".repeat(80)).length, 40);

// The exact message for this account, rule and name is accepted.
assert.ok(ruleNameMessageValid(msg, "sage.testnet", 11, "Rent agent", now));
// Extra spaces in the submitted name clean to the same name.
assert.ok(ruleNameMessageValid(msg, "sage.testnet", 11, "  Rent   agent ", now));
// A signature for one name cannot be replayed for another name, rule or account.
assert.ok(!ruleNameMessageValid(msg, "sage.testnet", 11, "Other", now));
assert.ok(!ruleNameMessageValid(msg, "sage.testnet", 12, "Rent agent", now));
assert.ok(!ruleNameMessageValid(msg, "eve.testnet", 11, "Rent agent", now));
// Old messages are refused.
assert.ok(!ruleNameMessageValid(msg, "sage.testnet", 11, "Rent agent", now + 11 * 60_000));
// Clearing a name has its own message and does not match a set.
const clear = ruleNameMessage("sage.testnet", 11, "", at);
assert.ok(ruleNameMessageValid(clear, "sage.testnet", 11, "", now));
assert.ok(!ruleNameMessageValid(clear, "sage.testnet", 11, "Rent agent", now));
assert.ok(!ruleNameMessageValid("not a message", "sage.testnet", 11, "", now));
console.log("rule name proof tests passed");
