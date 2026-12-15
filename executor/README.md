# Bridle executor

Gets a cleared Base or Robinhood Chain payment signed by NEAR Chain Signatures and sends it. It cannot change what is paid: the contract builds the stablecoin transfer (USDC on Base, USDG on Robinhood Chain), and the executor only picks a nonce and fees (the contract caps both).

Before it broadcasts anything, it checks that the signature recovers to the mandate's own derived EVM address. A signature from any other key, or a transaction altered after signing, is refused.

## What you need

- A deployed Bridle contract (see [../contract](../contract/README.md)) whose **executor** is an account you control, e.g. `exec.testnet`. A key for it goes in `EXECUTOR_KEY`.
- The executor account pays the Chain Signatures fee: `request_signature` forwards the attached
  deposit to the signer. Testnet needs 1 yoctoNEAR (the default); on mainnet set `MPC_FEE_YOCTO`
  to the signer's per-signature fee. The contract balance is never used for signing fees.
- If the executor key is lost or compromised, the contract account rotates it with
  `set_executor`; the new executor picks up proposals already waiting for a signature.
- In an emergency, `npm run pause -- "reason"` pauses the contract with the executor key. Payments
  and new rules stop until the contract account calls `unpause`. Owner withdrawals keep signing.
- **ETH for gas** and the stablecoin (**USDC** on Base Sepolia, **USDG** on Robinhood Chain testnet) at the mandate's derived address (below). Free faucets exist; Circle's faucet issues Base Sepolia USDC.

## Run it

```bash
cd executor && npm install && npm run build

export BRIDLE_CONTRACT=bridle.testnet
npm run address -- 1        # prints the EVM address for mandate 1: fund this
npm run doctor -- 1         # checks the setup before the first run

export EXECUTOR_ACCOUNT=exec.testnet
export EXECUTOR_KEY=ed25519:...        # never commit this
npm run once                # handle every proposal in Signing, then exit
npm start                   # same, forever (POLL_MS, default 15000)
```

Optional: `NEAR_RPC`, `BASE_RPC` (default https://sepolia.base.org), `ROBINHOOD_RPC`, `NEAR_NETWORK=testnet`,
`MPC_FEE_YOCTO` (default `1`).

## First run on testnet

You need three testnet accounts: an **owner**, an **agent**, and an **executor** (for example `exec.testnet`), plus the contract account (for example `bridle.testnet`).

**1. Put the new contract code on testnet.**

- Fresh account: `cd contract && ./scripts/deploy-testnet.sh bridle.testnet exec.testnet` (the second argument is the executor).
- `bridle.testnet` is already deployed with the old code: deploy the new wasm with `migrate_v8` as the init call, once (live testnet state already has the claimable ledger and indexes; older layouts use the earlier migrate methods — see contract/README.md), which keeps existing mandates. Deploy and migrate in one transaction, so a failed migration rolls the deploy back too. The script above would fail here because `new` refuses to run twice. Roughly (near-cli-rs syntax changes between versions, so check `near contract deploy --help`):

```bash
cd contract && cargo near build non-reproducible-wasm
near contract deploy bridle.testnet use-file target/near/bridle_contract.wasm with-init-call migrate_v8 json-args '{}' prepaid-gas '200 Tgas' attached-deposit '0 NEAR' network-config testnet sign-with-keychain send
```

Send the contract account about 2 NEAR for storage. Signature requests no longer draw on the contract balance: the executor attaches the MPC fee (`MPC_FEE_YOCTO`, default 1 yoctoNEAR on testnet), so keep the executor account funded. Run exactly one executor instance — nonce reservation is per-process.

**2. Create a mandate** in the app as the owner, with chain **Base** and one Base recipient you control (any Base Sepolia address). Note its id.

**3. Run the pre-flight and fix what it lists.**

```bash
cd executor && npm install && npm run build
export BRIDLE_CONTRACT=bridle.testnet EXECUTOR_ACCOUNT=exec.testnet EXECUTOR_KEY=ed25519:...
npm run doctor -- <mandate id>
```

It checks that the new contract is deployed, that the executor account matches, the mandate is usable, Base Sepolia is reachable, and that the mandate's Base address holds gas ETH and USDC. It prints that address: fund it from a Base Sepolia ETH faucet and Circle's USDC faucet, then rerun until it says "Ready".

**4. Make a payment happen.** As the agent, post the bond and propose a payment at or below the pause threshold to your Base recipient (use the app's agent console). Then call `execute` on the proposal from any account.

**5. Sign and send.** `npm run once`. The log shows the signature request, the broadcast hash and the receipt, and the proposal becomes `Executed` with the Base transaction hash. Look it up on https://sepolia.basescan.org.

**If something fails**, send the output of `npm run doctor` and `npm run once`. They contain addresses and transaction hashes only, never keys.

## Tests

```bash
npm test
```

33 tests. Address derivation is checked against vectors from the official `chainsig.js`. Signature assembly is checked with a local key standing in for the MPC key, including a wrong signer, a tampered transaction and a high-s signature. The flow is checked with fake dependencies: one signature per proposal, restart safety, reverts reported as failures, and nonce allocation (two proposals for one mandate never share a nonce, even before either broadcasts). **Not covered by tests:** the live MPC signer and the destination testnets, which need a network. `doctor` pre-flights Base only; Robinhood balances are checked by hand for now.

## Run one instance

Nonce allocation is per process: the executor serialises signature requests per mandate and
seeds itself from stored signing records on every pass, so a restart is safe, but two
instances running at once (or a manual `once` while `run` is up) can still pick the same
nonce for two proposals of one mandate. Run a single instance per contract.
