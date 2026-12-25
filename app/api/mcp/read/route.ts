import { after } from "next/server";
import { trackServer } from "@/lib/track";
import { logMcpCalls } from "@/lib/mcpCallerLog";
// The read-only Bridle address (https://<host>/mcp/read). Same OAuth dance as /mcp, but the approved token
// names an account and holds no key, and only lookup tools are served.
import { methodNotAllowed, preflight, rpcError, json } from "@/lib/hostedMcp";
import { serveRead } from "@/lib/hostedMcpRead";
import { accountFromReadBearer, originOf } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const origin = originOf(req);
  const r = accountFromReadBearer(req.headers.get("authorization"));
  if ("error" in r) {
    if (r.error === "unconfigured") return json(rpcError(null, -32002, "Sign-in is not configured on this server."), 503);
    const res = json(rpcError(null, -32001, r.error === "missing" ? "Sign in with Bridle to use this connector." : "Your Bridle sign-in has expired or is not valid."), 401);
    const params = [`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/read"`];
    if (r.error !== "missing") params.push(`error="invalid_token"`);
    res.headers.set("www-authenticate", `Bearer ${params.join(", ")}`);
    return res;
  }
  let body: unknown;
  const res = await serveRead(req, r.account, (b) => {
    body = b;
  });
  after(async () => {
    await trackServer("mcp_call");
    await logMcpCalls("/mcp/read", r.account, body);
  });
  return res;
}

export const GET = methodNotAllowed;
export const OPTIONS = preflight;
