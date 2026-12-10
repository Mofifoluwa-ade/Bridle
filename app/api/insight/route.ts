import { NextResponse } from "next/server";
import { accountExists, forgetVisitor, insightConfigured, recordAccount, recordVisit } from "@/lib/insight/store";
import { parseInsightBody, validVid } from "@/lib/insight/shared";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

const none = () => new NextResponse(null, { status: 204 });
const optedOut = (req: Request) => req.headers.get("dnt") === "1" || req.headers.get("sec-gpc") === "1";

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > 2000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Records a visit or a wallet account for a visitor who allowed it. Quiet by design: it never says why it skipped. */
export async function POST(req: Request) {
  if (!insightConfigured()) return none();
  if (tooMany(clientIp(req), 30)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const raw = await readJson(req);
  // A browser signal is honoured unless the visitor explicitly chose "Allow anyway" in the notice.
  const overridden = typeof raw === "object" && raw !== null && (raw as { override?: unknown }).override === true;
  if (optedOut(req) && !overridden) return none();
  const body = parseInsightBody(raw);
  if (!body) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  try {
    if (body.kind === "visit") {
      await recordVisit(body.vid, body.attr);
    } else if (await accountExists(body.account)) {
      await recordAccount(body.account, body.vid, body.kind === "connect");
    }
  } catch {
    return NextResponse.json({ error: "Could not save." }, { status: 502 });
  }
  return none();
}

/** "Forget me": removes this browser's record and any account first seen in it. */
export async function DELETE(req: Request) {
  if (!insightConfigured()) return none();
  if (tooMany(clientIp(req), 10)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const b = (await readJson(req)) as { vid?: unknown } | null;
  if (!b || !validVid(b.vid)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  try {
    await forgetVisitor(b.vid);
  } catch {
    return NextResponse.json({ error: "Could not delete." }, { status: 502 });
  }
  return none();
}
