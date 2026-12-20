import assert from "node:assert/strict";
import { ruleWords } from "../lib/ruleWords.ts";

assert.equal(ruleWords("Asset is not allowed by the mandate"), "Asset is not allowed by the rule");
assert.equal(ruleWords("Chain not permitted by mandate."), "Chain not permitted by rule.");
assert.equal(ruleWords("The mandate has expired"), "The rule has expired");
assert.equal(ruleWords("Mandate is revoked"), "Rule is revoked");
assert.equal(ruleWords("amount exceeds the mandate's NEAR balance"), "amount exceeds the rule's NEAR balance");
assert.equal(ruleWords("Within every mandate limit across mandates."), "Within every rule limit across rules.");
// identifiers stay as they are
assert.equal(ruleWords("call create_mandate_v2 with mandate_id 4"), "call create_mandate_v2 with mandate_id 4");
assert.equal(ruleWords(null), null);
assert.equal(ruleWords(""), "");
console.log("ruleWords: ok");
