"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/components/app/WalletProvider";
import {
  type AgentIdentity,
  type AgentKind,
  WALLET_AGENT_NONCE,
  WALLET_AGENT_RECIPIENT,
  agentFromSignature,
  agentFromToken,
  loadAgent,
  loadAgentKind,
  loadScopedAgent,
  saveScopedAgent,
  newAgent,
  saveAgent,
  walletAgentMessage,
} from "@/lib/agentLink";
import { parseNear } from "@/lib/format";
import { provisionScopedAgent, rotateScopedAgent } from "@/lib/agentScopedKey";
import { CONFIG } from "@/lib/config";
import { compareAgentSignatures, mismatchMessage } from "@/lib/walletAgentSign";
import { accountExists, api } from "@/lib/near";

export const FUND = "0.1";

/** The connected wallet's personal agent: load, create from a signature, import, fund. Shared by Connect and the approval page. */
export function useWalletAgent() {
  const { accountId, transfer, signMessageFull } = useWallet();
  const [agent, setAgent] = useState<AgentIdentity | null>(null);
  const [scoped, setScoped] = useState<AgentIdentity | null>(null);
  const [kind, setKind] = useState<AgentKind>("browser");
  const [funded, setFunded] = useState<boolean | null>(null);
  const [rules, setRules] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const a = accountId ? loadAgent(accountId) : null;
    setAgent(a);
    setScoped(accountId && a && !a.scoped ? loadScopedAgent(accountId, a.account) : null);
    setKind(accountId ? loadAgentKind(accountId) : "browser");
    setErr(null);
  }, [accountId]);

  const refresh = useCallback(async () => {
    if (!agent) return;
    setFunded(await accountExists(agent.account));
    try {
      setRules((await api.mandatesFor(agent.account)).filter((m) => m.agent === agent.account).length);
    } catch {
      setRules(null);
    }
  }, [agent]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const adopt = useCallback(
    (a: AgentIdentity, k: AgentKind) => {
      if (!accountId) return;
      saveAgent(accountId, a, k);
      setAgent(a);
      setScoped(a.scoped ? null : loadScopedAgent(accountId, a.account));
      setKind(k);
      setFunded(null);
      setRules(null);
    },
    [accountId],
  );

  // The agent is a function of a wallet signature, so the same wallet gets the same agent in any browser.
  const createFromWallet = useCallback(async () => {
    if (!accountId) return;
    setBusy(true);
    setErr(null);
    try {
      const msg = walletAgentMessage(accountId);
      const first = await signMessageFull(msg, WALLET_AGENT_RECIPIENT, WALLET_AGENT_NONCE);
      const second = await signMessageFull(msg, WALLET_AGENT_RECIPIENT, WALLET_AGENT_NONCE);
      const same = compareAgentSignatures({ message: msg, recipient: WALLET_AGENT_RECIPIENT, nonce: WALLET_AGENT_NONCE }, first, second);
      if (!same.same) throw new Error(mismatchMessage(same.why));
      adopt(agentFromSignature(first.signature), "wallet");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The wallet did not sign.");
    } finally {
      setBusy(false);
    }
  }, [accountId, signMessageFull, adopt]);

  const createInBrowser = useCallback(() => {
    setErr(null);
    adopt(newAgent(), "browser");
  }, [adopt]);

  /** Accept an existing agent link or bare token. Returns an error message, or null on success. */
  const importLink = useCallback(
    (text: string): string | null => {
      const m = /bk2_[0-9a-f]{64}\.[1-9A-HJ-NP-Za-km-z]+|bk_[1-9A-HJ-NP-Za-km-z]+/.exec(text);
      const a = m ? agentFromToken(m[0]) : null;
      if (!a) return "That does not look like a Bridle agent link.";
      adopt(a, "browser");
      return null;
    },
    [adopt],
  );

  const fund = useCallback(async () => {
    if (!agent) return;
    setBusy(true);
    setErr(null);
    try {
      const y = parseNear(FUND);
      await transfer(agent.account, (y ?? BigInt(0)).toString());
      // A wallet can return before the chain has the account; check a few times.
      for (let i = 0; i < 6; i++) {
        if ((await accountExists(agent.account)) === true) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The transfer did not go through.");
    } finally {
      setBusy(false);
    }
  }, [agent, transfer, refresh]);

  /** Create (or rotate) the scoped link: an on-chain key that can only propose_payment.
   *  Needs the agent account funded; the full-access key signs the key change once. */
  const makeScopedLink = useCallback(async () => {
    if (!accountId || !agent || agent.scoped) return;
    setBusy(true);
    setErr(null);
    try {
      const contractId = CONFIG.contractId || "bridle.testnet";
      const next = scoped ? await rotateScopedAgent(agent, scoped, contractId) : await provisionScopedAgent(agent, contractId);
      saveScopedAgent(accountId, next);
      setScoped(next);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The scoped link could not be created.");
    } finally {
      setBusy(false);
    }
  }, [accountId, agent, scoped]);

  // What gets shared/sealed: the scoped identity when one exists, never the full key by default.
  const sharedAgent = scoped ?? agent;

  return { accountId, agent, scoped, sharedAgent, kind, funded, rules, busy, err, setErr, createFromWallet, createInBrowser, importLink, fund, refresh, makeScopedLink };
}
