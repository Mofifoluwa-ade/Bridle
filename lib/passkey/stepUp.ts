/**
 * Which actions ask for the passkey again before a passkey account signs them: anything that moves
 * money or loosens a safety setting. Revoking or freezing only make things safer, so they go straight through.
 */
const ALWAYS = new Set(["create_mandate", "set_watchers", "unfreeze"]);

export function needsStepUp(c: { method?: string; deposit?: string; transfer?: boolean }): boolean {
  if (c.transfer) return true;
  try {
    if (c.deposit && BigInt(c.deposit) > 0n) return true;
  } catch {
    return true;
  }
  const m = c.method ?? "";
  return ALWAYS.has(m) || m.startsWith("approve") || m.startsWith("withdraw") || m.startsWith("update_limits") || m.startsWith("owner_withdraw");
}
