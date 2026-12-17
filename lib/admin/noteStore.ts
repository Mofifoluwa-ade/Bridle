/** The owner page's lists over Supabase's REST API with the server-only service key. See supabase/admin_notes.sql. */
import type { NewNote, Note, NoteKind } from "./notes";

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;
export const noteStoreConfigured = () => Boolean(URL_() && KEY());

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${URL_()}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return res;
}

type Raw = { id: number; kind: NoteKind; title: string; detail: string; created_at: string };
const fromRaw = (r: Raw): Note => ({ id: Number(r.id), kind: r.kind, title: r.title, detail: r.detail, createdAt: r.created_at });

/** Both lists, newest first. */
export async function listNotes(): Promise<Note[]> {
  const res = await rest("bridle_admin_notes?select=id,kind,title,detail,created_at&order=created_at.desc&limit=500");
  return ((await res.json()) as Raw[]).map(fromRaw);
}

export async function addNote(n: NewNote): Promise<Note> {
  const res = await rest("bridle_admin_notes?select=id,kind,title,detail,created_at", {
    method: "POST",
    headers: { prefer: "return=representation" },
    body: JSON.stringify(n),
  });
  return fromRaw(((await res.json()) as Raw[])[0]);
}

export async function removeNote(id: number): Promise<void> {
  await rest(`bridle_admin_notes?id=eq.${id}`, { method: "DELETE" });
}
