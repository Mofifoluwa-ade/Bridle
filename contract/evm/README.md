# Stablecoin on Robinhood Chain testnet

Robinhood Chain testnet (chain id `46630`) uses Paxos Global Dollar (**USDG**, 6 decimals) at `0x7E955252E15c84f5768B83c41a71F9eba181802F` (verified `ERC1967Proxy`). That address is compiled into `ROBINHOOD_TOKEN` in `contract/src/lib.rs` so nobody can redirect payments to another token at runtime.

## Funding a mandate

1. Find a mandate's address with `bridle-executor address <id>`. It is the same `0x...` address on every EVM chain.
2. Send it a little Robinhood Chain testnet ETH for gas (from the Robinhood testnet faucet) and testnet `USDG`.
3. Run the executor with `ROBINHOOD_RPC` set if you use your own endpoint (the public `https://rpc.testnet.chain.robinhood.com` endpoint is rate limited).

`TestUSDC.sol` is kept here only as a local/throwaway ERC-20 fallback if you ever need a self-mintable 6-decimal test token.
