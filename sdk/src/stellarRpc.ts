// Soroban RPC for the Stellar agent tools. Same file in mcp/src and sdk/src (keep them identical).
import { Account, Address, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, BASE_FEE } from "@stellar/stellar-sdk";
import { ruleFromNative, stellarErrorName, STELLAR_TESTNET, type StellarDeps } from "./stellar.js";

/** Funded-or-not, any valid account works as the source of a read-only simulation. */
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export interface StellarSettings {
  rpc?: string;
  passphrase?: string;
  contract?: string;
  /** The agent's secret seed (S...). Without it the tools only read and dry-run. */
  secret?: string | null;
}

export function makeStellarDeps(s: StellarSettings = {}): StellarDeps {
  const server = new rpc.Server(s.rpc ?? STELLAR_TESTNET.rpc);
  const passphrase = s.passphrase ?? STELLAR_TESTNET.passphrase;
  const contractId = s.contract ?? STELLAR_TESTNET.contract;
  const contract = new Contract(contractId);
  const kp = s.secret ? Keypair.fromSecret(s.secret) : null;

  async function simulate(method: string, args: ReturnType<typeof nativeToScVal>[]) {
    const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("Simulation returned no result");
    return scValToNative(sim.result.retval);
  }

  return {
    contract: contractId,
    agent: kp ? kp.publicKey() : null,
    explorerTx: STELLAR_TESTNET.explorerTx,
    read: async (id) => {
      try {
        return ruleFromNative(id, await simulate("get_mandate", [nativeToScVal(id, { type: "u64" })]));
      } catch (e) {
        if (stellarErrorName(e instanceof Error ? e.message : String(e)) === "MandateNotFound") return null;
        throw e;
      }
    },
    // Contract version 1 has no pause: treat a missing method as not paused.
    paused: async () => {
      try {
        return (await simulate("is_paused", [])) === true;
      } catch {
        return false;
      }
    },
    nowSeconds: async () => Math.floor(Date.now() / 1000),
    pay: kp
      ? async ({ ruleId, payee, amount }) => {
          const source = await server.getAccount(kp.publicKey());
          const built = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
            .addOperation(
              contract.call(
                "propose_payment",
                nativeToScVal(ruleId, { type: "u64" }),
                new Address(payee).toScVal(),
                nativeToScVal(amount, { type: "i128" }),
              ),
            )
            .setTimeout(120)
            .build();
          const tx = await server.prepareTransaction(built);
          tx.sign(kp);
          const sent = await server.sendTransaction(tx);
          if (sent.status === "ERROR") throw new Error("The network refused the transaction.");
          for (let i = 0; i < 30; i++) {
            const r = await server.getTransaction(sent.hash);
            if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
            if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`Transaction ${sent.hash} failed on-chain.`);
            await new Promise((res) => setTimeout(res, 2000));
          }
          throw new Error(`Transaction ${sent.hash} was sent but is not final yet. Check it before retrying.`);
        }
      : undefined,
  };
}
