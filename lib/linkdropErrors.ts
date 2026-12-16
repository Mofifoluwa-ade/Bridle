// Pure helpers, kept apart from lib/linkdrop.ts so they load without the wallet and crypto imports.

/**
 * True when a failed create_linkdrop left nothing funded under the link's key. The contract
 * refunds a refused linkdrop, and a panic in the contract itself attaches nothing, so in both
 * cases the saved key is empty. Any other error is ambiguous, so the key is kept.
 */
export function failedWithoutFunding(message: string): boolean {
  // "links are paused" is also what the app reports when it sees the pause before sending.
  return /smart contract panicked|links are paused/i.test(message);
}

/** The reason in plain words, for the failures that have a known cause. */
export function explainLinkError(message: string): string {
  if (/linkdrop creation and top-ups are disabled/i.test(message)) {
    return "NEAR's testnet linkdrop service has switched off link creation, so claim links cannot be made right now. Nothing was kept: the contract returns the NEAR to your account.";
  }
  if (/links are paused/i.test(message)) return "Bridle has paused new claim links for a moment. Nothing was sent. Links already made can still be cancelled; try again later.";
  if (/too many open links/i.test(message)) return "You have 200 links waiting to be claimed. Cancel some, or wait for them to be claimed, before making more.";
  if (/attach the claim fee/i.test(message)) return "The amount is too small once the claim fee is added.";
  if (/claim fee changed/i.test(message)) return "The claim fee changed just now. Check the amount and try again; nothing was kept.";
  return message || "Could not create the link.";
}
