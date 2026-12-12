import { NextResponse } from "next/server";
import { Account, JsonRpcProvider, KeyPairSigner } from "near-api-js";
import { CONFIG } from "@/lib/config";
import { EVM_OWNER_METHODS } from "@/lib/evmAuth";
import { explainError, view } from "@/lib/near";
import { WindowLimiter, checkRelayNonce, precheckRelay } from "@/lib/relayGuard";

export const runtime = "nodejs";

/** Protocol fee per new rule. A contract without fees has no `get_fee_config`, which means no fee; any other failure stops the call. */
async function mandateFee(): Promise<bigint> {
  try {
    const f = await view<{ mandate_fee: string }>("get_fee_config");
    return BigInt(f.mandate_fee);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/MethodNotFound|MethodResolveError|method .* not found|no such method/i.test(msg)) return 0n;
    throw new Error("Could not read the current fees. Try again in a moment.");
  }
}

// Per-IP and global ceilings. In-memory (per server instance): a speed bump so one caller cannot burn
// the relayer's gas or its create-rule deposits; the signature precheck below is the real gate.
const perIp = new WindowLimiter(12, 60_000);
const createsPerHour = new WindowLimiter(20, 3_600_000);
// Each new rule costs the relayer about 0.2 NEAR, so one EVM address only gets a few a day.
const createsPerAddressPerDay = new WindowLimiter(3, 86_400_000);

function relayerConfig() {
  const accountId = process.env.BRIDLE_RELAYER_ACCOUNT?.trim();
  const privateKey = process.env.BRIDLE_RELAYER_KEY?.trim();
  if (!CONFIG.contractId || !accountId || !privateKey) return null;
  return { accountId, privateKey };
}

export async function GET() {
  return NextResponse.json({ enabled: relayerConfig() !== null });
}

export async function POST(req: Request) {
  const cfg = relayerConfig();
  if (!cfg) {
    return NextResponse.json(
      { error: "Background NEAR relayer is not configured on this server (missing BRIDLE_RELAYER_ACCOUNT / BRIDLE_RELAYER_KEY)." },
      { status: 503 }
    );
  }

  let body: { method?: unknown; args?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const method = typeof body.method === "string" ? body.method : "";
  if (!EVM_OWNER_METHODS.has(method as never)) {
    return NextResponse.json({ error: `Method "${method}" is not allowed on /api/relay` }, { status: 400 });
  }
  const args = body.args && typeof body.args === "object" ? (body.args as Record<string, unknown>) : null;
  if (!args) {
    return NextResponse.json({ error: "Missing args object" }, { status: 400 });
  }

  const now = Date.now();
  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  if (!perIp.allow(ip, now)) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  }
  // Free checks first: a call with a bad, expired or mismatched signature never costs the relayer gas.
  const pre = precheckRelay(CONFIG.contractId, method, args, now);
  if (!pre.ok) return NextResponse.json({ error: pre.error }, { status: 400 });
  // Nonce precheck (audit L5): a replayed/stale-nonce signature is valid-looking but guaranteed
  // to fail on-chain; reject it with a free view call instead of spending relayer gas.
  try {
    const onChainNonce = await view<number>("get_evm_nonce", { evm_owner: String(args.evm_owner) });
    const nonceCheck = checkRelayNonce(args.nonce, onChainNonce);
    if (!nonceCheck.ok) return NextResponse.json({ error: nonceCheck.error }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Could not read the current nonce. Try again in a moment." }, { status: 502 });
  }
  if (method === "create_mandate_evm") {
    const owner = String(args.evm_owner).toLowerCase();
    if (!createsPerAddressPerDay.allow(owner, now)) {
      return NextResponse.json({ error: "This address has reached today's limit for new rules through the relayer. Try again tomorrow." }, { status: 429 });
    }
    if (!createsPerHour.allow("all", now)) {
      return NextResponse.json({ error: "Rule creation through the relayer is busy. Try again later." }, { status: 429 });
    }
  }

  try {
    const signer = KeyPairSigner.fromSecretKey(cfg.privateKey as `ed25519:${string}`);
    const account = new Account(cfg.accountId, new JsonRpcProvider({ url: CONFIG.rpc }), signer);
    // The contract needs storage + reserve (0.2 NEAR) plus the protocol fee; the relayer pays both.
    const deposit = method === "create_mandate_evm" ? 200_000_000_000_000_000_000_000n + (await mandateFee()) : 0n;
    const result = await account.callFunction({
      contractId: CONFIG.contractId,
      methodName: method,
      args,
      gas: 100_000_000_000_000n,
      deposit,
    });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return NextResponse.json({ error: explainError(e) }, { status: 400 });
  }
}
