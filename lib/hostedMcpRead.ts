// The read-only Bridle connector (https://<host>/mcp/read). Built on the same tool code as /mcp, but it
// serves only lookups, and its sign-in gives it an account name and no key, so it cannot sign anything.
import * as t from "@/lib/agentmcp/tools";
import { chainTimeNs, view } from "@/lib/agentmcp/rpc";
import type { Config } from "@/lib/agentmcp/config";
import type { Mandate } from "@/lib/agentmcp/types";
import { CORS_HEADERS, TOOLS, callTool, json, rpcError } from "@/lib/hostedMcp";
import { READ_INSTRUCTIONS, isReadTool, readOnlyTools, rulesFor } from "@/lib/mcpRead";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const READ_TOOLS = readOnlyTools(TOOLS);

function readDeps(): t.Deps {
  // No agent account and no key: nothing here can sign. propose is never reachable, and fails if it were.
  const cfg: Config = {
    contractId: (process.env.NEXT_PUBLIC_BRIDLE_CONTRACT ?? "bridle.testnet").trim(),
    rpc: (process.env.NEXT_PUBLIC_NEAR_RPC ?? "https://test.rpc.fastnear.com").trim(),
    explorer: (process.env.NEXT_PUBLIC_EXPLORER ?? "https://testnet.nearblocks.io").trim(),
    agentAccount: null,
    agentKey: null,
  };
  return {
    cfg,
    view: (method, args) => view(cfg, method, args),
    now: () => chainTimeNs(cfg),
    propose: async () => {
      throw new t.ToolError("This connector is read-only.");
    },
  };
}

// Shared rule summaries are written for the paying agent; say the same thing in reader's terms here.
const forReaders = (s: string) => s.replace("is revoked. Nothing can be proposed.", "is revoked, so it allows no more payments.");
const text = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text", text: e instanceof t.ToolError ? e.message : t.explain(e) }] });

async function listRules(d: t.Deps, account: string) {
  if (/^G[A-Z2-7]{55}$/.test(account))
    return { summary: "This connector lists rules on NEAR only. For this Stellar account, list_claim_links shows its claim links.", rules: [] };
  const all = await d.view<Mandate[]>("list_mandates_for", { account_id: account, from: 0, limit: 100 });
  const mine = rulesFor(all, account);
  const rules = await Promise.all(
    mine.map(async (m) => {
      const x = (await t.getMandate(d, { mandate_id: m.id })) as { state: string; summary: string };
      const role = m.owner === account ? (m.agent === account ? "owner and agent" : "owner") : "agent";
      return { mandate_id: m.id, role, state: x.state, summary: forReaders(x.summary) };
    }),
  );
  return { summary: rules.length ? `${rules.length} rule${rules.length === 1 ? "" : "s"} for ${account}.` : `No rules for ${account}.`, rules };
}

export async function handleRead(msg: any, account: string, origin: string): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
  const isNote = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "bridle-read", version: "0.1.0" }, instructions: READ_INSTRUCTIONS } };
    }
    case "ping": return { jsonrpc: "2.0", id: msg.id, result: {} };
    case "tools/list": return { jsonrpc: "2.0", id: msg.id, result: { tools: READ_TOOLS } };
    case "tools/call": {
      const name = msg.params?.name;
      if (!isReadTool(name)) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
      const d = readDeps();
      const a = msg.params?.arguments ?? {};
      if (name === "list_mandates") {
        try {
          return { jsonrpc: "2.0", id: msg.id, result: text(await listRules(d, typeof a.account_id === "string" && a.account_id ? a.account_id : account)) };
        } catch (e) {
          return { jsonrpc: "2.0", id: msg.id, result: fail(e) };
        }
      }
      const out = (await callTool(d, name, a, origin)) as { content?: { type: string; text: string }[] } | null;
      if (out?.content) out.content = out.content.map((c) => ({ ...c, text: forReaders(c.text) }));
      return out ? { jsonrpc: "2.0", id: msg.id, result: out } : rpcError(msg.id, -32602, `Unknown tool: ${name}`);
    }
    default:
      if (isNote || msg.method.startsWith("notifications/")) return null;
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function serveRead(
  req: Request,
  account: string,
  onBody?: (body: unknown) => void,
): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, "Parse error"), 400);
  }
  onBody?.(body);
  const origin = new URL(req.url).origin;
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRead(m, account, origin)))).filter((x) => x !== null);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  const out = await handleRead(body, account, origin);
  return out === null ? new Response(null, { status: 202, headers: CORS_HEADERS }) : json(out);
}
