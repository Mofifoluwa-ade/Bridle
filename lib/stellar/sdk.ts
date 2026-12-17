/**
 * Soroban RPC transport backed by @stellar/stellar-sdk.
 *
 * The SDK is imported dynamically on first use so it stays out of the
 * initial app bundle: pages that never touch Stellar never download it,
 * and the Stellar page only loads it when the owner actually connects /
 * submits. Testnet only — the caller passes the RPC + passphrase from
 * `lib/stellar/config.ts`.
 */
import type { StellarInvocation } from "./mandate.ts";
import { encodeInvocationArgs, type StellarArg, type StellarTransport } from "./transport.ts";

type Sdk = typeof import("@stellar/stellar-sdk");

let sdkPromise: Promise<Sdk> | null = null;
export function loadStellarSdk(): Promise<Sdk> {
  sdkPromise ??= import("@stellar/stellar-sdk");
  return sdkPromise;
}

/** Map one typed arg descriptor to its ScVal. Exported for tests. */
export function argToScVal(sdk: Sdk, arg: StellarArg) {
  switch (arg.type) {
    case "address":
      return new sdk.Address(arg.value).toScVal();
    case "i128":
      return sdk.nativeToScVal(BigInt(arg.value), { type: "i128" });
    case "u64":
      return sdk.nativeToScVal(BigInt(arg.value), { type: "u64" });
    case "vec-address":
      return sdk.xdr.ScVal.scvVec(arg.value.map((v) => new sdk.Address(v).toScVal()));
  }
}

function nativeToString(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
}

export interface SdkTransportOptions {
  rpcUrl: string;
  networkPassphrase: string;
  /** Poll attempts / delay for getTransaction (defaults ~60s total). */
  pollAttempts?: number;
  pollDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function createSdkTransport(opts: SdkTransportOptions): StellarTransport {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const server = async () => {
    const sdk = await loadStellarSdk();
    return { sdk, rpc: new sdk.rpc.Server(opts.rpcUrl) };
  };

  return {
    async build(inv: StellarInvocation, source: string) {
      const { sdk, rpc } = await server();
      let account;
      try {
        account = await rpc.getAccount(source);
      } catch {
        throw new Error(
          `Account ${source} was not found on Stellar testnet. Fund it first (friendbot), then retry. Nothing was submitted.`,
        );
      }
      const contract = new sdk.Contract(inv.contractId);
      const args = encodeInvocationArgs(inv).map((a) => argToScVal(sdk, a));
      const tx = new sdk.TransactionBuilder(account, {
        fee: sdk.BASE_FEE,
        networkPassphrase: opts.networkPassphrase,
      })
        .addOperation(contract.call(inv.method, ...args))
        // Room to read and sign in the wallet; an expired transaction is refused as txTOO_LATE.
        .setTimeout(600)
        .build();
      return { xdr: tx.toXDR() };
    },

    async simulate(xdr: string) {
      const { sdk, rpc } = await server();
      const tx = sdk.TransactionBuilder.fromXDR(xdr, opts.networkPassphrase);
      const sim = await rpc.simulateTransaction(tx);
      if (sdk.rpc.Api.isSimulationError(sim)) {
        throw new Error(`Simulation failed: ${sim.error}`);
      }
      if (!sdk.rpc.Api.isSimulationSuccess(sim)) {
        throw new Error("Simulation did not succeed (restore required or empty result). Nothing was signed or submitted.");
      }
      const assembled = sdk.rpc.assembleTransaction(tx, sim).build();
      return {
        assembledXdr: assembled.toXDR(),
        returnValue: nativeToString(sim.result ? sdk.scValToNative(sim.result.retval) : undefined),
      };
    },

    async submit(signedXdr: string) {
      const { sdk, rpc } = await server();
      const tx = sdk.TransactionBuilder.fromXDR(signedXdr, opts.networkPassphrase);
      const res = await rpc.sendTransaction(tx);
      if (res.status === "ERROR") {
        let code = "";
        try {
          // Older SDKs expose result() as a union; newer ones a plain string such as "tx_too_late".
          const r = res.errorResult as unknown as { result?: unknown };
          const v = typeof r?.result === "function" ? (r.result as () => { switch(): { name: string } })().switch().name : r?.result;
          code = typeof v === "string" ? v : "";
        } catch {
          // leave the code blank and fall back to the generic message
        }
        throw new Error(rejectionMessage(code));
      }
      if (res.status === "TRY_AGAIN_LATER") {
        throw new Error("RPC asked to try again later; the transaction was not accepted. Retry signing/submitting.");
      }
      // PENDING or DUPLICATE: the hash is real, finality is not yet known.
      return { hash: res.hash };
    },

    async poll(hash: string) {
      const { sdk, rpc } = await server();
      const attempts = opts.pollAttempts ?? 30;
      const delay = opts.pollDelayMs ?? 2000;
      for (let i = 0; i < attempts; i++) {
        const res = await rpc.getTransaction(hash);
        if (res.status === sdk.rpc.Api.GetTransactionStatus.SUCCESS) {
          return {
            status: "confirmed" as const,
            returnValue: nativeToString(
              res.returnValue ? sdk.scValToNative(res.returnValue) : undefined,
            ),
          };
        }
        if (res.status === sdk.rpc.Api.GetTransactionStatus.FAILED) {
          return {
            status: "failed" as const,
            error: "The network ran it and it failed, so only the small network fee was spent. Open the transaction above to see why before you try again.",
          };
        }
        if (i < attempts - 1) await sleep(delay);
      }
      return { status: "pending" as const };
    },
  };
}

/** Plain words for a transaction the network refused before running it. Nothing changed on chain. */
export function rejectionMessage(code: string): string {
  switch (code.replace(/_/g, "").toLowerCase()) {
    case "txtoolate":
      return "The transaction expired before it was signed. Nothing changed. Try again and sign within 10 minutes.";
    case "txbadseq":
      return "Another transaction from this account went through first. Nothing changed. Try again.";
    case "txinsufficientbalance":
    case "txinsufficientfee":
      return "This account does not have enough XLM for the network fee. Nothing changed.";
    case "txbadauth":
      return "The wallet signature did not match this account. Nothing changed. Check the connected account and try again.";
    default:
      return `The network refused the transaction${code ? ` (${code})` : ""}. Nothing changed.`;
  }
}
