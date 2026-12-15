/**
 * Stellar wallet signer interface + Stellar Wallets Kit implementation.
 *
 * The kit shows one picker with every Stellar wallet it supports (Varial,
 * formerly Freighter; xBull, Albedo, Lobstr, Rabet, Hana, Klever, OneKey,
 * Bitget, MetaMask and more), so the owner uses whichever wallet they have.
 *
 * States are honest and distinct: not-connected (no wallet picked yet, or
 * the owner disconnected), connected (address + testnet passphrase),
 * wrong-network (the wallet reports a network other than Stellar testnet;
 * signing is refused until the owner switches).
 *
 * The kit is imported dynamically, client-side only, so it never runs during
 * SSR and stays out of the initial bundle. It remembers the picked wallet and
 * address in localStorage, so a returning owner is reconnected silently.
 */
import type { StellarSigner } from "./transport.ts";

export type WalletState =
  | { status: "unknown" }
  | { status: "not-connected" }
  | { status: "connected"; address: string; networkPassphrase: string; walletName: string }
  | { status: "wrong-network"; address: string; networkPassphrase: string; walletName: string }
  | { status: "error"; error: string };

export interface StellarWallet extends StellarSigner {
  readonly kind: string;
  /** Restore a previous connection without prompting. */
  detect(): Promise<WalletState>;
  /** Open the wallet picker; resolves to the resulting state, never fakes one. */
  connect(): Promise<WalletState>;
  /** Forget the connected wallet in this browser. */
  disconnect(): Promise<WalletState>;
  /** Sign a plain-text message (SEP-53). Returns the base64 signature. Moves no funds. */
  signMessage(message: string, address: string): Promise<string>;
}

/** The slice of the kit this module uses. Injectable for tests. */
export interface KitApi {
  init(params: { modules: never[]; network?: never; theme?: never; authModal?: Record<string, boolean> }): void;
  /** Throws `{ code: -3 }` when no wallet has been picked. */
  readonly selectedModule: { productName: string };
  getAddress(): Promise<{ address: string }>;
  getNetwork(): Promise<{ network: string; networkPassphrase: string }>;
  authModal(): Promise<{ address: string }>;
  disconnect(): Promise<void>;
  signTransaction(
    xdr: string,
    opts: { networkPassphrase: string; address: string },
  ): Promise<{ signedTxXdr: string; signerAddress?: string }>;
  signMessage(
    message: string,
    opts: { networkPassphrase: string; address: string },
  ): Promise<{ signedMessage: string; signerAddress?: string }>;
}

export interface KitBundle {
  kit: KitApi;
  modules: () => unknown[];
  theme?: unknown;
}

async function loadKit(): Promise<KitBundle> {
  const [sdk, utils, types] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
    import("@creit.tech/stellar-wallets-kit/types"),
  ]);
  const dark = document.documentElement.classList.contains("dark");
  return {
    kit: sdk.StellarWalletsKit as unknown as KitApi,
    modules: () => utils.defaultModules(),
    theme: dark ? types.SwkAppDarkTheme : types.SwkAppLightTheme,
  };
}

/** Kit errors are `{ code, message }` objects, not Error instances. */
function errText(error: unknown): string {
  if (!error) return "unknown wallet error";
  if (typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

function errCode(error: unknown): number | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const c = (error as { code: unknown }).code;
    return typeof c === "number" ? c : undefined;
  }
  return undefined;
}

/** Most wallets return base64; a few return the 64-byte signature as hex. */
export function toBase64Signature(sig: string): string {
  const s = sig.trim().replace(/^0x/i, "");
  if (/^[0-9a-f]{128}$/i.test(s)) {
    let bin = "";
    for (let i = 0; i < s.length; i += 2) bin += String.fromCharCode(parseInt(s.slice(i, i + 2), 16));
    return btoa(bin);
  }
  return sig.trim();
}

function walletName(k: KitApi): string | null {
  try {
    return k.selectedModule.productName;
  } catch {
    return null;
  }
}

/**
 * Stellar Wallets Kit signer. `load` is injectable for tests; the default
 * dynamic import only runs in the browser.
 */
export function createKitWallet(
  expectedPassphrase: string,
  load: () => Promise<KitBundle> = loadKit,
): StellarWallet {
  const inBrowser = () => typeof window !== "undefined";
  let ready: Promise<KitApi> | null = null;

  function kit(): Promise<KitApi> {
    if (!ready) {
      ready = load().then(({ kit: k, modules, theme }) => {
        k.init({
          modules: modules() as never[],
          network: expectedPassphrase as never,
          theme: theme as never,
          // List every supported wallet, with an install link for ones this
          // browser does not have yet.
          authModal: { showInstallLabel: true, hideUnsupportedWallets: false },
        });
        return k;
      });
      ready.catch(() => {
        ready = null;
      });
    }
    return ready;
  }

  const nameOf = (k: KitApi) => walletName(k) ?? "Your wallet";

  async function stateFor(k: KitApi, address: string): Promise<WalletState> {
    const name = nameOf(k);
    try {
      const net = await k.getNetwork();
      if (net.networkPassphrase && net.networkPassphrase !== expectedPassphrase) {
        return { status: "wrong-network", address, networkPassphrase: net.networkPassphrase, walletName: name };
      }
    } catch {
      // Several wallets (xBull, Albedo, Hana, OneKey…) cannot report their
      // network. Every request we send names testnet explicitly, and the
      // passphrase is part of what gets signed, so a signature made for
      // testnet is useless on mainnet.
    }
    return { status: "connected", address, networkPassphrase: expectedPassphrase, walletName: name };
  }

  /** Throws if the wallet says it is on a network other than testnet. */
  async function assertTestnet(k: KitApi) {
    let passphrase: string | undefined;
    try {
      passphrase = (await k.getNetwork()).networkPassphrase;
    } catch {
      return; // the wallet cannot report its network; see stateFor
    }
    if (passphrase && passphrase !== expectedPassphrase) {
      throw new Error(
        `${nameOf(k)} is not on Stellar testnet. Switch the wallet network to Testnet, then retry. Nothing was signed.`,
      );
    }
  }

  return {
    kind: "stellar-wallets-kit",

    async detect() {
      if (!inBrowser()) return { status: "not-connected" };
      try {
        const k = await kit();
        if (!walletName(k)) return { status: "not-connected" };
        let address: string;
        try {
          address = (await k.getAddress()).address;
        } catch {
          return { status: "not-connected" };
        }
        if (!address) return { status: "not-connected" };
        return stateFor(k, address);
      } catch (e) {
        return { status: "error", error: errText(e) };
      }
    },

    async connect() {
      if (!inBrowser()) return { status: "not-connected" };
      try {
        const k = await kit();
        const { address } = await k.authModal();
        if (!address) return { status: "error", error: "The wallet did not share an address." };
        return stateFor(k, address);
      } catch (e) {
        // -1: the owner closed the picker. Not an error, just not connected.
        if (errCode(e) === -1) return { status: "not-connected" };
        return { status: "error", error: errText(e) };
      }
    },

    async disconnect() {
      if (!inBrowser()) return { status: "not-connected" };
      try {
        const k = await kit();
        await k.disconnect();
      } catch {
        // Nothing to forget.
      }
      return { status: "not-connected" };
    },

    async signMessage(message, address) {
      if (!inBrowser()) throw new Error("Stellar wallets are only available in the browser.");
      const k = await kit();
      let res: { signedMessage: string; signerAddress?: string };
      try {
        res = await k.signMessage(message, { networkPassphrase: expectedPassphrase, address });
      } catch (e) {
        // Some wallets (Albedo, hardware wallets) cannot sign messages at all.
        if (/does not support/i.test(errText(e))) {
          throw new Error(
            `${nameOf(k)} cannot sign messages. Connect a wallet that can, such as Varial (Freighter) or xBull, then try again.`,
          );
        }
        throw new Error(errText(e));
      }
      if (!res?.signedMessage) {
        throw new Error(`${nameOf(k)} did not sign (rejected in the wallet?).`);
      }
      if (res.signerAddress && res.signerAddress !== address) {
        throw new Error(`${nameOf(k)} signed with ${res.signerAddress}, not ${address}.`);
      }
      return toBase64Signature(res.signedMessage);
    },

    async sign(xdr, opts) {
      if (!inBrowser()) throw new Error("Stellar wallets are only available in the browser.");
      if (opts.networkPassphrase !== expectedPassphrase) {
        throw new Error("Refusing to sign: this rail is Stellar testnet only.");
      }
      const k = await kit();
      await assertTestnet(k);
      let res: { signedTxXdr: string; signerAddress?: string };
      try {
        res = await k.signTransaction(xdr, { networkPassphrase: opts.networkPassphrase, address: opts.address });
      } catch (e) {
        throw new Error(errText(e));
      }
      if (!res?.signedTxXdr) {
        throw new Error(`${nameOf(k)} did not sign (rejected in the wallet?).`);
      }
      if (res.signerAddress && res.signerAddress !== opts.address) {
        throw new Error(
          `${nameOf(k)} signed with ${res.signerAddress}, not the expected ${opts.address}. Nothing was submitted.`,
        );
      }
      return res.signedTxXdr;
    },
  };
}
