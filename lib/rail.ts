/**
 * Which chain the app is pointed at, and which pages exist for it.
 *
 * "near" is the NEAR policy core (rules for Base, Robinhood Chain and NEAR).
 * "stellar" is the Soroban rail (bridle_policy on Stellar testnet).
 */
export type Rail = "near" | "stellar";

/** Pages with a Stellar version. Everything else under /app is NEAR only. */
const STELLAR_PATHS = ["/app/mandates/new", "/app/watch", "/app/settings", "/app/docs", "/app/stellar", "/app/admin", "/app/send", "/app/request", "/app/agent", "/app/connect"];

export function railSupportsPath(rail: Rail, path: string): boolean {
  if (rail === "near") return true;
  if (path === "/app" || path === "/app/mandates") return true;
  return STELLAR_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}
