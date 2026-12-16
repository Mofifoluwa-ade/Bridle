# Bridle links

The claim-link contract, on its own account (`links.bridle.testnet`), apart from the rules contract.

A sender attaches NEAR and a fresh public key. The contract adds that key to its own account as a function-call key that can only call `claim` and `create_account_and_claim`. Whoever holds the link's private key can claim the money once, into an existing account or a new one made through the registrar. The sender can cancel an unclaimed link at any time; after 2 days the link expires and only the sender can take it back.

Closed links stay on chain as history (`get_link`, `list_links_by`, `list_links`, `stats`), so nothing is lost when a link closes.

## Build and test

```bash
cargo test
cargo near build non-reproducible-wasm
```

## Deploy

```bash
./scripts/deploy-testnet.sh                      # links.bridle.testnet, registrar testnet
UPGRADE=1 ./scripts/deploy-testnet.sh            # new code, no init call
```

## Carrying over the old links

Links made before this contract live on the rules contract (`bridle.testnet`). They stay claimable there until they are claimed, cancelled or expire. Their history is copied here as read-only records (`source: "bridle.testnet"`); they cannot be claimed or cancelled through this contract.

`links/history/` holds the result for `bridle.testnet`: all 6 links ever made there (3 claimed, 1 cancelled, 2 failed and refunded, none open), built on 16 Dec 2026. Every one is closed, so the import is final. From `links/`, as the contract account:

```bash
near contract call-function as-transaction links.bridle.testnet import_links file-args history/bridle-testnet-batch-01.json prepaid-gas '300 Tgas' attached-deposit '0 NEAR' sign-as links.bridle.testnet network-config testnet sign-with-keychain send
near contract call-function as-transaction links.bridle.testnet close_import json-args '{}' prepaid-gas '30 Tgas' attached-deposit '0 NEAR' sign-as links.bridle.testnet network-config testnet sign-with-keychain send
```

To rebuild the files (read-only, signs nothing): `node --experimental-strip-types links/scripts/import-history.mts`. An imported record is updated in place if imported again, and a link made on this contract is never overwritten.

## Operator methods (contract account only)

`set_config(treasury, claim_fee, registrar)`, `pause`, `unpause`, `withdraw_fees`, `resolve_stuck_claim(public_key, paid, to)`, `import_links`, `close_import`.
