/**
 * The owner page's two lists, "Recent changes" and "Still to do". They live in Supabase
 * (supabase/admin_notes.sql), so they change without a redeploy: from the owner page, or straight
 * in the table. This file only checks what is sent.
 */
export type NoteKind = "recent" | "todo";
export type Note = { id: number; kind: NoteKind; title: string; detail: string; createdAt: string };
export type NewNote = Pick<Note, "kind" | "title" | "detail">;

const MAX_TITLE = 120;
const MAX_DETAIL = 600;

export function cleanNote(b: unknown): NewNote | null {
  const n = (b ?? {}) as { kind?: unknown; title?: unknown; detail?: unknown };
  if (n.kind !== "recent" && n.kind !== "todo") return null;
  if (typeof n.title !== "string") return null;
  const title = n.title.trim();
  const detail = typeof n.detail === "string" ? n.detail.trim() : "";
  if (!title || title.length > MAX_TITLE || detail.length > MAX_DETAIL) return null;
  return { kind: n.kind, title, detail };
}

export type NoteRequest = { action: "list" } | { action: "add"; note: NewNote } | { action: "remove"; id: number };

export function noteRequest(b: unknown): NoteRequest | null {
  const r = (b ?? {}) as { action?: unknown; id?: unknown };
  if (r.action === "list") return { action: "list" };
  if (r.action === "add") {
    const note = cleanNote(b);
    return note ? { action: "add", note } : null;
  }
  if (r.action === "remove") return Number.isSafeInteger(r.id) && (r.id as number) > 0 ? { action: "remove", id: r.id as number } : null;
  return null;
}
