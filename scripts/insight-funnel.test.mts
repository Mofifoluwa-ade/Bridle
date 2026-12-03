import assert from "node:assert/strict";
import { insightFunnel, rulesByOwner } from "../lib/insight/funnel.ts";
import type { Mandate, Proposal } from "../lib/types.ts";

const m = (id: number, owner: string, bond = "10", posted = "0") => ({ id, owner, bond, bond_posted: posted }) as unknown as Mandate;
const p = (mandate_id: number, status: string) => ({ mandate_id, status }) as unknown as Proposal;
const rec = (account: string) => ({ account, source: "direct", first_seen: "", last_seen: "", connects: 1 });

const s = { visitors: 10, people: 4, recent: [rec("a.testnet"), rec("b.testnet"), rec("c.testnet"), rec("d.testnet")] };
const mandates = [m(1, "a.testnet", "10", "10"), m(2, "a.testnet"), m(3, "b.testnet", "10", "10"), m(4, "stranger.testnet", "10", "10")];
const proposals = [p(1, "Executed"), p(2, "Rejected"), p(3, "Waiting"), p(4, "Executed")];

const steps = insightFunnel(s, mandates, proposals);
assert.deepEqual(steps.map((x) => x.n), [10, 4, 2, 2, 1]);
assert.equal(steps[0].label.startsWith("Visited"), true);

// accounts nobody recorded are ignored, even if they own rules and paid
assert.equal(insightFunnel({ visitors: 0, people: 0, recent: [] }, mandates, proposals).slice(2).every((x) => x.n === 0), true);

assert.equal(rulesByOwner(mandates).get("a.testnet"), 2);
assert.equal(rulesByOwner(mandates).get("nobody"), undefined);
console.log("insight funnel tests passed");
