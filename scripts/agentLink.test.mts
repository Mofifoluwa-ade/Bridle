import assert from "node:assert/strict";
import { agentFromSignature, agentFromToken, newAgent, newScopedAgent } from "../lib/agentLink.ts";

// Legacy full-access token round-trips and is flagged unscoped.
const full = newAgent();
assert.equal(full.scoped, false);
assert.ok(full.token.startsWith("bk_"));
const fullBack = agentFromToken(full.token);
assert.equal(fullBack?.account, full.account);
assert.equal(fullBack?.secret, full.secret);
assert.equal(fullBack?.scoped, false);

// Scoped token carries the account (not derivable from the key) and round-trips.
const scoped = newScopedAgent(full.account);
assert.equal(scoped.scoped, true);
assert.ok(scoped.token.startsWith(`bk2_${full.account}.`));
assert.notEqual(scoped.secret, full.secret);
const scopedBack = agentFromToken(scoped.token);
assert.equal(scopedBack?.account, full.account);
assert.equal(scopedBack?.secret, scoped.secret);
assert.equal(scopedBack?.scoped, true);

// Malformed tokens are rejected, including a scoped token with a tampered account.
assert.equal(agentFromToken("bk_nope"), null);
assert.equal(agentFromToken(`bk2_${"z".repeat(64)}.${scoped.token.split(".")[1]}`), null);
assert.equal(agentFromToken(`bk2_${full.account}`), null);
assert.equal(agentFromToken(""), null);

// Wallet-derived agents stay deterministic and full-access (they provision scoped keys).
const w1 = agentFromSignature("c2ln");
const w2 = agentFromSignature("c2ln");
assert.equal(w1.account, w2.account);
assert.equal(w1.scoped, false);

console.log("agentLink tests passed");
