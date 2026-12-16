import assert from "node:assert/strict";
import { explainLinkError, failedWithoutFunding } from "../lib/linkdropErrors.ts";

// The wallet wraps the contract's panic in nested JSON; the text must still be recognised.
const disabled =
  '{"index":0,"kind":{"index":0,"kind":{"FunctionCallError":{"ExecutionError":"Smart contract panicked: Linkdrop creation and top-ups are disabled"}}}}';
assert.match(explainLinkError(disabled), /switched off link creation/);
assert.equal(failedWithoutFunding(disabled), true);

assert.match(explainLinkError("Smart contract panicked: attach the claim fee plus at least 0.01 NEAR"), /too small/);
assert.match(explainLinkError("Smart contract panicked: the claim fee changed; check the amount and try again"), /fee changed/);
assert.equal(failedWithoutFunding("Smart contract panicked: the claim fee changed"), true);

// Anything else is ambiguous: show it as is and keep the saved key.
assert.equal(failedWithoutFunding("User closed the window"), false);
assert.equal(explainLinkError("User closed the window"), "User closed the window");
assert.equal(explainLinkError(""), "Could not create the link.");

// Shared links: the claim subdomain when set, the site's /claim otherwise. The key stays in the # part.
{
  const { claimLink } = await import("../lib/claimUrl.ts");
  assert.equal(claimLink("https://usebridle.xyz", "ed25519:abc", "", ""), "https://usebridle.xyz/claim#ed25519:abc");
  assert.equal(claimLink("https://usebridle.xyz", "ed25519:abc", "for lunch", "https://claim.usebridle.xyz/"), "https://claim.usebridle.xyz/?m=for%20lunch#ed25519:abc");
}


console.log("linkdrop tests passed");
