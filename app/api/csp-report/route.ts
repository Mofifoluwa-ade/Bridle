import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** Receives Content-Security-Policy violation reports (the policy is enforced) and writes one log line each. */
export async function POST(req: Request) {
  try {
    const text = (await req.text()).slice(0, 4000);
    const body = JSON.parse(text);
    const r = body["csp-report"] ?? body;
    console.warn(
      "csp-violation",
      JSON.stringify({
        directive: r["violated-directive"] ?? r["effectiveDirective"],
        blocked: r["blocked-uri"] ?? r["blockedURL"],
        page: r["document-uri"] ?? r["documentURL"],
        source: r["source-file"] ?? r["sourceFile"],
      }),
    );
  } catch {
    // malformed report: ignore
  }
  return new NextResponse(null, { status: 204 });
}
