import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../config.js";

const base = { BRIDLE_CONTRACT: "bridle.testnet" };

test("MPC fee defaults to 1 yoctoNEAR (testnet)", () => {
  assert.equal(loadConfig({ ...base }).mpcFeeYocto, 1n);
});

test("MPC_FEE_YOCTO sets the per-signature fee the executor attaches", () => {
  assert.equal(loadConfig({ ...base, MPC_FEE_YOCTO: "10000000000000000000000" }).mpcFeeYocto, 10_000_000_000_000_000_000_000n);
});

test("MPC_FEE_YOCTO must be a positive integer", () => {
  assert.throws(() => loadConfig({ ...base, MPC_FEE_YOCTO: "0" }), /at least 1/);
  assert.throws(() => loadConfig({ ...base, MPC_FEE_YOCTO: "-5" }), /at least 1/);
  assert.throws(() => loadConfig({ ...base, MPC_FEE_YOCTO: "0.01" }), /integer/);
});
