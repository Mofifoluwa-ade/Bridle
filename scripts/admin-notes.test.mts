import assert from "node:assert/strict";
import { cleanNote, noteRequest } from "../lib/admin/notes.ts";

// A note is a kind, a title and an optional detail, trimmed and bounded.
assert.deepEqual(cleanNote({ kind: "todo", title: "  Test passkeys  ", detail: " On a phone. " }), { kind: "todo", title: "Test passkeys", detail: "On a phone." });
assert.deepEqual(cleanNote({ kind: "recent", title: "Shipped" }), { kind: "recent", title: "Shipped", detail: "" });
assert.equal(cleanNote({ kind: "other", title: "x" }), null, "only recent or todo");
assert.equal(cleanNote({ kind: "todo", title: "   " }), null, "a title is needed");
assert.equal(cleanNote({ kind: "todo", title: "x".repeat(121) }), null, "title up to 120");
assert.equal(cleanNote({ kind: "todo", title: "x", detail: "y".repeat(601) }), null, "detail up to 600");
assert.equal(cleanNote({ kind: "todo", title: 5 }), null);
assert.equal(cleanNote(null), null);

// What a request asks for.
assert.deepEqual(noteRequest({ action: "list" }), { action: "list" });
assert.deepEqual(noteRequest({ action: "add", kind: "todo", title: "A" }), { action: "add", note: { kind: "todo", title: "A", detail: "" } });
assert.deepEqual(noteRequest({ action: "remove", id: 7 }), { action: "remove", id: 7 });
assert.equal(noteRequest({ action: "remove", id: "7; drop table" }), null);
assert.equal(noteRequest({ action: "remove", id: -1 }), null);
assert.equal(noteRequest({ action: "add", kind: "todo", title: "" }), null);
assert.equal(noteRequest({ action: "nuke" }), null);

console.log("admin notes: ok");
