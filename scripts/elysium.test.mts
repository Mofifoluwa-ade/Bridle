import assert from "node:assert/strict";
import { decAddress, decBool, decUint, encAddress, encUint, selector } from "../lib/elysium/abi.ts";
import {
  buildApproveCalldata,
  buildCreateMandateCalldata,
  buildFundCalldata,
  buildProposePaymentCalldata,
  buildRevokeCalldata,
  buildVetoCalldata,
  buildWithdrawCalldata,
} from "../lib/elysium/client.ts";
import { ELYSIUM } from "../lib/elysium/config.ts";

// 1. Default config targets Kinetiq Elysium Testnet (99801)
assert.equal(ELYSIUM.chainId, 99801);
assert.equal(ELYSIUM.chainIdHex, "0x185d9");
assert.equal(ELYSIUM.nativeSymbol, "HYPE");
assert.equal(ELYSIUM.rpc, "https://testnet-rpc.elysium.kinetiq.xyz");

// 2. Known ERC-20 selectors match standard Solidity ABI
assert.equal(selector("balanceOf(address)"), "70a08231");
assert.equal(selector("approve(address,uint256)"), "095ea7b3");

// 3. Calldata encoding round-trips
const addrA = "0x1111111111111111111111111111111111111111";
const addrB = "0x2222222222222222222222222222222222222222";
const addrC = "0x3333333333333333333333333333333333333333";

const createData = buildCreateMandateCalldata({
  agent: addrA,
  token: addrB,
  allowlist: [addrC],
  perTxCap: 25_000_000n,
  dailyCap: 50_000_000n,
  reviewThreshold: 10_000_000n,
  challengeWindowS: 300,
  expiryDays: 7,
});
// 4-byte selector (8 hex) + 10 words (8 static + len + 1 addr = 640 hex) + "0x"
assert.equal(createData.length, 2 + 8 + 10 * 64);

assert.ok(buildApproveCalldata(addrA, 100n).startsWith("0x095ea7b3"));
assert.equal(buildFundCalldata(1, 500n).length, 2 + 8 + 2 * 64);
assert.equal(buildWithdrawCalldata(1, 250n).length, 2 + 8 + 2 * 64);
assert.equal(buildRevokeCalldata(1).length, 2 + 8 + 64);
assert.equal(buildVetoCalldata(2).length, 2 + 8 + 64);
assert.equal(buildProposePaymentCalldata(1, 500n, addrC).length, 2 + 8 + 3 * 64);

// 4. Word decoding
const words = `${encUint(42)}${encAddress(addrA)}${encUint(1)}`;
assert.equal(decUint(words, 0), 42n);
assert.equal(decAddress(words, 1), addrA);
assert.equal(decBool(words, 2), true);

console.log("elysium tests passed");
