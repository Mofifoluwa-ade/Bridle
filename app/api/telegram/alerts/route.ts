import { NextResponse } from "next/server";
import { buildProposalAlert } from "@/lib/alerts/build";
import { telegramKeyboard, telegramText } from "@/lib/alerts/notifier";
import { api } from "@/lib/near";
import { CONFIG } from "@/lib/config";
import { sendText } from "@/lib/telegram/send";
import { chatsFor, claimSent, releaseSent, telegramConfigured } from "@/lib/telegram/store";
import { linkKey } from "@/lib/telegram/identity";
import { sendStellarOwnerAlerts } from "@/lib/telegram/stellarAlerts";
import { STELLAR } from "@/lib/stellar/config";
import { readMandate, recentStellarEvents } from "@/lib/stellar/read";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const APP = (process.env.BRIDLE_APP_URL ?? "https://usebridle.xyz").replace(/\/+$/, "");

/**
 * Run every few minutes by a scheduler (Vercel cron or the GitHub workflow). Messages each owner
 * who linked Telegram, whatever wallet they linked with:
 *  - NEAR rules: payments that need a decision, to the NEAR owner or the EVM wallet that owns the rule.
 *  - Stellar rules: each payment an agent makes, to the rule's Stellar owner.
 * Each alert is sent at most once.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!telegramConfigured()) return NextResponse.json({ error: "Telegram is not configured" }, { status: 503 });

  const now = Date.now();
  // A NEAR read failure must not stop the Stellar alerts below.
  let nearFailed = false;
  const proposals = await (CONFIG.contractId ? api.proposals(null, 50) : Promise.resolve([]))
    .then((all) => all.filter((p) => p.status === "Waiting" || p.status === "Flagged"))
    .catch(() => {
      nearFailed = true;
      return [];
    });
  // Link keys that should hear about each rule: its NEAR owner, and the EVM wallet if one owns it.
  const owners = new Map<number, string[]>();
  for (const id of new Set(proposals.map((p) => p.mandate_id))) {
    const [m, evm] = await Promise.all([api.mandate(id).catch(() => null), api.evmOwner(id).catch(() => null)]);
    const keys = [m ? linkKey("near", m.owner) : null, evm ? linkKey("evm", evm) : null].filter((k): k is string => Boolean(k));
    if (keys.length) owners.set(id, keys);
  }
  const chats = await chatsFor([...new Set([...owners.values()].flat())]);

  let sent = 0;
  let failed = 0;
  for (const p of proposals) {
    const keys = owners.get(p.mandate_id) ?? [];
    const chat = keys.map((k) => chats[k]).find((c) => c !== undefined);
    if (!chat) continue;
    const key = `${p.id}:${p.status}`;
    const alert = buildProposalAlert(p, now, APP);
    if (!alert) continue;
    try {
      if (!(await claimSent(key))) continue;
    } catch {
      failed++;
      continue;
    }
    const ok = await sendText(chat, telegramText(alert), { parse_mode: "HTML", reply_markup: telegramKeyboard(alert) });
    if (ok) {
      sent++;
    } else {
      failed++;
      await releaseSent(key).catch(() => {});
    }
  }
  let stellar = { checked: 0, sent: 0, failed: 0 };
  if (STELLAR.enabled) {
    try {
      stellar = await sendStellarOwnerAlerts({
        // About an hour back; the scheduler runs every few minutes and each event is sent once.
        events: () => recentStellarEvents({ lookbackLedgers: 720, maxPages: 3, appUrl: APP }),
        ownerOf: async (id) => (await readMandate(id))?.owner ?? null,
        chatsFor,
        claimSent,
        releaseSent,
        send: (chat, alert) => sendText(chat, telegramText(alert), { parse_mode: "HTML", reply_markup: telegramKeyboard(alert) }),
        appUrl: APP,
        explorerTx: STELLAR.explorerTx,
        nowMs: now,
      });
    } catch {
      stellar.failed++;
    }
  }

  sent += stellar.sent;
  failed += stellar.failed + (nearFailed ? 1 : 0);
  return NextResponse.json(
    { checked: proposals.length, sent, failed, stellar },
    { status: failed > 0 && sent === 0 ? 502 : 200 },
  );
}

export const GET = run;
export const POST = run;
