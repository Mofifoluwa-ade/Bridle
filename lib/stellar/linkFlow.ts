/**
 * The three things a Stellar claim link does, end to end: make, take back, claim.
 * Building and the rules live in links.ts; this file loads accounts, signs and submits.
 */
import { STELLAR } from "./config.ts";
import { buildClaim, buildFundLink, buildTakeBack, isStellarSecret, linkAmount, loadAccount, saveStellarLink, submitClassic } from "./links.ts";
import { loadStellarSdk } from "./sdk.ts";
import type { StellarSigner } from "./transport.ts";
import { isStellarAccount } from "./xlm.ts";

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

const opts = { networkPassphrase: STELLAR.networkPassphrase };

async function senderAccount(address: string) {
  const a = await loadAccount(STELLAR.horizon, address);
  if (!a) throw new Error("Your Stellar account is not open on testnet yet. Fund it first. Nothing was sent.");
  return a;
}

/**
 * Make a link worth `stroops` from the connected wallet. The new key is saved in this browser
 * before the wallet opens, so a link that does get funded can always be copied again.
 */
export async function makeStellarLink(signer: StellarSigner, address: string, stroops: bigint, memo: string): Promise<{ secret: string; id: string; hash: string }> {
  const sdk = await loadStellarSdk();
  const kp = sdk.Keypair.random();
  const me = await senderAccount(address);
  const tx = buildFundLink(sdk, { sender: address, sequence: me.sequence, linkId: kp.publicKey(), stroops, ...opts });
  saveStellarLink({ id: kp.publicKey(), secret: kp.secret(), amount: stroops.toString(), memo, createdAt: Date.now(), from: address });
  const signed = sdk.TransactionBuilder.fromXDR(await signer.sign(tx.toXDR(), { ...opts, address }), STELLAR.networkPassphrase);
  if (!("operations" in signed) || !sameBytes(signed.hash(), tx.hash())) {
    throw new Error("The wallet returned a different transaction. Nothing was sent.");
  }
  // The link's own key signs too, since the transaction sets up its account.
  signed.sign(kp);
  const hash = await submitClassic(STELLAR.horizon, signed.toXDR());
  return { secret: kp.secret(), id: kp.publicKey(), hash };
}

/** Close an open link back into the sender's account. Only the wallet that made it can. */
export async function takeBackStellarLink(signer: StellarSigner, address: string, linkId: string): Promise<string> {
  const sdk = await loadStellarSdk();
  const link = await loadAccount(STELLAR.horizon, linkId);
  if (!link) throw new Error("This link is no longer open. It was claimed or taken back.");
  if (!link.signers.some((s) => s.key === address && s.weight > 0)) throw new Error("Only the wallet that made this link can take it back.");
  const me = await senderAccount(address);
  const tx = buildTakeBack(sdk, { sender: address, sequence: me.sequence, linkId, ...opts });
  return submitClassic(STELLAR.horizon, await signer.sign(tx.toXDR(), { ...opts, address }));
}

export type LinkPeek = { id: string; amount: bigint; home: string | null } | null;

/** What a link holds now. Null when it is no longer open; throws when Stellar cannot be reached. */
export async function peekStellarLink(secret: string): Promise<LinkPeek> {
  const sdk = await loadStellarSdk();
  const id = sdk.Keypair.fromSecret(secret).publicKey();
  const a = await loadAccount(STELLAR.horizon, id);
  if (!a) return null;
  const amount = linkAmount(a.balance);
  if (amount <= 0n) return null;
  const home = a.signers.find((s) => s.key !== id && s.weight > 0)?.key ?? null;
  return { id, amount, home };
}

/** Is this Stellar account open? Null when Stellar cannot be reached. */
export async function stellarAccountOpen(id: string): Promise<boolean | null> {
  try {
    return (await loadAccount(STELLAR.horizon, id)) !== null;
  } catch {
    return null;
  }
}

/** Claim a link into `to`, opening that account when it is new. The link's key signs; no wallet. */
export async function claimStellarLink(secret: string, to: string): Promise<{ hash: string; amount: bigint }> {
  if (!isStellarSecret(secret)) throw new Error("This link looks incomplete.");
  if (!isStellarAccount(to)) throw new Error("Enter a Stellar address: G followed by 55 letters and digits.");
  const sdk = await loadStellarSdk();
  const kp = sdk.Keypair.fromSecret(secret);
  const link = await loadAccount(STELLAR.horizon, kp.publicKey());
  if (!link) throw new Error("This link is no longer open. It was claimed or taken back.");
  const amount = linkAmount(link.balance);
  const dest = await loadAccount(STELLAR.horizon, to);
  const tx = buildClaim(sdk, { linkId: link.id, sequence: link.sequence, signers: link.signers, to, toExists: dest !== null, stroops: amount, ...opts });
  tx.sign(kp);
  return { hash: await submitClassic(STELLAR.horizon, tx.toXDR()), amount };
}

/** A new Stellar account for someone who has none: its key, made in this browser. */
export async function newStellarKeypair(): Promise<{ address: string; secret: string }> {
  const sdk = await loadStellarSdk();
  const kp = sdk.Keypair.random();
  return { address: kp.publicKey(), secret: kp.secret() };
}
