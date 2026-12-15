/** What a wallet signs to save or clear a rule's name. The text names the account, rule and exact name, so a captured signature cannot be reused for another name. */
export const cleanRuleName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 40);

export function ruleNameMessage(account: string, ruleId: number, name: string, atIso: string): string {
  const clean = cleanRuleName(name);
  return clean
    ? `Name Bridle rule ${ruleId} "${clean}" for the account ${account}. Time: ${atIso}`
    : `Clear the name of Bridle rule ${ruleId} for the account ${account}. Time: ${atIso}`;
}

export function ruleNameMessageValid(message: string, account: string, ruleId: number, name: string, nowMs: number, maxAgeMs = 10 * 60_000): boolean {
  const m = /^.* Time: (.+)$/.exec(message);
  if (!m) return false;
  const t = Date.parse(m[1]);
  return Number.isFinite(t) && Math.abs(nowMs - t) <= maxAgeMs && message === ruleNameMessage(account, ruleId, name, m[1]);
}

/** The recipient the server verifies signatures against; must equal LINK_RECIPIENT in lib/telegram/nep413.ts. */
export const NAME_PROOF_RECIPIENT = "bridle-telegram";
