/**
 * Stellar wallet signer interface + Stellar Wallets Kit implementation.
 *
 * The kit knows every Stellar wallet it supports (Varial, formerly Freighter;
 * xBull, Albedo, Lobstr, Rabet, Hana, Klever, OneKey, Bitget, MetaMask and
 * more). Bridle lists them in its own Connect wallet window, next to the EVM
 * and NEAR wallets, and connects the one the owner picks. The kit's own modal
 * is not used.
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
  /** Every Stellar wallet the kit supports, installed ones first. */
  listWallets(): Promise<StellarWalletOption[]>;
  /** Connect the wallet with this id; resolves to the resulting state, never fakes one. */
  connect(walletId: string): Promise<WalletState>;
  /**
   * Re-read which account the wallet is on now, without a prompt. Wallets let
   * people switch accounts at any time; the kit only remembers the account
   * picked at connect. Falls back to the remembered account for wallets that
   * cannot be asked silently.
   */
  sync(): Promise<WalletState>;
  /** Forget the connected wallet in this browser. */
  disconnect(): Promise<WalletState>;
  /** Sign a plain-text message (SEP-53). Returns the base64 signature. Moves no funds. */
  signMessage(message: string, address: string): Promise<string>;
}

/** A wallet as Bridle's Connect wallet window lists it. */
export type StellarWalletOption = {
  id: string;
  name: string;
  icon: string;
  /** Where to get the wallet when it is not installed. */
  url: string;
  installed: boolean;
};

/** One entry of the kit's supported-wallet list. */
export interface KitWalletInfo {
  id: string;
  name: string;
  type: string;
  icon: string;
  url: string;
  isAvailable: boolean;
}

/** The slice of the kit this module uses. Injectable for tests. */
export interface KitApi {
  init(params: { modules: never[]; network?: never; theme?: never }): void;
  /** Throws `{ code: -3 }` when no wallet has been picked. */
  readonly selectedModule: {
    productId: string;
    productName: string;
    /** The wallet's own address read; with skipRequestAccess it never prompts (Varial and a few others). */
    getAddress?(params?: { skipRequestAccess?: boolean }): Promise<{ address: string }>;
  };
  setWallet(id: string): void;
  /** The address the kit remembers (no wallet prompt). */
  getAddress(): Promise<{ address: string }>;
  /** Asks the selected wallet for its address (may prompt) and remembers it. */
  fetchAddress(): Promise<{ address: string }>;
  refreshSupportedWallets(): Promise<KitWalletInfo[]>;
  getNetwork(): Promise<{ network: string; networkPassphrase: string }>;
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
  const [sdk, utils] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
  ]);
  return {
    kit: sdk.StellarWalletsKit as unknown as KitApi,
    modules: () => utils.defaultModules(),
  };
}

/** How long a wallet gets to answer a connect request (unlock + approve). */
export const CONNECT_TIMEOUT_MS = 120_000;
/** How long the silent restore on page load may take before we stop waiting. */
export const DETECT_TIMEOUT_MS = 8_000;
/** How long a silent "which account are you on" read may take. */
export const SYNC_TIMEOUT_MS = 4_000;
/** How long the installed-wallet scan may take. Each wallet already gets 1s. */
const LIST_TIMEOUT_MS = 5_000;

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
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

/**
 * A plain-language reason a wallet did not connect. Wallets report errors in
 * many shapes; some carry no code at all, so a missing code is never read as
 * "the owner cancelled".
 */
export function connectErrorText(walletId: string, name: string, error: unknown): string {
  if (error instanceof TimeoutError) return error.message;
  const text = errText(error);
  const code = errCode(error);
  if (code === -4 || /declin|reject|denied|cancel/i.test(text)) {
    return `${name} declined the request. Nothing was connected.`;
  }
  if (walletId === "metamask") {
    return "MetaMask could not open a Stellar account. Stellar in MetaMask needs an up-to-date MetaMask, so update it or pick another Stellar wallet.";
  }
  if (/not installed|not available|no provider|not found/i.test(text)) {
    return `${name} is not installed in this browser. Install it, or pick another Stellar wallet.`;
  }
  return `${name} could not connect: ${text}`;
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
          ...(theme ? { theme: theme as never } : {}),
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

  /** Wallets whose current account can be read without opening a prompt. */
  const SILENT_ADDRESS = new Set(["varial", "cactuslink", "dcent", "scopuly"]);

  async function liveAddress(k: KitApi): Promise<string | null> {
    let mod: KitApi["selectedModule"];
    try {
      mod = k.selectedModule;
    } catch {
      return null;
    }
    if (!SILENT_ADDRESS.has(mod.productId) || typeof mod.getAddress !== "function") return null;
    try {
      const { address } = await withTimeout(mod.getAddress({ skipRequestAccess: true }), SYNC_TIMEOUT_MS, "timeout");
      return address || null;
    } catch {
      return null;
    }
  }

  async function restore(): Promise<WalletState> {
    try {
      const k = await kit();
      if (!walletName(k)) return { status: "not-connected" };
      let address: string;
      try {
        address = (await k.getAddress()).address;
      } catch {
        return { status: "not-connected" };
      }
      // The remembered account can be out of date if the person switched accounts in the wallet.
      address = (await liveAddress(k)) ?? address;
      if (!address) return { status: "not-connected" };
      return stateFor(k, address);
    } catch (e) {
      return { status: "error", error: errText(e) };
    }
  }

  return {
    kind: "stellar-wallets-kit",

    async detect() {
      if (!inBrowser()) return { status: "not-connected" };
      // A wallet that never answers must not leave the app stuck on "Checking wallet".
      return withTimeout(restore(), DETECT_TIMEOUT_MS, "timeout").catch(() => ({ status: "not-connected" }) as WalletState);
    },

    async sync() {
      if (!inBrowser()) return { status: "not-connected" };
      return withTimeout(restore(), DETECT_TIMEOUT_MS, "timeout").catch(() => ({ status: "unknown" }) as WalletState);
    },

    async listWallets() {
      if (!inBrowser()) return [];
      const k = await kit();
      const all = await withTimeout(k.refreshSupportedWallets(), LIST_TIMEOUT_MS, "Finding Stellar wallets took too long.");
      // Hardware wallets need an account picker the kit only offers in its own modal.
      const usable = all.filter((w) => w.type !== "HW_WALLET");
      const opts = usable.map((w) => ({ id: w.id, name: w.name, icon: w.icon, url: w.url, installed: Boolean(w.isAvailable) }));
      return [...opts.filter((w) => w.installed), ...opts.filter((w) => !w.installed)];
    },

    async connect(walletId: string) {
      if (!inBrowser()) return { status: "not-connected" };
      let k: KitApi;
      try {
        k = await kit();
      } catch (e) {
        return { status: "error", error: `Stellar wallets could not load: ${errText(e)}` };
      }
      let previous: string | null = null;
      try {
        previous = k.selectedModule.productId;
      } catch {
        previous = null;
      }
      try {
        k.setWallet(walletId);
      } catch {
        return { status: "error", error: "That Stellar wallet is not available here. Pick another one." };
      }
      const name = nameOf(k);
      try {
        const { address } = await withTimeout(
          k.fetchAddress(),
          CONNECT_TIMEOUT_MS,
          `${name} did not answer. Open ${name}, unlock it, then try again.`,
        );
        if (!address) throw new Error(`${name} did not share an address.`);
        return stateFor(k, address);
      } catch (e) {
        // Go back to the wallet that was connected before, if any, so a failed
        // switch does not leave the app pointing at a wallet with no address.
        try {
          if (previous && previous !== walletId) k.setWallet(previous);
        } catch {
          // The previous wallet is gone; the app keeps its last known state.
        }
        return { status: "error", error: connectErrorText(walletId, name, e) };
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
        throw new Error(`${nameOf(k)} is on account ${res.signerAddress}, but this step needs ${address}. Nothing was signed.`);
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
          `${nameOf(k)} is on account ${res.signerAddress}, but this step needs ${opts.address}. Switch back to that account in ${nameOf(k)}, or press Change wallet to use the new one. Nothing was submitted.`,
        );
      }
      return res.signedTxXdr;
    },
  };
}
