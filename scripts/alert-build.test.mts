import assert from "node:assert/strict";
import { buildProposalAlert, formatDecimals } from "../lib/alerts/build.ts";

const base = { id: 4, mandate_id: 2, chain: "Base", asset: "USDC", amount: "27000000", recipient: "0xabc", status: "Waiting" };
const now = 1_800_000_000_000;
const inTen = String(BigInt(now + 10 * 60_000) * 1_000_000n);
const past = String(BigInt(now - 1000) * 1_000_000n);

assert.equal(formatDecimals("27000000", 6), "27");
assert.equal(formatDecimals("1500000000000000000000000", 24), "1.5");

const w = buildProposalAlert({ ...base, executable_at: inTen }, now, "https://app.example");
assert.equal(w?.kind, "waiting_proposal");
assert.match(w!.summary, /27 USDC/);
assert.deepEqual(w!.actions?.map((a) => a.label), ["Approve", "Block"]);
assert.equal(w!.actions?.[0].url, "https://app.example/app/proposals/4?do=approve");
assert.equal(w!.details["Review Window"], "10 min remaining");

assert.equal(buildProposalAlert({ ...base, executable_at: past }, now, "https://app.example"), null, "an ended window has nothing to announce");
assert.equal(buildProposalAlert({ ...base, status: "Executed", executable_at: inTen }, now, "https://app.example"), null);

const f = buildProposalAlert({ ...base, status: "Flagged", executable_at: past, flagger: "w.testnet", flag_reason: "odd" }, now, "https://app.example");
assert.equal(f?.kind, "flagged_proposal");
assert.equal(f?.details.Flagger, "w.testnet");
console.log("alert builder tests passed");
