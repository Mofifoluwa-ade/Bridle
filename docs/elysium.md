# Bridle on Elysium (Independent EVM Policy Vault)

Bridle runs on **Kinetiq Elysium** (Hyperliquid Arbitrum Orbit L2) as a self-contained Solidity escrow & policy vault (`contract/evm/src/BridlePolicyVault.sol`) — no NEAR wallet, no relayer, and no Chain Signatures required.

## Network Parameters

| Network | Chain ID | Native Gas | RPC | Explorer |
| --- | --- | --- | --- | --- |
| **Elysium Testnet** | `99801` (`0x185d9`) | `HYPE` | `https://testnet-rpc.elysium.kinetiq.xyz` | `https://elysium.kinetiq.xyz/testnet-explorer` |
| **Elysium Mainnet** | `99901` (`0x1863d`) | `HYPE` | `https://rpc.elysium.kinetiq.xyz` | `https://elysium.kinetiq.xyz` |

## 1. Test the Solidity Vault

```bash
cd contract/evm
forge test -vv
```

## 2. Deploy `BridlePolicyVault` to Elysium

```bash
cd contract/evm
export ELYSIUM_ADMIN=0xYourAdminAddress
forge script script/DeployElysium.s.sol:DeployElysium \
  --rpc-url https://testnet-rpc.elysium.kinetiq.xyz \
  --private-key $DEPLOYER_KEY \
  --broadcast
```

*(Swap `--rpc-url` to `https://rpc.elysium.kinetiq.xyz` when deploying to Elysium Mainnet `99901`.)*

## 3. Configure the Web App

Set these environment variables in `.env.local` (or Vercel):

```bash
NEXT_PUBLIC_ELYSIUM_ENABLED=true
NEXT_PUBLIC_ELYSIUM_NETWORK=testnet   # or mainnet
NEXT_PUBLIC_ELYSIUM_VAULT_CONTRACT=0xDeployedVaultAddress
NEXT_PUBLIC_ELYSIUM_TOKEN=0xErc20TokenAddress
NEXT_PUBLIC_ELYSIUM_TOKEN_SYMBOL=USDC
NEXT_PUBLIC_ELYSIUM_TOKEN_DECIMALS=6
```
