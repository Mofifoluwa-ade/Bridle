/**
 * A Stellar "wallet" for an account restored from its passkey: the secret key is held in memory
 * (lib/passkey/session.ts) and every transaction is signed on the page. Before each one the
 * passkey is asked for again (Face ID, a fingerprint, the device PIN), because there is no wallet
 * screen to approve it in. Messages (SEP-53) sign without a prompt and move nothing.
 */
import type { KeyHolder } from "../passkey/session.ts";
import { signSep53, stellarAddressOfSecret } from "./strkey.ts";
import type { StellarWallet, WalletState } from "./wallet.ts";

export const PASSKEY_WALLET_NAME = "Passkey";

export function createPasskeyStellarWallet(opts: {
  holder: KeyHolder;
  networkPassphrase: string;
  /** Ask for one of the account's passkeys again. Throws when the person cancels. */
  stepUp: () => Promise<void>;
}): StellarWallet {
  const held = () => {
    const h = opts.holder.get();
    return h && h.account.startsWith("G") ? h : null;
  };
  const state = (): WalletState => {
    const h = held();
    return h ? { status: "connected", address: h.account, networkPassphrase: opts.networkPassphrase, walletName: PASSKEY_WALLET_NAME } : { status: "not-connected" };
  };
  const need = (address: string) => {
    const h = held();
    if (!h) throw new Error("Sign in with your passkey again to continue.");
    if (address !== h.account) throw new Error("This is for another account. Nothing was sent.");
    return h;
  };

  return {
    kind: "passkey",
    detect: async () => state(),
    sync: async () => state(),
    listWallets: async () => [],
    connect: async () => state(),
    disconnect: async () => {
      opts.holder.clear();
      return { status: "not-connected" };
    },
    async signMessage(message, address) {
      return signSep53(need(address).key, message);
    },
    async sign(xdr, o) {
      const h = need(o.address);
      if (o.networkPassphrase !== opts.networkPassphrase) throw new Error("Passkey accounts sign on Stellar testnet only. Nothing was sent.");
      if (stellarAddressOfSecret(h.key) !== h.account) throw new Error("Sign in with your passkey again to continue.");
      await opts.stepUp();
      const sdk = await import("@stellar/stellar-sdk");
      const tx = sdk.TransactionBuilder.fromXDR(xdr, o.networkPassphrase);
      tx.sign(sdk.Keypair.fromSecret(h.key));
      return tx.toXDR();
    },
  };
}
