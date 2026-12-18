import { OAUTH_CORS, oauthJson, originOf } from "@/lib/oauth";
export const dynamic = "force-dynamic";
export function GET(req: Request) {
  const o = originOf(req);
  return oauthJson({ resource: `${o}/mcp/read`, authorization_servers: [`${o}/read`], bearer_methods_supported: ["header"], scopes_supported: ["read"], resource_name: "Bridle (read-only)" });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS });
