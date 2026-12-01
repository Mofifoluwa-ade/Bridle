import assert from "node:assert/strict";
import { JOBS } from "../lib/jobs.ts";

const ids = new Set<string>();
for (const j of JOBS) {
  assert.ok(!ids.has(j.id), `duplicate id ${j.id}`);
  ids.add(j.id);
  const perTx = Number(j.perTx), daily = Number(j.daily), threshold = Number(j.threshold);
  assert.ok(perTx > 0 && daily >= perTx, `${j.id}: daily must cover one payment`);
  assert.ok(threshold >= 0 && threshold <= perTx, `${j.id}: threshold cannot exceed the per-payment cap`);
  const w = Number(j.windowMin) * 60;
  assert.ok(w >= 60 && w <= 86400, `${j.id}: review window out of range`);
  const d = Number(j.days);
  assert.ok(Number.isInteger(d) && d >= 1 && d <= 30, `${j.id}: days out of range`);
  assert.ok(Number.isInteger(j.recipients) && j.recipients >= 1 && j.recipients <= 10, `${j.id}: recipients`);
}
console.log("job presets are all valid");
