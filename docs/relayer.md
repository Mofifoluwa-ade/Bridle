# EVM relayer setup

The relayer is a NEAR account the app server uses to submit rules and owner actions for people who connect an EVM wallet. The EVM owner signs; the relayer only pays gas and the rule's storage deposit. It cannot change a rule by itself: the contract checks the owner's signature on-chain.

## What it costs

- Each new rule: about 0.2 NEAR (storage + reserve) plus the protocol fee, paid by the relayer. The reserve stays with the relayer.
- Each owner action (revoke, veto, resolve flag, update limits, withdraw): gas only, a few thousandths of a NEAR.
- Caps in the relay route: 12 requests a minute per IP, 3 new rules a day per EVM address, 20 new rules an hour overall.

## Set it up (testnet)

1. Create a dedicated account. Do not reuse `bridle.testnet` or your own account.

   ```
   near account create-account sponsor-by-faucet-service bridle-relayer.testnet autogenerate-new-keypair save-to-keychain network-config testnet create
   ```

2. Fund it. The faucet gives a small starting balance. For testing, around 5 NEAR covers about 20 rules. Send more from your own account when it runs low.

3. Export its private key from your keychain and copy it. Never paste it into chat, a commit or a PR.

   ```
   near account export-account bridle-relayer.testnet using-private-key network-config testnet
   ```

   The key looks like `ed25519:...`.

4. In Vercel, project `bridle`, Settings, Environment Variables, add for Production (and Preview if you test there):

   - `BRIDLE_RELAYER_ACCOUNT` = `bridle-relayer.testnet`
   - `BRIDLE_RELAYER_KEY` = the `ed25519:...` key

   Mark the key as Sensitive. Redeploy so the new values load.

5. Check it. Open `https://usebridle.xyz/api/relay`. It should answer `{"enabled":true}`. If it says `false`, a variable is missing or the deploy has not picked it up.

## Why a full-access key

NEAR function-call keys cannot attach a deposit, and creating a rule needs one. So the relayer key has to be a full-access key. Keep the account small and dedicated, and top it up only as needed. If the key leaks, an attacker can spend only what is on that account, and cannot touch any rule.

## Watching it

- Check the balance now and then: `near account view-account-summary bridle-relayer.testnet network-config testnet now`.
- When it runs low, relayed rule creation fails with an insufficient balance error. Top it up.
- To rotate the key: add a new key to the account, update the Vercel variable, redeploy, then delete the old key.

## Mainnet

Use a separate account and key. Turn on `mandate_fee` (see the fees section of the contract notes) so each relayed rule pays for its own deposit, and lower the per-address cap if the relayer balance is a concern.
