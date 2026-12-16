// Rebuilds the history of every claim link made on the old rules contract and writes it as
// batches for `import_links` on the links contract. Read-only: it signs nothing.
//
//   node --experimental-strip-types links/scripts/import-history.mts [old-contract] [out-dir]
//
// Defaults: bridle.testnet, links/history. Then run the printed `near` commands (signed
// by the links contract account). Re-running later is safe: an imported record is updated in
// place, so links still open now can be imported again once they close. Finish with close_import.
//
// Where the facts come from: nearblocks lists the old contract's link transactions and gives each
// one's signing key, arguments and logs; the NEAR RPC gives what the old contract still holds. Claims are signed by the link's own key, which is how
// a claim is matched to its link. The old contract's events give fees and amounts.

import { mkdirSync, writeFileSync } from "node:fs";

const OLD = process.argv[2] ?? "bridle.testnet";
const OUT = process.argv[3] ?? new URL("../history/", import.meta.url).pathname;
const LINKS = "links.bridle.testnet";
const NEARBLOCKS = "https://api-testnet.nearblocks.io/v3";
const NEARBLOCKS_V1 = "https://api-testnet.nearblocks.io/v1";
const RPC = process.env.NEAR_RPC ?? "https://rpc.testnet.near.org";
const TTL_NS = 2n * 24n * 3600n * 1_000_000_000n;
const OVERHEAD = 10_000_000_000_000_000_000_000n; // 0.01 NEAR, the old contract's CLAIM_OVERHEAD
const BATCH = 50;
const METHODS = new Set(["create_linkdrop", "claim", "create_account_and_claim", "cancel_claim", "resolve_stuck_claim"]);

type State = "Open" | "Claiming" | "Cancelling" | "Claimed" | "Cancelled" | "Failed";
type Rec = {
  key: string;
  sender: string;
  amount: string;
  fee: string;
  state: State;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  claimed_by: string | null;
  source: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, init?: RequestInit): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, init).catch((e) => ({ ok: false, status: 0, statusText: String(e) }) as Response);
    if (res.ok) return res.json();
    if (i >= 5) throw new Error(`${url}: ${res.status} ${res.statusText}`);
    await sleep(3000 * (i + 1)); // nearblocks rate limits; back off and retry
  }
}

async function rpc(method: string, params: unknown): Promise<any> {
  const body = await getJson(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "import", method, params }),
  });
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

// One list per link method (the v1 list endpoint filters by method; the account's other
// transactions are rules activity and would take thousands of pages). The signer comes from
// the v3 transaction endpoint, which the RPC needs to look a transaction up.
async function listTxns(): Promise<{ transaction_hash: string; block_timestamp: string }[]> {
  const out: { transaction_hash: string; block_timestamp: string }[] = [];
  for (const method of METHODS) {
    let cursor: string | undefined;
    for (;;) {
      const page = await getJson(`${NEARBLOCKS_V1}/account/${OLD}/txns?method=${method}&per_page=100${cursor ? `&cursor=${cursor}` : ""}`);
      for (const t of page.txns ?? []) {
        if (t.receiver_account_id !== OLD || t.receipt_outcome?.status === false) continue;
        out.push({ transaction_hash: t.transaction_hash, block_timestamp: String(t.block_timestamp) });
      }
      cursor = page.cursor;
      if (!cursor || !(page.txns ?? []).length) break;
      await sleep(1500);
    }
    process.stderr.write(`listed ${method}: ${out.length} so far\n`);
  }
  return out;
}

type Tx = { method: string; args: any; deposit: bigint; signer: string; publicKey: string; logs: string[] };

// The whole receipt tree of a transaction from nearblocks: arguments, the key that signed it and
// every log. (The public RPC drops transactions after a few days; nearblocks keeps them.)
async function txDetail(hash: string): Promise<Tx | null> {
  const body = await getJson(`${NEARBLOCKS}/txns/${hash}/receipts`);
  const root = body.data;
  const call = root?.actions?.find((a: any) => METHODS.has(a.method));
  if (!call) return null;
  const logs: string[] = [];
  const walk = (r: any) => {
    logs.push(...(r.outcome?.logs ?? []));
    for (const c of r.receipts ?? []) walk(c);
  };
  walk(root);
  return {
    method: call.method,
    args: call.args?.args_json ?? (call.args?.args_base64 ? JSON.parse(Buffer.from(call.args.args_base64, "base64").toString("utf8")) : {}),
    deposit: BigInt(call.args?.deposit ?? "0"),
    signer: root.predecessor_account_id,
    publicKey: root.public_key,
    logs,
  };
}

function events(logs: string[]): { event: string; data: any }[] {
  const out: { event: string; data: any }[] = [];
  for (const line of logs) {
    if (!line.startsWith("EVENT_JSON:")) continue;
    try {
      const e = JSON.parse(line.slice("EVENT_JSON:".length));
      out.push({ event: e.event, data: Array.isArray(e.data) ? e.data[0] : e.data });
    } catch {
      // not one of ours
    }
  }
  return out;
}

const decode = (b64: string) => JSON.parse(Buffer.from(b64, "base64").toString("utf8"));

async function main() {
  const txns = (await listTxns()).sort((a, b) => (BigInt(a.block_timestamp) < BigInt(b.block_timestamp) ? -1 : 1));
  console.error(`${txns.length} link transactions on ${OLD}`);

  const links = new Map<string, Rec>();
  const lastTarget = new Map<string, string>(); // key -> account the latest claim attempt paid
  const unmatched: string[] = [];

  for (const t of txns) {
    const ts = BigInt(t.block_timestamp);
    const tx = await txDetail(t.transaction_hash);
    await sleep(11_000); // nearblocks' free tier allows about 6 calls a minute
    if (!tx) continue;
    const call = { method_name: tx.method, deposit: tx.deposit.toString() };
    const args = tx.args;
    const evs = events(tx.logs);
    const has = (name: string) => evs.find((e) => e.event === name);

    switch (call.method_name) {
      case "create_linkdrop": {
        const key = String(args.public_key);
        const created = has("claim_link_created");
        const failed = has("claim_link_failed");
        if (!created && !failed) {
          unmatched.push(`${t.transaction_hash} create_linkdrop: no created or failed event`);
          break;
        }
        const deposit = BigInt(call.deposit);
        const fee = created ? BigInt(created.data.fee ?? "0") : 0n;
        links.set(key, {
          key,
          sender: tx.signer,
          amount: (deposit - fee - OVERHEAD).toString(),
          fee: fee.toString(),
          state: failed ? "Failed" : "Open",
          created_at: ts.toString(),
          expires_at: (ts + TTL_NS).toString(),
          closed_at: failed ? ts.toString() : null,
          claimed_by: null,
          source: OLD,
        });
        break;
      }
      case "claim":
      case "create_account_and_claim": {
        const key = String(tx.publicKey);
        const to = String(args.account_id ?? args.new_account_id);
        lastTarget.set(key, to);
        const rec = links.get(key);
        const claimed = has("claim_link_claimed");
        if (!rec) {
          if (claimed) unmatched.push(`${t.transaction_hash} claim by ${key}: link not found`);
          break;
        }
        if (claimed) Object.assign(rec, { state: "Claimed", closed_at: ts.toString(), claimed_by: to });
        else if (has("claim_link_restored")) rec.state = "Open";
        break;
      }
      case "resolve_stuck_claim": {
        const key = String(args.public_key);
        const rec = links.get(key);
        if (!rec) break;
        if (has("claim_link_claimed")) Object.assign(rec, { state: "Claimed", closed_at: ts.toString(), claimed_by: lastTarget.get(key) ?? null });
        else if (has("claim_link_restored")) rec.state = "Open";
        break;
      }
      case "cancel_claim": {
        const key = String(args.public_key);
        const rec = links.get(key);
        if (rec && has("claim_link_cancelled")) Object.assign(rec, { state: "Cancelled", closed_at: ts.toString() });
        break;
      }
    }
  }

  // What the old contract still holds wins over what the logs suggest (a payout or refund that
  // is still in flight, or a link reopened by a path the logs above did not show).
  for (const rec of links.values()) {
    if (rec.state === "Claimed" || rec.state === "Cancelled" || rec.state === "Failed") continue;
    const res = await rpc("query", {
      request_type: "call_function",
      finality: "final",
      account_id: OLD,
      method_name: "get_claim",
      args_base64: Buffer.from(JSON.stringify({ key: rec.key })).toString("base64"),
    });
    const live = JSON.parse(Buffer.from(res.result).toString("utf8"));
    if (live) {
      rec.state = live.state as State;
      rec.amount = live.amount;
      rec.expires_at = live.expires_at;
    } else {
      unmatched.push(`${rec.key}: gone from ${OLD} but no closing event found; left as ${rec.state}`);
    }
  }

  const all = [...links.values()].sort((a, b) => (BigInt(a.created_at) < BigInt(b.created_at) ? -1 : 1));
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${OLD.replace(/\./g, "-")}.json`, JSON.stringify(all, null, 2));
  const files: string[] = [];
  for (let i = 0; i < all.length; i += BATCH) {
    const file = `${OUT}/${OLD.replace(/\./g, "-")}-batch-${String(i / BATCH + 1).padStart(2, "0")}.json`;
    writeFileSync(file, JSON.stringify({ links: all.slice(i, i + BATCH) }));
    files.push(file);
  }

  const count = (s: State) => all.filter((r) => r.state === s).length;
  console.log(`\n${all.length} links: ${count("Claimed")} claimed, ${count("Cancelled")} cancelled, ${count("Open")} open, ${count("Failed")} failed, ${count("Claiming") + count("Cancelling")} in flight`);
  if (unmatched.length) console.log(`\nCheck by hand:\n  ${unmatched.join("\n  ")}`);
  console.log(`\nWritten to ${OUT}. Import with:\n`);
  for (const f of files) {
    console.log(`near contract call-function as-transaction ${LINKS} import_links file-args ${f} prepaid-gas '300 Tgas' attached-deposit '0 NEAR' sign-as ${LINKS} network-config testnet sign-with-keychain send`);
  }
  console.log(`\nRe-run this once the open links on ${OLD} have closed, import again, then lock it:`);
  console.log(`near contract call-function as-transaction ${LINKS} close_import json-args '{}' prepaid-gas '30 Tgas' attached-deposit '0 NEAR' sign-as ${LINKS} network-config testnet sign-with-keychain send`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
