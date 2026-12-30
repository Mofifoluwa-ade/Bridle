"use client";

import { ChainTag } from "@/components/app/ChainSelect";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { NeedsContract } from "@/components/app/Gate";
import { ProposalActions } from "@/components/app/ProposalActions";
import { TxBanner } from "@/components/app/TxBanner";
import { Addr, Btn, Card, Empty, Label, LinkBtn, Notice, PageHeader, Skeleton, STATUS, StatusPill } from "@/components/app/ui";
import { useNow, usePoll } from "@/hooks/usePoll";
import { CHAIN_EXPLORER } from "@/lib/config";
import { countdown, nsToMs, amountOf } from "@/lib/format";
import { api } from "@/lib/near";
import type { Chain, Mandate, Proposal } from "@/lib/types";
import { ruleWords } from "@/lib/ruleWords";

export default function ProposalPage() {
  const id = Number(useParams<{ id: string }>().id);
  return (
    <NeedsContract>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Body id={id} />
      </Suspense>
    </NeedsContract>
  );
}

function Body({ id }: { id: number }) {
  const isAdmin = useIsAdmin();
  const now = useNow();
  const raw = useSearchParams()?.get("do");
  const intent = raw === "approve" || raw === "block" ? raw : null;
  const data = usePoll(Number.isInteger(id) ? `p${id}` : null, async () => {
    const p = await api.proposal(id);
    if (!p) return null;
    const m = await api.mandate(p.mandate_id);
    if (!m) return null;
    const agentPayment = await api.agentPaymentDetails(p.id).catch(() => null);
    return { p, m, agentPayment };
  });

  if (!Number.isInteger(id) || id <= 0)
    return (
      <Card>
        <Empty title="That payment link is not valid" action={<LinkBtn href="/app">Back to dashboard</LinkBtn>}>
          Payment links look like <span className="font-mono">/app/proposals/12</span>.
        </Empty>
      </Card>
    );
  if (data.error)
    return (
      <div className="space-y-4">
        <Notice tone="bad" title="Could not read this payment">
          {data.error}
        </Notice>
        <div className="flex flex-wrap gap-3">
          <Btn onClick={data.refresh}>Try again</Btn>
          <LinkBtn href="/app">Back to dashboard</LinkBtn>
        </div>
      </div>
    );
  if (data.loading)
    return (
      <div className="space-y-5">
        <Skeleton className="h-20 rounded-2xl" />
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
    );
  if (!data.data) return <Card><Empty title="Proposal not found" action={<LinkBtn href="/app">Back to dashboard</LinkBtn>}>There is no proposal {id} on this contract.</Empty></Card>;
  const { p, m, agentPayment } = data.data;
  const execMs = nsToMs(p.executable_at);
  const remaining = execMs - now;

  return (
    <>
      <TxBanner />
      <PageHeader
        title={`Payment #${p.id}`}
        lead={p.status === "Rejected" && p.reason ? ruleWords(p.reason) : STATUS[p.status].line}
        action={<StatusPill status={p.status} />}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6 min-w-0">
          <Card className="p-5 sm:p-7 md:p-8">
            <p className="font-mono text-[30px] sm:text-[44px] font-medium leading-tight break-all">{amountOf(p)}</p>
            <p className="mt-2.5 sm:mt-3 text-sm sm:text-[15px] text-mute flex flex-wrap items-center gap-1.5">on <ChainTag chain={p.chain as Chain} size={16} /> to <Addr value={p.recipient} chars={12} /></p>
            {agentPayment && <div className="mt-5 rounded-xl border border-line bg-paper/60 p-3.5 dark:border-dark-border dark:bg-white/[0.03]"><p className="text-xs font-medium text-mute">Agent-to-agent payment</p><p className="mt-1 text-sm">{agentPayment.originating_agent} → {agentPayment.recipient_agent}</p><p className="mt-1.5 text-sm text-mute">Purpose: {agentPayment.purpose}</p></div>}

            {(p.status === "Waiting" || p.status === "Flagged") && (
              <div className={`mt-6 rounded-2xl px-4 sm:px-5 py-3.5 sm:py-4 ${p.status === "Flagged" ? "bg-warn-tint" : "bg-paper"}`}>
                <Label>{p.status === "Flagged" ? "Owner review deadline" : "Paused for review: resumes in"}</Label>
                <p className="mt-1.5 font-mono text-2xl sm:text-[30px]">{remaining > 0 ? countdown(remaining) : "review time ended"}</p>
              </div>
            )}

            {p.flagger && (
              <div className="mt-6 rounded-2xl border border-warn/30 bg-warn-tint px-4 sm:px-5 py-3.5 sm:py-4">
                <Label>Reported by reviewer {p.flagger}</Label>
                <p className="mt-2 text-sm sm:text-[16px]">&ldquo;{p.flag_reason}&rdquo;</p>
              </div>
            )}

            <div className="mt-6 sm:mt-8"><ProposalActions proposal={p} mandate={m} now={now} onDone={data.refresh} intent={intent} /></div>
          </Card>

          <Card className="p-5 sm:p-7 md:p-8">
            <Label>Payment status history</Label>
            <Timeline p={p} m={m} />
          </Card>
        </div>

        <aside className="space-y-6 min-w-0">
          {p.tx_hash && (
            <Card className="p-5 sm:p-6">
              <Label>Blockchain transaction{p.chain !== "Near" ? " (executor-reported)" : ""}</Label>
              <a className="mt-3 block break-all font-mono text-xs sm:text-[14px] underline" target="_blank" rel="noreferrer" href={CHAIN_EXPLORER[p.chain](p.tx_hash)}>{p.tx_hash}</a>
              {p.chain !== "Near" && (
                <p className="mt-2 text-xs text-mute">Reported by the executor, not verified by the contract. Open the explorer link to confirm it landed.</p>
              )}
            </Card>
          )}
          <Card className="p-5 sm:p-6">
            <Label>Spending rule</Label>
            <p className="mt-3 text-sm sm:text-[15px]"><Link className="font-semibold underline" href={`/app/mandates/${m.id}`}>{isAdmin ? `Rule #${m.id}` : "View rule"}</Link></p>
            <p className="mt-1 font-mono text-xs sm:text-[13px] text-mute [overflow-wrap:anywhere]">Owner: {m.owner}<br />Agent: {m.agent}</p>
          </Card>
          <Card className="p-5 sm:p-6">
            <Label>Requested on</Label>
            <p className="mt-3 text-sm sm:text-[15px]">{new Date(nsToMs(p.created_at)).toLocaleString()}</p>
          </Card>
        </aside>
      </div>
    </>
  );
}

type Step = { label: string; note?: string; state: "done" | "now" | "todo" | "stop" };

function Timeline({ p, m }: { p: Proposal; m: Mandate }) {
  const big = p.status !== "Rejected" && BigInt(p.amount) > BigInt(m.cooling_threshold);
  const steps: Step[] = [{ label: "Agent requested payment", state: "done" }];
  if (p.status === "Rejected") {
    steps.push({ label: "Blocked by spending rules", note: ruleWords(p.reason) ?? undefined, state: "stop" });
  } else {
    steps.push({ label: "Passed all spending rules", state: "done" });
    if (big) {
      steps.push({
        label: "Paused for safety review",
        state: p.status === "Waiting" ? "now" : "done",
        note: p.flagger ? "Reported by reviewer" : undefined,
      });
    }
    if (p.status === "Flagged") {
      steps.push({ label: "Waiting for owner to review the report", state: "now" });
    } else {
      const end: Record<string, Step> = {
        Vetoed: { label: "Cancelled by rule owner", state: "stop" },
        Cancelled: { label: "Report confirmed. Payment stopped.", state: "stop" },
        Expired: { label: "Review expired without approval. No money sent.", state: "stop" },
      };
      if (end[p.status]) steps.push(end[p.status]);
      else {
        steps.push({ label: "Approved to send", state: ["Signing", "Executed"].includes(p.status) ? "done" : p.status === "Ready" ? "now" : "todo" });
        steps.push({ label: "Sent on the blockchain", state: p.status === "Executed" ? "done" : p.status === "Signing" ? "now" : "todo" });
      }
    }
  }
  const dot = { done: "bg-accent text-white", now: "bg-warn-tint text-warn ring-2 ring-warn", todo: "bg-[#ECEEF2] text-mute", stop: "bg-bad-tint text-bad" };
  const mark = (s: Step, i: number) => (s.state === "done" ? "✓" : s.state === "stop" ? "×" : i + 1);
  const seg = (on: boolean) => (on ? "bg-accent" : "bg-[#DDE1E7] dark:bg-white/15");
  return (
    <>
      {/* Wide screens: one line with a node per step */}
      <ol className="mt-8 hidden md:flex" aria-label="Payment progress">
        {steps.map((s, i) => (
          <li key={i} className="flex min-w-0 flex-1 flex-col items-center text-center">
            <div className="flex w-full items-center">
              <span className={`h-[3px] flex-1 rounded-full ${i === 0 ? "bg-transparent" : seg(steps[i - 1].state === "done")}`} />
              <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-full text-[14px] font-semibold ${dot[s.state]}`}>{mark(s, i)}</span>
              <span className={`h-[3px] flex-1 rounded-full ${i === steps.length - 1 ? "bg-transparent" : seg(s.state === "done")}`} />
            </div>
            <p className={`mt-3 max-w-[11rem] px-1 text-[14px] leading-snug ${s.state === "todo" ? "text-mute" : "font-semibold"}`}>{s.label}</p>
            {s.note && <p className="mt-1 max-w-[11rem] px-1 text-[13px] leading-snug text-mute">{s.note}</p>}
          </li>
        ))}
      </ol>
      {/* Phones: the same steps as a vertical list */}
      <ol className="mt-6 space-y-5 md:hidden">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-4">
            <span className={`mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full text-[13px] font-semibold ${dot[s.state]}`}>{mark(s, i)}</span>
            <div>
              <p className={`text-[16px] ${s.state === "todo" ? "text-mute" : "font-semibold"}`}>{s.label}</p>
              {s.note && <p className="mt-0.5 text-[14px] text-mute">{s.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
