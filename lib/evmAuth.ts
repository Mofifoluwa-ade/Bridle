import type { Chain, Recipient } from "./types.ts";

export const EVM_OWNER_METHODS = new Set([
  "create_mandate_evm",
  "evm_revoke",
  "evm_veto",
  "evm_resolve_flag",
  "evm_update_limits",
  "evm_owner_withdraw",
] as const);

export function normalizeEvmAddress(addr: string): `0x${string}` {
  const clean = addr.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean)) {
    throw new Error("Invalid EVM address");
  }
  return clean as `0x${string}`;
}

export function formatCreateAction(p: {
  agent: string;
  chains: Chain[];
  assets: string[];
  allowlist: Recipient[];
  per_tx_cap: string;
  daily_cap: string;
  cooling_threshold: string;
  challenge_window_s: number | string;
  bond: string;
  expiry_days: number | string;
}): string {
  const assets = p.assets.map((a) => a.toUpperCase()).join(",");
  const allow = p.allowlist
    .map((r) => {
      const addr = r.chain === "Base" || r.chain === "Robinhood" ? normalizeEvmAddress(r.address) : r.address.trim();
      return `${r.chain}:${addr}`;
    })
    .join(",");
  return `create_mandate:${p.agent}:${p.chains.join(",")}:${assets}:${allow}:${p.per_tx_cap}:${p.daily_cap}:${p.cooling_threshold}:${p.challenge_window_s}:${p.bond}:${p.expiry_days}`;
}

export function buildEvmOwnerMessage(p: {
  contractId: string;
  evmOwner: string;
  nonce: number;
  deadlineMs: number;
  action: string;
}): string {
  const signer = normalizeEvmAddress(p.evmOwner);
  return [
    "Bridle EVM Owner Action",
    `Contract: ${p.contractId}`,
    `Signer: ${signer}`,
    `Nonce: ${p.nonce}`,
    `Deadline: ${p.deadlineMs}`,
    `Action: ${p.action}`,
  ].join("\n");
}

/** Map direct NEAR owner method + args to its relayed EVM-owner contract call + canonical action string. */
export function toEvmRelayCall(
  method: string,
  args: Record<string, unknown>
): { relayMethod: string; action: string; buildArgs: (evmOwner: string, nonce: number, deadlineMs: number, signature: string) => Record<string, unknown> } | null {
  if (method === "create_mandate") {
    const action = formatCreateAction({
      agent: String(args.agent),
      chains: args.chains as Chain[],
      assets: args.assets as string[],
      allowlist: args.allowlist as Recipient[],
      per_tx_cap: String(args.per_tx_cap),
      daily_cap: String(args.daily_cap),
      cooling_threshold: String(args.cooling_threshold),
      challenge_window_s: Number(args.challenge_window_s),
      bond: String(args.bond),
      expiry_days: Number(args.expiry_days),
    });
    return {
      relayMethod: "create_mandate_evm",
      action,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        ...args,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  if (method === "revoke") {
    const mandate_id = Number(args.mandate_id);
    return {
      relayMethod: "evm_revoke",
      action: `revoke:${mandate_id}`,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        mandate_id,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  if (method === "veto") {
    const proposal_id = Number(args.proposal_id);
    return {
      relayMethod: "evm_veto",
      action: `veto:${proposal_id}`,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        proposal_id,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  if (method === "resolve_flag") {
    const proposal_id = Number(args.proposal_id);
    const confirm = args.confirm === true;
    return {
      relayMethod: "evm_resolve_flag",
      action: `resolve_flag:${proposal_id}:${confirm}`,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        proposal_id,
        confirm,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  if (method === "update_limits") {
    const mandate_id = Number(args.mandate_id);
    const action = `update_limits:${mandate_id}:${args.per_tx_cap}:${args.daily_cap}:${args.cooling_threshold}:${args.challenge_window_s}`;
    return {
      relayMethod: "evm_update_limits",
      action,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        mandate_id,
        per_tx_cap: args.per_tx_cap,
        daily_cap: args.daily_cap,
        cooling_threshold: args.cooling_threshold,
        challenge_window_s: args.challenge_window_s,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  if (method === "owner_withdraw_evm" || method === "owner_withdraw_base") {
    const mandate_id = Number(args.mandate_id);
    const chain = method === "owner_withdraw_base" ? "Base" : String(args.chain);
    const recipient = normalizeEvmAddress(String(args.recipient));
    const action = `owner_withdraw:${mandate_id}:${chain}:${args.amount}:${recipient}`;
    return {
      relayMethod: "evm_owner_withdraw",
      action,
      buildArgs: (evm_owner, nonce, deadline_ms, signature) => ({
        mandate_id,
        chain,
        amount: args.amount,
        recipient: args.recipient,
        evm_owner,
        nonce,
        deadline_ms,
        signature,
      }),
    };
  }
  return null;
}
