import { Keypair } from "@stellar/stellar-sdk";
import { getClaimLink, LINKS_CONTRACT, LinkToolError, linkPublicKey, listClaimLinks, type LinksDeps } from "./links.js";

export type BridleLinksOptions = {
  /** The claim-links contract. Defaults to Bridle's testnet links contract. */
  contract?: string;
  /** The rules contract, which held links made before the links contract. Defaults to bridle.testnet. */
  rulesContract?: string;
  /** NEAR RPC endpoint. Defaults to the public testnet RPC. */
  rpc?: string;
  /** Stellar Horizon endpoint, for Stellar claim links. Defaults to Stellar testnet. */
  horizon?: string;
  /** Replace the network layer, for tests. */
  deps?: LinksDeps;
};

/**
 * Read claim links on NEAR and Stellar: what happened to one, and every link an account made. Read-only by design:
 * a link pays whoever opens it, outside any rule, so there is no way to make or cancel one here.
 */
export class BridleLinks {
  readonly deps: LinksDeps;

  constructor(opts: BridleLinksOptions = {}) {
    const rpc = opts.rpc ?? "https://test.rpc.fastnear.com";
    this.deps = opts.deps ?? {
      linksContract: opts.contract ?? LINKS_CONTRACT,
      rulesContract: opts.rulesContract ?? "bridle.testnet",
      horizon: opts.horizon ?? "https://horizon-testnet.stellar.org",
      stellarPublicKey: (secret) => Keypair.fromSecret(secret).publicKey(),
      viewOn: async <T>(account: string, method: string, args: Record<string, unknown> = {}) => {
        const res = await fetch(rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0", id: "bridle-sdk", method: "query",
            params: { request_type: "call_function", finality: "optimistic", account_id: account, method_name: method, args_base64: Buffer.from(JSON.stringify(args)).toString("base64") },
          }),
        });
        if (!res.ok) throw new Error(`NEAR RPC returned ${res.status}`);
        const body: any = await res.json();
        if (body.error) throw new Error(typeof body.error.data === "string" ? body.error.data : JSON.stringify(body.error));
        if (body.result?.error) throw new Error(String(body.result.error));
        return JSON.parse(Buffer.from(body.result.result).toString("utf8")) as T;
      },
    };
  }

  /** What happened to a link, from the link, its secret or its public key. Only the public key is looked up. */
  get(link: string) {
    return getClaimLink(this.deps, { link });
  }

  /** The links `sender` (a NEAR account or a Stellar address) has made, newest first, with what happened to each. */
  listBy(sender: string, limit?: number) {
    return listClaimLinks(this.deps, { sender, limit });
  }
}

export { linkPublicKey, LinkToolError };
