/**
 * Which chain the app is pointed at, and which pages exist for it.
 *
 * "near" is the NEAR policy core (rules for Base, Robinhood Chain and NEAR).
 * "stellar" is the Soroban rail (bridle_policy on Stellar testnet).
 * "elysium" is the independent EVM Policy Vault rail on Kinetiq Elysium.
 */
export type Rail = "near" | "stellar" | "elysium";

/** Pages with a Stellar version. */
const STELLAR_PATHS = [
  "/app/mandates/new",
  "/app/watch",
  "/app/settings",
  "/app/docs",
  "/app/stellar",
  "/app/admin",
  "/app/send",
  "/app/request",
  "/app/agent",
  "/app/connect",
];

/** Pages with an Elysium Policy Vault version. */
const ELYSIUM_PATHS = [
  "/app/mandates/new",
  "/app/watch",
  "/app/agent",
  "/app/settings",
  "/app/docs",
  "/app/elysium",
];

export function railSupportsPath(rail: Rail, path: string): boolean {
  if (rail === "near") return true;
  if (path === "/app" || path === "/app/mandates") return true;
  const list = rail === "stellar" ? STELLAR_PATHS : ELYSIUM_PATHS;
  return list.some((p) => path === p || path.startsWith(`${p}/`));
}
