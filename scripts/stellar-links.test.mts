import assert from "node:assert/strict";
import * as sdk from "@stellar/stellar-sdk";
import {
  LINK_HOME_DOMAIN,
  LINK_MEMO,
  LINK_RESERVE,
  MIN_LINK,
  buildClaim,
  buildFundLink,
  buildTakeBack,
  closeFromOps,
  horizonRefusal,
  isStellarSecret,
  linkAmount,
  linkHome,
  madeFromOps,
  openLinksOf,
  submitClassic,
} from "../lib/stellar/links.ts";
import { stellarClaimLink, claimLink } from "../lib/claimUrl.ts";

const PASS = "Test SDF Network ; September 2015";
const sender = sdk.Keypair.random().publicKey();
const link = sdk.Keypair.random();
const claimer = sdk.Keypair.random().publicKey();
const ops = (tx: { operations: unknown[] }) => tx.operations as Record<string, unknown>[];

// Amounts: the link holds amount + 2 XLM; the claimer gets the amount.
assert.equal(LINK_RESERVE, 20_000_000n);
assert.equal(linkAmount(70_000_000n), 50_000_000n);
assert.equal(linkAmount(10_000_000n), 0n);
assert.ok(isStellarSecret(link.secret()));
assert.ok(!isStellarSecret(link.publicKey()));
assert.ok(!isStellarSecret("ed25519:abc"));

// Funding: open the link account with amount + reserve, add the sender as its signer, mark it.
{
  const tx = buildFundLink(sdk, { sender, sequence: "100", linkId: link.publicKey(), stroops: 50_000_000n, networkPassphrase: PASS });
  assert.equal(tx.source, sender);
  assert.equal(Buffer.from(tx.memo.value as Uint8Array).toString(), LINK_MEMO);
  const [open, opts] = ops(tx);
  assert.equal(open.type, "createAccount");
  assert.equal(open.destination, link.publicKey());
  assert.equal(open.startingBalance, "7.0000000");
  assert.equal(opts.type, "setOptions");
  assert.equal(opts.source, link.publicKey());
  assert.equal(opts.homeDomain, LINK_HOME_DOMAIN);
  assert.deepEqual(opts.signer, { ed25519PublicKey: sender, weight: 1 });
  assert.throws(() => buildFundLink(sdk, { sender, sequence: "1", linkId: link.publicKey(), stroops: MIN_LINK - 1n, networkPassphrase: PASS }), /at least 1 XLM/);
}

const signers = [
  { key: link.publicKey(), weight: 1 },
  { key: sender, weight: 1 },
];
assert.equal(linkHome(link.publicKey(), signers), sender);
assert.equal(linkHome(link.publicKey(), [signers[0]]), null);

// Claim into an open account: pay, drop the sender as signer, close into the sender.
{
  const tx = buildClaim(sdk, { linkId: link.publicKey(), sequence: "5", signers, to: claimer, toExists: true, stroops: 50_000_000n, networkPassphrase: PASS });
  assert.equal(tx.source, link.publicKey());
  const [pay, drop, merge] = ops(tx);
  assert.equal(pay.type, "payment");
  assert.equal(pay.destination, claimer);
  assert.equal(pay.amount, "5.0000000");
  assert.equal(drop.type, "setOptions");
  assert.deepEqual(drop.signer, { ed25519PublicKey: sender, weight: 0 });
  assert.equal(merge.type, "accountMerge");
  assert.equal(merge.destination, sender);
  // The link's own key signs it; no wallet involved.
  tx.sign(link);
  assert.equal(tx.signatures.length, 1);
}

// Claim into a new account opens it; too little to open one is refused before anything is signed.
{
  const tx = buildClaim(sdk, { linkId: link.publicKey(), sequence: "5", signers, to: claimer, toExists: false, stroops: 15_000_000n, networkPassphrase: PASS });
  assert.equal(ops(tx)[0].type, "createAccount");
  assert.equal(ops(tx)[0].startingBalance, "1.5000000");
  assert.throws(() => buildClaim(sdk, { linkId: link.publicKey(), sequence: "5", signers, to: claimer, toExists: false, stroops: 5_000_000n, networkPassphrase: PASS }), /at least 1 XLM/);
  assert.throws(() => buildClaim(sdk, { linkId: link.publicKey(), sequence: "5", signers, to: claimer, toExists: true, stroops: 0n, networkPassphrase: PASS }), /nothing to claim/);
  // With no sender signer left, the rest goes to the claimer.
  const lone = buildClaim(sdk, { linkId: link.publicKey(), sequence: "5", signers: [signers[0]], to: claimer, toExists: true, stroops: 1n, networkPassphrase: PASS });
  assert.equal(ops(lone).length, 2);
  assert.equal(ops(lone)[1].destination, claimer);
}

// Take back: the sender signs as the link's signer and closes it into themselves.
{
  const tx = buildTakeBack(sdk, { sender, sequence: "100", linkId: link.publicKey(), networkPassphrase: PASS });
  assert.equal(tx.source, sender);
  const [drop, merge] = ops(tx);
  assert.equal(drop.source, link.publicKey());
  assert.deepEqual(drop.signer, { ed25519PublicKey: sender, weight: 0 });
  assert.equal(merge.source, link.publicKey());
  assert.equal(merge.destination, sender);
}

// History: links are found by the memo on their funding transaction.
{
  const made = madeFromOps(sender, [
    { type: "create_account", funder: sender, account: link.publicKey(), starting_balance: "7.0000000", transaction_hash: "h1", created_at: "2026-12-16T10:00:00Z", transaction: { memo: LINK_MEMO } },
    { type: "create_account", funder: sender, account: claimer, starting_balance: "3.0000000", transaction_hash: "h2", created_at: "2026-12-16T09:00:00Z", transaction: { memo: "" } },
    { type: "payment", from: sender, to: claimer, amount: "1", asset_type: "native", transaction_hash: "h3", created_at: "2026-12-16T08:00:00Z" },
  ]);
  assert.deepEqual(made, [{ id: link.publicKey(), amount: 50_000_000n, createdAt: Date.parse("2026-12-16T10:00:00Z"), hash: "h1" }]);
}

// How a link closed.
{
  const L = link.publicKey();
  const at = "2026-12-16T11:00:00Z";
  const claimed = closeFromOps(L, sender, [
    { type: "account_merge", account: L, into: sender, transaction_hash: "c", created_at: at },
    { type: "set_options", transaction_hash: "c", created_at: at },
    { type: "payment", from: L, to: claimer, asset_type: "native", amount: "5", transaction_hash: "c", created_at: at },
  ]);
  assert.deepEqual(claimed, { state: "claimed", by: claimer, at: Date.parse(at), hash: "c" });
  const opened = closeFromOps(L, sender, [
    { type: "account_merge", account: L, into: sender, transaction_hash: "c", created_at: at },
    { type: "create_account", funder: L, account: claimer, transaction_hash: "c", created_at: at },
  ]);
  assert.equal(opened?.state === "claimed" && opened.by, claimer);
  const back = closeFromOps(L, sender, [{ type: "account_merge", account: L, into: sender, transaction_hash: "t", created_at: at }]);
  assert.equal(back?.state, "taken-back");
  assert.equal(closeFromOps(L, sender, [{ type: "create_account", funder: sender, account: L, transaction_hash: "o", created_at: at }]), null);
}

// Open links: only marked accounts the sender signs for, never the sender itself.
{
  const fake = (async () =>
    new Response(
      JSON.stringify({
        _embedded: {
          records: [
            { id: sender, sequence: "1", balances: [{ asset_type: "native", balance: "100.0000000" }], signers: [] },
            { id: link.publicKey(), sequence: "2", home_domain: LINK_HOME_DOMAIN, balances: [{ asset_type: "native", balance: "7.0000000" }], signers },
            { id: claimer, sequence: "3", home_domain: "example.com", balances: [{ asset_type: "native", balance: "9.0000000" }], signers: [] },
          ],
        },
      }),
    )) as unknown as typeof fetch;
  const open = await openLinksOf("https://h", sender, fake);
  assert.equal(open.length, 1);
  assert.equal(open[0].id, link.publicKey());
  assert.equal(open[0].balance, 70_000_000n);
}

// Refusals in plain words.
assert.match(horizonRefusal({ transaction: "tx_no_source_account" }), /no longer open/);
assert.match(horizonRefusal({ transaction: "tx_failed", operations: ["op_underfunded"] }), /not enough XLM/);
assert.match(horizonRefusal({ transaction: "tx_failed", operations: ["op_success", "op_already_exists"] }), /just opened/);
assert.match(horizonRefusal(undefined), /refused/);
{
  const refuse = (async () => new Response(JSON.stringify({ extras: { result_codes: { transaction: "tx_bad_seq" } } }), { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(submitClassic("https://h", "xdr", refuse), /went through first/);
  const ok = (async (_u: string, init: RequestInit) => {
    assert.equal(new URLSearchParams(String(init.body)).get("tx"), "xdr");
    return new Response(JSON.stringify({ hash: "abc" }));
  }) as unknown as typeof fetch;
  assert.equal(await submitClassic("https://h", "xdr", ok), "abc");
}

// Links: the same claim page, with the network named; NEAR links are unchanged.
assert.equal(stellarClaimLink("https://usebridle.xyz", "SABC", "", ""), "https://usebridle.xyz/claim?chain=stellar#SABC");
assert.equal(stellarClaimLink("https://usebridle.xyz", "SABC", "for lunch", "https://claim.usebridle.xyz"), "https://claim.usebridle.xyz/?chain=stellar&m=for%20lunch#SABC");
assert.equal(claimLink("https://usebridle.xyz", "ed25519:abc", "for lunch", ""), "https://usebridle.xyz/claim?m=for%20lunch#ed25519:abc");

console.log("stellar links: ok");

// On the claim. subdomain, "/" is the claim page itself, so links home must leave the subdomain.
{
  const { mainSiteHref } = await import("../lib/claimUrl.ts");
  assert.equal(mainSiteHref("/", "claim.usebridle.xyz", "https:"), "https://usebridle.xyz/");
  assert.equal(mainSiteHref("/app", "claim.usebridle.xyz", "https:"), "https://usebridle.xyz/app");
  assert.equal(mainSiteHref("/", "usebridle.xyz", "https:"), "/");
  assert.equal(mainSiteHref("/", "localhost:3000", "http:"), "/");
  console.log("main site link tests passed");
}
