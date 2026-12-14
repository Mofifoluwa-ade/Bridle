/**
 * Stellar wallet signer interface + Freighter implementation.
 *
 * States are honest and distinct: not-installed (extension not detected),
 * not-connected (installed, no access granted yet), connected (address +
 * testnet passphrase), wrong-network (connected, but the wallet is not on
 * Stellar testnet — signing is refused until the owner switches).
 *
 * @stellar/freighter-api is imported dynamically, client-side only, so it
 * never runs during SSR and stays out of the initial bundle.
 */
import type { StellarSigner } from "./transport.ts";

export type WalletState =
  | { status: "unknown" }
  | { status: "not-installed" }
  | { status: "not-connected" }
  | { status: "connected"; address: string; networkPassphrase: string }
  | { status: "wrong-network"; address: string; networkPassphrase: string }
  | { status: "error"; error: string };

export interface StellarWallet extends StellarSigner {
  readonly kind: string;
  /** Detect the extension without prompting. */
  detect(): Promise<WalletState>;
  /** Prompt for access; resolves to the resulting state, never fakes one. */
  connect(): Promise<WalletState>;
  /** Sign a plain-text message (SEP-53). Returns the base64 signature. Moves no funds. */
  signMessage(message: string, address: string): Promise<string>;
}

type Freighter = typeof import("@stellar/freighter-api");

function errText(error: unknown): string {
  if (!error) return "unknown wallet error";
  if (typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

/**
 * Freighter signer. `load` is injectable for tests; the default dynamic
 * import only runs in the browser.
 */
export function createFreighterWallet(
  expectedPassphrase: string,
  load: () => Promise<Freighter> = () => import("@stellar/freighter-api"),
): StellarWallet {
  const inBrowser = () => typeof window !== "undefined";

  async function stateFor(f: Freighter, address: string): Promise<WalletState> {
    const net = await f.getNetworkDetails();
    if (net.error) return { status: "error", error: errText(net.error) };
    return net.networkPassphrase === expectedPassphrase
      ? { status: "connected", address, networkPassphrase: net.networkPassphrase }
      : { status: "wrong-network", address, networkPassphrase: net.networkPassphrase };
  }

  return {
    kind: "freighter",

    async detect() {
      if (!inBrowser()) return { status: "not-installed" };
      try {
        const f = await load();
        const res = await f.isConnected();
        if (res.error || !res.isConnected) return { status: "not-installed" };
        const allowed = await f.isAllowed();
        if (allowed.error || !allowed.isAllowed) return { status: "not-connected" };
        const addr = await f.getAddress();
        if (addr.error || !addr.address) return { status: "not-connected" };
        return stateFor(f, addr.address);
      } catch (e) {
        return { status: "error", error: errText(e) };
      }
    },

    async connect() {
      if (!inBrowser()) return { status: "not-installed" };
      try {
        const f = await load();
        const res = await f.isConnected();
        if (res.error || !res.isConnected) return { status: "not-installed" };
        const access = await f.requestAccess();
        if (access.error || !access.address) {
          return { status: "error", error: errText(access.error ?? "Freighter did not grant access") };
        }
        return stateFor(f, access.address);
      } catch (e) {
        return { status: "error", error: errText(e) };
      }
    },

    async signMessage(message, address) {
      if (!inBrowser()) throw new Error("Freighter is only available in the browser.");
      const f = await load();
      const res = await f.signMessage(message, { networkPassphrase: expectedPassphrase, address });
      if (res.error || !res.signedMessage) {
        throw new Error(errText(res.error ?? "Freighter did not sign (rejected in wallet?)"));
      }
      if (res.signerAddress && res.signerAddress !== address) {
        throw new Error(`Freighter signed with ${res.signerAddress}, not ${address}.`);
      }
      // Freighter v4+ returns base64; older versions returned bytes.
      return typeof res.signedMessage === "string"
        ? res.signedMessage
        : btoa(String.fromCharCode(...(res.signedMessage as Uint8Array)));
    },

    async sign(xdr, opts) {
      if (!inBrowser()) throw new Error("Freighter is only available in the browser.");
      if (opts.networkPassphrase !== expectedPassphrase) {
        throw new Error("Refusing to sign: this rail is Stellar testnet only.");
      }
      const f = await load();
      const net = await f.getNetworkDetails();
      if (net.error) throw new Error(errText(net.error));
      if (net.networkPassphrase !== expectedPassphrase) {
        throw new Error(
          "Freighter is not on Stellar testnet. Switch the wallet network to Testnet, then retry. Nothing was signed.",
        );
      }
      const res = await f.signTransaction(xdr, {
        networkPassphrase: opts.networkPassphrase,
        address: opts.address,
      });
      if (res.error || !res.signedTxXdr) {
        throw new Error(errText(res.error ?? "Freighter did not sign (rejected in wallet?)"));
      }
      if (res.signerAddress && res.signerAddress !== opts.address) {
        throw new Error(
          `Freighter signed with ${res.signerAddress}, not the expected ${opts.address}. Nothing was submitted.`,
        );
      }
      return res.signedTxXdr;
    },
  };
}
