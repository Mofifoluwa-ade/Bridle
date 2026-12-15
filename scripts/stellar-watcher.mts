#!/usr/bin/env node
/**
 * Bridle Stellar Watcher.
 *
 * Polls Soroban RPC getEvents for the bridle_policy contract (mandate
 * created / payment made / payment approved / mandate revoked) and
 * dispatches alerts through the same notifier as the NEAR watcher
 * (Telegram / Discord / webhook, console fallback).
 *
 * Usage:
 *   node --experimental-strip-types scripts/stellar-watcher.mts          # runs forever
 *   node --experimental-strip-types scripts/stellar-watcher.mts --once   # checks once and exits
 *
 * Env: NEXT_PUBLIC_STELLAR_RPC, NEXT_PUBLIC_STELLAR_POLICY_CONTRACT,
 * BRIDLE_APP_URL, STELLAR_WATCHER_POLL_MS, STELLAR_WATCHER_LOOKBACK_LEDGERS.
 * State (cursor + seen event ids) persists in .stellar-watcher-state.json.
 * Testnet only. This watcher only reads; it never signs or submits.
 */

import fs from "node:fs";
import path from "node:path";
import { STELLAR } from "../lib/stellar/config.ts";
import { pollStellarEvents, type StellarPollState } from "../lib/stellar/events.ts";
import { dispatchAlert, wasDelivered } from "../lib/alerts/notifier.ts";

const RPC_URL = process.env.NEXT_PUBLIC_STELLAR_RPC?.trim() || STELLAR.rpc;
const CONTRACT_ID = process.env.NEXT_PUBLIC_STELLAR_POLICY_CONTRACT?.trim() || STELLAR.policyContract;
const BASE_APP_URL = (process.env.BRIDLE_APP_URL || "https://usebridle.xyz").replace(/\/+$/, "");
const POLL_INTERVAL_MS = Number(process.env.STELLAR_WATCHER_POLL_MS || 15000);
const LOOKBACK = Number(process.env.STELLAR_WATCHER_LOOKBACK_LEDGERS || 5000);
const STATE_FILE = path.join(process.cwd(), ".stellar-watcher-state.json");
const MAX_SEEN = 2000;

function loadState(): StellarPollState {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {}
  return { cursor: null, seenIds: [] };
}

function saveState(state: StellarPollState) {
  try {
    fs.writeFileSync(
      STATE_FILE,
      JSON.stringify({ cursor: state.cursor, seenIds: state.seenIds.slice(-MAX_SEEN) }, null, 2),
      "utf8",
    );
  } catch (e) {
    console.error("[Stellar Watcher] Could not write state file:", e);
  }
}

async function latestLedger(): Promise<number> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "bridle-stellar-watcher", method: "getLatestLedger" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Stellar RPC HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(JSON.stringify(body.error));
  return body.result.sequence as number;
}

async function checkOnce(state: StellarPollState): Promise<StellarPollState> {
  const startLedger = state.cursor ? undefined : Math.max(1, (await latestLedger()) - LOOKBACK);
  const result = await pollStellarEvents({
    rpcUrl: RPC_URL,
    contractId: CONTRACT_ID,
    state,
    startLedger,
    appUrl: BASE_APP_URL,
    explorerTx: STELLAR.explorerTx,
  });

  // Deliver; if any alert fails on every configured channel, keep the old
  // cursor so the next poll re-reads those events (delivered ones stay in
  // seenIds, so they are not re-alerted).
  let allDelivered = true;
  const deliveredIds = new Set<string>();
  for (let i = 0; i < result.alerts.length; i++) {
    const alert = result.alerts[i];
    const ok = wasDelivered(await dispatchAlert(alert));
    if (ok) deliveredIds.add(result.alertEventIds[i]);
    else {
      allDelivered = false;
      console.error(`[Stellar Watcher] Could not deliver "${alert.title}". Will retry next check.`);
    }
  }
  if (result.events.length) {
    console.log(
      `[Stellar Watcher] ${result.events.length} new event(s): ${result.events.map((e) => `${e.kind}#${e.mandateId ?? "?"}`).join(", ")}`,
    );
  }
  const next: StellarPollState = allDelivered
    ? result.state
    : {
        cursor: state.cursor,
        // Non-alert events and delivered alerts stay seen; only the
        // undelivered alert events are re-read on the next poll.
        seenIds: result.state.seenIds.filter(
          (id) => !result.alertEventIds.includes(id) || deliveredIds.has(id),
        ),
      };
  saveState(next);
  return next;
}

async function main() {
  const once = process.argv.includes("--once");
  console.log(`[Stellar Watcher] contract ${CONTRACT_ID} via ${RPC_URL}${once ? " (once)" : ""}`);
  let state = loadState();
  state = await checkOnce(state);
  if (once) return;
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    try {
      state = await checkOnce(state);
    } catch (e) {
      console.error("[Stellar Watcher] poll failed, will retry:", e instanceof Error ? e.message : e);
    }
  }
}

main().catch((e) => {
  console.error("[Stellar Watcher] fatal:", e instanceof Error ? e.message : e);
  process.exit(1);
});
