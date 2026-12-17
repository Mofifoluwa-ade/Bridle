import { NextResponse } from "next/server";
import { insightConfigured, passphraseCheck } from "@/lib/insight/store";
import { noteRequest } from "@/lib/admin/notes";
import { addNote, listNotes, noteStoreConfigured, removeNote } from "@/lib/admin/noteStore";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/** Owner lists ("Recent changes", "Still to do"): list, add or remove, behind the owner passphrase. */
export async function POST(req: Request) {
  if (!insightConfigured() || !noteStoreConfigured()) return NextResponse.json({ error: "Lists are not configured." }, { status: 503 });
  if (tooMany(clientIp(req), 30)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { token?: unknown } | null;
  if (!b || typeof b.token !== "string" || !b.token || b.token.length > 200) return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const check = await passphraseCheck(b.token);
  if (check === "error") return NextResponse.json({ error: "Could not check the passphrase. Try again shortly." }, { status: 502 });
  if (check === "wrong") return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const r = noteRequest(b);
  if (!r) return NextResponse.json({ error: "Give a title (up to 120 characters) and a detail (up to 600)." }, { status: 400 });
  try {
    if (r.action === "add") await addNote(r.note);
    if (r.action === "remove") await removeNote(r.id);
    return NextResponse.json({ notes: await listNotes() }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Could not reach storage. Try again." }, { status: 502 });
  }
}
