import { NextResponse } from "next/server";
import { Account, JsonRpcProvider, KeyPairSigner } from "near-api-js";
import { CONFIG } from "@/lib/config";
import { EVM_OWNER_METHODS } from "@/lib/evmAuth";
import { api, explainError } from "@/lib/near";

export const runtime = "nodejs";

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

  try {
    const signer = KeyPairSigner.fromSecretKey(cfg.privateKey as `ed25519:${string}`);
    const account = new Account(cfg.accountId, new JsonRpcProvider({ url: CONFIG.rpc }), signer);
    let deposit = 0n;
    if (method === "create_mandate_evm") {
      const feeCfg = await api.feeConfig();
      deposit = 200_000_000_000_000_000_000_000n + BigInt(feeCfg.mandate_fee || "0");
    }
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
