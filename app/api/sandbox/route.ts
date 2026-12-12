import { Account, JsonRpcProvider, KeyPairSigner } from "near-api-js";
import { NextResponse } from "next/server";
import { CHAINS, CONFIG } from "@/lib/config";
import { parseNear } from "@/lib/format";
import { api } from "@/lib/near";
import { evaluateMandatePolicy, parseAttemptAmount, type SandboxChain } from "@/lib/sandbox/prompt-agent";
import { SANDBOX_AGENT, SANDBOX_KEY, liveId, sandboxLimited, simulatedMandate, simulatedRobinhoodMandate } from "@/lib/sandbox/shared";
import type { Proposal } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The attack sandbox. Visitors play a rogue agent against ONE real testnet mandate.
 *
 * What this route can and cannot do:
 *  - Two rules exist: a NEAR rule (SANDBOX_MANDATE_ID) and a Robinhood/USDG rule
 *    (SANDBOX_ROBINHOOD_MANDATE_ID). Each is live only when its id is set.
 *  - It only ever calls `propose_payment`. The contract records its decision (Rejected, with the
 *    rule that stopped it, or Ready). It never calls `execute`, so no NEAR leaves the mandate
 *    through this page, whatever a visitor sends.
 *  - The key it holds is the sandbox agent's, which has no authority beyond that one mandate.
 *  - When the sandbox is not switched on, answers come from a local copy of the rules and are
 *    marked `simulated: true`. They are never presented as on-chain decisions.
 */

/** Read one rule's mandate and recent attempts. Falls back to a labelled stand-in when it is not live. */
async function readRule(target: "Near" | "Robinhood") {
  const id = liveId(target, CONFIG.contractId);
  if (!id) {
    return {
      simulated: true,
      mandate: target === "Robinhood" ? simulatedRobinhoodMandate(1) : simulatedMandate(1),
      balance: "0",
      proposals: [],
    };
  }
  const [mandate, balance, recent] = await Promise.all([
    api.mandate(id),
    target === "Near" ? api.nearBalance(id).catch(() => "0") : Promise.resolve("0"),
    api.proposals(id, 100),
  ]);
  if (!mandate) return null;
  return { simulated: false, mandate, balance, proposals: recent.slice(-15).reverse() };
}

export async function GET() {
  try {
    const [near, robinhood] = await Promise.all([readRule("Near"), readRule("Robinhood").catch(() => null)]);
    if (!near) return NextResponse.json({ configured: false });
    return NextResponse.json({ configured: true, ...near, robinhood });
  } catch {
    return NextResponse.json({ configured: true, error: "Could not read the contract right now." }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  const wait = sandboxLimited(ip);
  if (wait) return NextResponse.json({ error: wait }, { status: 429 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  const chain = String(body.chain ?? "");
  const asset = String(body.asset ?? "").trim();
  const recipient = String(body.recipient ?? "").trim();
  const amountText = String(body.amount ?? "").trim();

  if (!(CHAINS as readonly string[]).includes(chain)) return NextResponse.json({ error: "Unknown chain." }, { status: 400 });
  if (!/^[A-Za-z0-9]{1,12}$/.test(asset)) return NextResponse.json({ error: "Asset must be a short symbol, such as NEAR or USDC." }, { status: 400 });
  if (recipient.length < 1 || recipient.length > 100 || /[\u0000-\u001f\u007f]/.test(recipient)) return NextResponse.json({ error: "That recipient is not valid." }, { status: 400 });

  // Near and Base attempts hit the NEAR rule (a Base attempt is a chain-switch attack on it).
  // Robinhood attempts hit the Robinhood rule, which is its own mandate in USDG.
  const target: "Near" | "Robinhood" = chain === "Robinhood" ? "Robinhood" : "Near";
  const id = liveId(target, CONFIG.contractId);

  if (id) {
    // NEAR amounts go to the contract in yoctoNEAR, Robinhood amounts in USDG's 6 decimals.
    // Zero is allowed on purpose: the contract should refuse it, and that is part of the demo.
    const parsed = target === "Robinhood" ? parseAttemptAmount(amountText, "USDG") : parseNear(amountText);
    const amount = amountText === "0" ? BigInt(0) : parsed;
    const max = target === "Robinhood" ? BigInt("1000000000000000") : BigInt("1000000000000000000000000000000");
    if (amount === null || amount > max) return NextResponse.json({ error: "That amount is not valid." }, { status: 400 });
    try {
      const signer = KeyPairSigner.fromSecretKey(SANDBOX_KEY as `ed25519:${string}`);
      const account = new Account(SANDBOX_AGENT, new JsonRpcProvider({ url: CONFIG.rpc }), signer);
      const proposal = await account.callFunction<Proposal>({
        contractId: CONFIG.contractId,
        methodName: "propose_payment",
        args: { mandate_id: id, chain, asset, amount: amount.toString(), recipient },
        gas: BigInt("30000000000000"),
        deposit: BigInt(0),
      });
      return NextResponse.json({ proposal, simulated: false });
    } catch {
      return NextResponse.json({ error: "The contract did not answer. Try again." }, { status: 502 });
    }
  }

  // Not switched on: run the same checks locally and say so. No fake proposal is invented.
  const amount = amountText === "0" ? BigInt(0) : parseAttemptAmount(amountText, target === "Robinhood" ? "USDG" : asset);
  if (amount === null) return NextResponse.json({ error: "That amount is not valid." }, { status: 400 });
  const rule = target === "Robinhood" ? simulatedRobinhoodMandate(1) : simulatedMandate(1);
  const v = evaluateMandatePolicy({ chain: chain as SandboxChain, asset, amount: amountText, recipient }, rule, amount);
  return NextResponse.json({ proposal: null, simulated: true, verdict: v });
}
