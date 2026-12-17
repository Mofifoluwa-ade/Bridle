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

// The cost shown and the deposit sent come from one plan, on every route.
{
  const { CLAIM_OVERHEAD, LEGACY_LINKDROP_FEE, linkDeposit, linkRoute, sameCost } = await import("../lib/linkCost.ts");
  const half = BigInt("500000000000000000000000");
  const fee = BigInt("20000000000000000000000");
  const links = linkRoute({ linksReady: true, linksClaimFee: fee });
  assert.equal(links.kind, "links");
  assert.equal(linkDeposit(links, half), half + CLAIM_OVERHEAD + fee);
  // Rules contract that forwards to the legacy linkdrop: the 1 NEAR is part of what is shown.
  const forwarded = linkRoute({ linksReady: false, rulesClaimFee: BigInt(0), rulesOwnClaims: false });
  assert.equal(forwarded.kind, "rules");
  assert.equal(linkDeposit(forwarded, half), half + LEGACY_LINKDROP_FEE);
  const own = linkRoute({ linksReady: false, rulesClaimFee: fee, rulesOwnClaims: true });
  assert.equal(linkDeposit(own, half), half + CLAIM_OVERHEAD + fee);
  const legacy = linkRoute({ linksReady: false, rulesLegacy: true });
  assert.equal(legacy.kind, "legacy");
  assert.equal(linkDeposit(legacy, half), half + LEGACY_LINKDROP_FEE);
  // A change of route or fee is a change of cost, so nothing is sent without showing it first.
  assert.equal(sameCost(links, linkRoute({ linksReady: true, linksClaimFee: fee })), true);
  assert.equal(sameCost(links, forwarded), false);
  assert.equal(sameCost(links, linkRoute({ linksReady: true, linksClaimFee: BigInt(0) })), false);
}

console.log("linkdrop tests passed");
