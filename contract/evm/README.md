# Test token for Robinhood Chain testnet

Robinhood's public docs list no test USDC on its testnet (chain id 46630), so Bridle uses its own throwaway token. It is for testnet only.

## Switch Robinhood payments on

1. Get a little testnet ETH on a wallet you control (from a Robinhood Chain testnet faucet).
2. Deploy the token yourself with Foundry. Do not paste your key anywhere else:
   `forge create contract/evm/TestUSDC.sol:TestUSDC --rpc-url https://rpc.testnet.chain.robinhood.com --private-key $DEPLOYER_KEY --broadcast`
3. Copy the deployed address into `ROBINHOOD_TOKEN` in `contract/src/lib.rs`. It is compiled in on purpose, so nobody can point payments at another token after launch.
4. Rebuild and redeploy the contract, and run `cargo test`.
5. Find a mandate's address with `bridle-executor address <id>`. It is the same address on every EVM chain. Send it a little testnet ETH for gas, then mint test USDC to it: `cast send <token> "mint(address,uint256)" <address> 1000000000 --rpc-url https://rpc.testnet.chain.robinhood.com --private-key $DEPLOYER_KEY`.
6. Run the executor with `ROBINHOOD_RPC` set if you use your own endpoint. It defaults to the public one, which is rate limited.

Until step 3, Robinhood payments are rejected with "Robinhood Chain payments are not switched on yet".
