/**
 * Telegram alerts for Stellar spending rules: each time an agent pays out of a
 * rule, the rule's owner gets a message, if they linked Telegram with their
 * Stellar wallet. A failed Stellar payment (over a cap, needs review) reverts
 * and leaves no event, so "payment made" is what there is to report.
 *
 * Network-free: the alerts route passes in reading, storage and sending.
 */
import type { WatcherAlert } from "../alerts/notifier.ts";
import { stellarEventAlert, type StellarPolicyEvent } from "../stellar/events.ts";
import { linkKey } from "./identity.ts";

export type StellarAlertDeps = {
  events: () => Promise<StellarPolicyEvent[]>;
  /** Owner (G… address) of a rule, or null if it cannot be read. */
  ownerOf: (mandateId: number) => Promise<string | null>;
  chatsFor: (keys: string[]) => Promise<Record<string, number>>;
  claimSent: (key: string) => Promise<boolean>;
  releaseSent: (key: string) => Promise<void>;
  send: (chatId: number, alert: WatcherAlert) => Promise<boolean>;
  appUrl: string;
  explorerTx: (hash: string) => string;
  nowMs: number;
};

export async function sendStellarOwnerAlerts(d: StellarAlertDeps): Promise<{ checked: number; sent: number; failed: number }> {
  const payments = (await d.events()).filter((e) => e.kind === "payment_made" && e.mandateId !== null);
  const owners = new Map<number, string>();
  for (const id of new Set(payments.map((e) => e.mandateId as number))) {
    const owner = await d.ownerOf(id).catch(() => null);
    if (owner) owners.set(id, owner);
  }
  const chats = await d.chatsFor([...new Set([...owners.values()].map((o) => linkKey("stellar", o)))]);

  let sent = 0;
  let failed = 0;
  for (const ev of payments) {
    const owner = owners.get(ev.mandateId as number);
    const chat = owner ? chats[linkKey("stellar", owner)] : undefined;
    if (!chat) continue;
    const alert = stellarEventAlert(ev, { appUrl: d.appUrl, explorerTx: d.explorerTx, nowMs: d.nowMs });
    if (!alert) continue;
    const key = `stellar:${ev.id}`;
    try {
      if (!(await d.claimSent(key))) continue;
    } catch {
      failed++;
      continue;
    }
    if (await d.send(chat, alert)) {
      sent++;
    } else {
      failed++;
      await d.releaseSent(key).catch(() => {});
    }
  }
  return { checked: payments.length, sent, failed };
}
