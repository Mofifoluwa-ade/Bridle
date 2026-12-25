/**
 * Who is calling the hosted MCP endpoints, in plain terms.
 *
 * One row per JSON-RPC message on /mcp and /mcp/read: the method, the tool
 * name for tools/call, the client name and version the client sent in its
 * initialize params, the endpoint, and a short hash of the account. No IP
 * address, no token, no arguments, no account name in the clear.
 *
 * Rows go to Supabase through the service-role key and are read back only
 * on the owner admin page. See supabase/mcp_calls.sql. Logging never
 * throws and never blocks a reply: callers fire it after the response.
 */
import { createHash } from "node:crypto";

export type McpEndpoint = "/mcp" | "/mcp/read";

export type McpCallRow = {
  endpoint: McpEndpoint;
  method: string;
  tool: string | null;
  client_name: string | null;
  client_version: string | null;
  caller_hash: string;
};

export type McpSummary = {
  days: number;
  total: number;
  tool_calls: number;
  handshakes: number;
  distinct_callers: number;
  clients: { name: string; version: string | null; n: number; callers: number; last_seen: string }[];
  tools: { tool: string; n: number }[];
  endpoints: { endpoint: string; n: number }[];
  recent: {
    at: string;
    endpoint: string;
    method: string;
    tool: string | null;
    client_name: string | null;
    client_version: string | null;
    caller_hash: string;
  }[];
};

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

export const mcpLogConfigured = () => Boolean(URL_() && KEY());

/** Short, stable stand-in for an account. Counts distinct callers without naming them. */
export function callerHash(account: string): string {
  return createHash("sha256").update(`bridle-mcp:${account}`).digest("hex").slice(0, 16);
}

function clean(v: unknown, max = 80): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return s || null;
}

/**
 * Pull the loggable facts out of one JSON-RPC body (single message or batch).
 * Anything that is not a message with a string method is skipped. Tool
 * arguments and every other param are dropped on purpose.
 */
export function mcpCallRows(endpoint: McpEndpoint, account: string, body: unknown): McpCallRow[] {
  const msgs = Array.isArray(body) ? body.slice(0, 20) : [body];
  const hash = callerHash(account);
  const rows: McpCallRow[] = [];
  for (const m of msgs) {
    if (!m || typeof m !== "object") continue;
    const msg = m as { method?: unknown; params?: Record<string, unknown> };
    const method = clean(msg.method, 64);
    if (!method) continue;
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};
    const info =
      method === "initialize" && params.clientInfo && typeof params.clientInfo === "object"
        ? (params.clientInfo as Record<string, unknown>)
        : {};
    rows.push({
      endpoint,
      method,
      tool: method === "tools/call" ? clean(params.name, 64) : null,
      client_name: clean(info.name),
      client_version: clean(info.version, 32),
      caller_hash: hash,
    });
  }
  return rows;
}

async function rpc<T = unknown>(fn: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${URL_()}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** Server: log one MCP request body. Never throws. */
export async function logMcpCalls(endpoint: McpEndpoint, account: string, body: unknown): Promise<void> {
  if (!mcpLogConfigured()) return;
  try {
    const rows = mcpCallRows(endpoint, account, body);
    if (rows.length) await rpc("bridle_mcp_log", { p_rows: rows });
  } catch {}
}

/** Owner read, behind the passphrase check in the route. */
export async function fetchMcpSummary(days = 30): Promise<McpSummary> {
  const s = await rpc<McpSummary>("bridle_mcp_summary", { p_days: days });
  return {
    days: Number(s?.days ?? days),
    total: Number(s?.total ?? 0),
    tool_calls: Number(s?.tool_calls ?? 0),
    handshakes: Number(s?.handshakes ?? 0),
    distinct_callers: Number(s?.distinct_callers ?? 0),
    clients: Array.isArray(s?.clients) ? s.clients : [],
    tools: Array.isArray(s?.tools) ? s.tools : [],
    endpoints: Array.isArray(s?.endpoints) ? s.endpoints : [],
    recent: Array.isArray(s?.recent) ? s.recent : [],
  };
}
