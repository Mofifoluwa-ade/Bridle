import { ELYSIUM } from "./config.ts";
import {
  decAddress,
  decAddressArray,
  decBool,
  decUint,
  encAddress,
  encAddressArray,
  encUint,
  encodeCall,
} from "./abi.ts";

export type ElysiumMandate = {
  id: number;
  owner: `0x${string}`;
  agent: `0x${string}`;
  token: `0x${string}`;
  perTxCap: bigint;
  dailyCap: bigint;
  reviewThreshold: bigint;
  challengeWindowS: number;
  expiresAt: number;
  state: "Active" | "Revoked";
  dayIndex: number;
  spentToday: bigint;
  balance: bigint;
  held: bigint;
  createdAt: number;
  allowlist: `0x${string}`[];
  pendingLimits: {
    perTxCap: bigint;
    dailyCap: bigint;
    reviewThreshold: bigint;
    challengeWindowS: number;
    effectiveAt: number;
  } | null;
};

export type ElysiumProposal = {
  id: number;
  mandateId: number;
  token: `0x${string}`;
  amount: bigint;
  recipient: `0x${string}`;
  status: "Waiting" | "Executed" | "Vetoed" | "Cancelled" | "Expired";
  createdAt: number;
  executableAt: number;
};

const STATUS_NAMES: ElysiumProposal["status"][] = ["Waiting", "Executed", "Vetoed", "Cancelled", "Expired"];

async function rpc<T = unknown>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(ELYSIUM.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Elysium RPC returned ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? "Elysium RPC error");
  return body.result as T;
}

async function ethCall(to: string, data: `0x${string}`): Promise<string> {
  return rpc<string>("eth_call", [{ to, data }, "latest"]);
}

export async function getHypeBalance(address: string): Promise<bigint> {
  const hex = await rpc<string>("eth_getBalance", [address, "latest"]);
  return BigInt(hex || "0x0");
}

export async function getErc20Balance(token: string, address: string): Promise<bigint> {
  if (!token) return 0n;
  const data = encodeCall("balanceOf(address)", [encAddress(address)]);
  const out = await ethCall(token, data);
  return decUint(out, 0);
}

export async function getVaultPaused(): Promise<boolean> {
  if (!ELYSIUM.vaultContract) return false;
  const out = await ethCall(ELYSIUM.vaultContract, encodeCall("paused()", []));
  return decBool(out, 0);
}

export async function countVaultMandates(): Promise<number> {
  if (!ELYSIUM.vaultContract) return 0;
  const out = await ethCall(ELYSIUM.vaultContract, encodeCall("countMandates()", []));
  return Number(decUint(out, 0));
}

export async function countVaultProposals(): Promise<number> {
  if (!ELYSIUM.vaultContract) return 0;
  const out = await ethCall(ELYSIUM.vaultContract, encodeCall("countProposals()", []));
  return Number(decUint(out, 0));
}

export async function getVaultAllowlist(id: number): Promise<`0x${string}`[]> {
  if (!ELYSIUM.vaultContract) return [];
  const out = await ethCall(ELYSIUM.vaultContract, encodeCall("getAllowlist(uint256)", [encUint(id)]));
  return decAddressArray(out);
}

export async function getVaultMandate(id: number): Promise<ElysiumMandate | null> {
  if (!ELYSIUM.vaultContract) return null;
  const [out, allowlist] = await Promise.all([
    ethCall(ELYSIUM.vaultContract, encodeCall("getMandate(uint256)", [encUint(id)])),
    getVaultAllowlist(id),
  ]);
  // getMandate returns a tuple (struct with static fields, so head is at word 0..19)
  const parsedId = Number(decUint(out, 0));
  if (parsedId === 0) return null;
  const pendingExists = decBool(out, 20);
  return {
    id: parsedId,
    owner: decAddress(out, 1),
    agent: decAddress(out, 2),
    token: decAddress(out, 3),
    perTxCap: decUint(out, 4),
    dailyCap: decUint(out, 5),
    reviewThreshold: decUint(out, 6),
    challengeWindowS: Number(decUint(out, 7)),
    expiresAt: Number(decUint(out, 8)),
    state: decUint(out, 9) === 0n ? "Active" : "Revoked",
    dayIndex: Number(decUint(out, 10)),
    spentToday: decUint(out, 11),
    balance: decUint(out, 12),
    held: decUint(out, 13),
    createdAt: Number(decUint(out, 14)),
    allowlist,
    pendingLimits: pendingExists
      ? {
          perTxCap: decUint(out, 15),
          dailyCap: decUint(out, 16),
          reviewThreshold: decUint(out, 17),
          challengeWindowS: Number(decUint(out, 18)),
          effectiveAt: Number(decUint(out, 19)),
        }
      : null,
  };
}

export async function getVaultProposal(id: number): Promise<ElysiumProposal | null> {
  if (!ELYSIUM.vaultContract) return null;
  const out = await ethCall(ELYSIUM.vaultContract, encodeCall("getProposal(uint256)", [encUint(id)]));
  const parsedId = Number(decUint(out, 0));
  if (parsedId === 0) return null;
  const statusIdx = Number(decUint(out, 5));
  return {
    id: parsedId,
    mandateId: Number(decUint(out, 1)),
    token: decAddress(out, 2),
    amount: decUint(out, 3),
    recipient: decAddress(out, 4),
    status: STATUS_NAMES[statusIdx] ?? "Waiting",
    createdAt: Number(decUint(out, 6)),
    executableAt: Number(decUint(out, 7)),
  };
}

export async function listVaultMandatesFor(account?: string | null): Promise<ElysiumMandate[]> {
  const total = await countVaultMandates();
  if (total === 0) return [];
  const ids = Array.from({ length: Math.min(total, 50) }, (_, i) => total - i);
  const all = (await Promise.all(ids.map(getVaultMandate))).filter((m): m is ElysiumMandate => m !== null);
  if (!account) return all;
  const lc = account.toLowerCase();
  return all.filter((m) => m.owner === lc || m.agent === lc);
}

export async function listVaultProposals(limit = 50): Promise<ElysiumProposal[]> {
  const total = await countVaultProposals();
  if (total === 0) return [];
  const ids = Array.from({ length: Math.min(total, limit) }, (_, i) => total - i);
  return (await Promise.all(ids.map(getVaultProposal))).filter((p): p is ElysiumProposal => p !== null);
}

export type Eip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

export async function ensureElysiumChain(provider: Eip1193): Promise<void> {
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: ELYSIUM.chainIdHex }],
    });
  } catch (e: unknown) {
    const code = (e as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: ELYSIUM.chainIdHex,
            chainName: ELYSIUM.name,
            nativeCurrency: { name: ELYSIUM.nativeSymbol, symbol: ELYSIUM.nativeSymbol, decimals: 18 },
            rpcUrls: [ELYSIUM.rpc],
            blockExplorerUrls: [ELYSIUM.explorer],
          },
        ],
      });
    } else {
      throw e;
    }
  }
}

export async function sendVaultTx(provider: Eip1193, from: string, to: string, data: `0x${string}`): Promise<string> {
  await ensureElysiumChain(provider);
  const hash = await provider.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data }],
  });
  return String(hash);
}

export function buildCreateMandateCalldata(p: {
  agent: string;
  token: string;
  allowlist: string[];
  perTxCap: bigint;
  dailyCap: bigint;
  reviewThreshold: bigint;
  challengeWindowS: number;
  expiryDays: number;
}): `0x${string}` {
  // 8 arguments, arg[2] (allowlist) is dynamic -> offset = 8 * 32 = 256 bytes
  return encodeCall("createMandate(address,address,address[],uint256,uint256,uint256,uint64,uint64)", [
    encAddress(p.agent),
    encAddress(p.token),
    encUint(256),
    encUint(p.perTxCap),
    encUint(p.dailyCap),
    encUint(p.reviewThreshold),
    encUint(p.challengeWindowS),
    encUint(p.expiryDays),
    ...encAddressArray(p.allowlist),
  ]);
}

export const buildApproveCalldata = (spender: string, amount: bigint) =>
  encodeCall("approve(address,uint256)", [encAddress(spender), encUint(amount)]);

export const buildFundCalldata = (mandateId: number, amount: bigint) =>
  encodeCall("fund(uint256,uint256)", [encUint(mandateId), encUint(amount)]);

export const buildWithdrawCalldata = (mandateId: number, amount: bigint) =>
  encodeCall("withdraw(uint256,uint256)", [encUint(mandateId), encUint(amount)]);

export const buildRevokeCalldata = (mandateId: number) =>
  encodeCall("revoke(uint256)", [encUint(mandateId)]);

export const buildExecuteCalldata = (proposalId: number) =>
  encodeCall("execute(uint256)", [encUint(proposalId)]);

export const buildVetoCalldata = (proposalId: number) =>
  encodeCall("veto(uint256)", [encUint(proposalId)]);

export const buildProposePaymentCalldata = (mandateId: number, amount: bigint, recipient: string) =>
  encodeCall("proposePayment(uint256,uint256,address)", [encUint(mandateId), encUint(amount), encAddress(recipient)]);
