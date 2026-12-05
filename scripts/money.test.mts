import assert from "node:assert/strict";
import { stableToNumber } from "../lib/units.ts";
import { redirectAllowed } from "../lib/oauthRedirect.ts";

// 1,000 USDC must stay a number (a formatted "1,000.00" parses to NaN)
assert.equal(stableToNumber("1000000000"), 1000);
assert.equal(stableToNumber("1500000"), 1.5);
assert.equal(stableToNumber("0"), 0);
assert.ok(Number.isFinite(stableToNumber("123456789012")));

// the sign-in page must never follow a return address Bridle would not hand a code to
assert.equal(redirectAllowed("javascript:alert(1)"), false);
assert.equal(redirectAllowed("data:text/html,<script>1</script>"), false);
assert.equal(redirectAllowed("https://evil.example/cb"), false);
assert.equal(redirectAllowed("https://claude.ai/api/mcp/auth_callback"), true);
assert.equal(redirectAllowed("http://localhost:3000/cb"), true);
assert.equal(redirectAllowed("https://claude.ai.evil.example/cb"), false);
assert.equal(redirectAllowed("https://user:pw@claude.ai/cb"), false);

console.log("money tests passed");
