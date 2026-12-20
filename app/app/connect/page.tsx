"use client";

import { RailView } from "@/components/app/ChainRail";
import { StellarConnect } from "@/components/app/stellar/StellarPages";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { NeedsWallet } from "@/components/app/Gate";
import { Btn, Card, Label, Notice, PageHeader } from "@/components/app/ui";
import { agentLink } from "@/lib/agentLink";
import { FUND, useWalletAgent } from "@/components/app/useWalletAgent";


const TRY_PROMPT = "Use Bridle. List my rules, then check a small payment to one of the approved recipients and tell me whether it would clear, wait for review or be blocked. Do not send anything.";

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <div className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full text-[13px] font-semibold ${done ? "bg-accent text-white dark:bg-accent-dark dark:text-ink" : "border border-line text-mute dark:border-dark-border dark:text-dark-mute"}`}>
          {done ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>
          ) : (
            n
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold tracking-tight">{title}</h2>
          <div className="mt-3 space-y-3 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute">{children}</div>
        </div>
      </div>
    </Card>
  );
}

function Connect() {
  const { agent, scoped, sharedAgent, kind, funded, rules, busy, err, createFromWallet, createInBrowser, fund, makeScopedLink } = useWalletAgent();
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const link = sharedAgent && origin ? agentLink(origin, sharedAgent) : "";
  const masked = link ? link.replace(/(\/mcp\/bk2?_).+$/, "$1••••••••••••••••") : "";

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      /* clipboard can be blocked; the text is on screen for manual copy */
    }
  };

  return (
    <div className="space-y-5">
      {err && <Notice tone="bad" title="That did not work">{err}</Notice>}
      <Step n={1} title="Create your agent" done={!!agent}>
        {agent ? (
          <>
            {kind === "wallet" ? (
              <p>Your agent comes from your wallet. Connect the same wallet in any browser, tap Restore, and the same agent is back.</p>
            ) : (
              <p>This agent only exists in this browser, so a different device cannot get it back. Switch to a wallet agent to carry it with you.</p>
            )}
            <p className="break-all font-mono text-[12.5px] text-ink dark:text-white">{agent.account}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {kind !== "wallet" && <Btn variant="outline" onClick={createFromWallet} busy={busy}>Switch to a wallet agent</Btn>}
              <button type="button" onClick={() => setConfirmNew(true)} className="text-[13.5px] underline underline-offset-2 hover:text-ink dark:hover:text-white">
                Make a browser-only agent
              </button>
            </div>
            {kind !== "wallet" && <p className="text-[13px]">A wallet agent is a new account. Rules that already use this one keep it, and its link keeps working.</p>}
          </>
        ) : (
          <>
            <p>Sign one message with your wallet. It moves no funds and costs nothing. The same wallet always makes the same agent, so it is there on any computer. If you made one before, tap again to bring it back.</p>
            <Btn onClick={createFromWallet} busy={busy}>Create or restore my agent</Btn>
            <p className="text-[13px]">Your wallet will ask twice, to confirm it signs the same way each time.</p>
            <p className="text-[13px]">
              Wallet cannot do this?{" "}
              <button type="button" onClick={createInBrowser} className="underline underline-offset-2 hover:text-ink dark:hover:text-white">
                Make a browser-only agent
              </button>
              . It works the same, but only in this browser.
            </p>
          </>
        )}
      </Step>

      <Step n={2} title="Give it a little gas" done={funded === true}>
        {!agent ? (
          <p>Create your agent first.</p>
        ) : funded ? (
          <p>The agent account is live on testnet and can pay for its own proposals.</p>
        ) : (
          <>
            <p>The account starts empty. Send it {FUND} NEAR once so it can pay the small fee to submit a proposal. This is test NEAR.</p>
            <Btn onClick={fund} busy={busy}>Send {FUND} NEAR</Btn>
          </>
        )}
      </Step>

      <Step n={3} title="Connect your AI app" done={!!sharedAgent}>
        {!agent ? (
          <p>Create your agent first.</p>
        ) : (
          <>
            <p>Add this address as a connector. Your AI app opens Bridle so you can approve it, and there is no key to copy.</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-paper px-3.5 py-3 font-mono text-[13px] text-ink dark:border-dark-border dark:bg-white/5 dark:text-white">{origin ? `${origin}/mcp` : ""}</code>
              <Btn onClick={() => copy("addr", `${origin}/mcp`)}>{copied === "addr" ? "Copied" : "Copy address"}</Btn>
            </div>
            <div className="space-y-2 pt-1">
              <Label>How to use it</Label>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>In Claude: Settings, then Connectors, add a custom connector, paste the address, and tap Connect. Approve it in Bridle when it opens. Names can differ by plan and version.</li>
                <li>
                  In Claude Code, run{" "}
                  <button type="button" onClick={() => copy("cmd", `claude mcp add --transport http bridle ${origin}/mcp`)} className="rounded-md border border-line px-2 py-0.5 font-mono text-[12px] text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-white/5">
                    {copied === "cmd" ? "Copied" : "copy the command"}
                  </button>
                  , then use /mcp to sign in.
                </li>
              </ul>
            </div>
            <details className="rounded-xl border border-line px-4 py-3 dark:border-dark-border">
              <summary className="cursor-pointer text-[14px] font-medium text-ink dark:text-white">Advanced: a personal link instead</summary>
              <div className="mt-3 space-y-3">
                {scoped ? (
                  <p>For apps that cannot sign in. This link carries a <strong>scoped key</strong>: on-chain it can only call <code>propose_payment</code> on the Bridle contract, so a leak cannot drain the agent&apos;s gas or bond. It has no expiry, but rotating it kills every copy of the old link at once.</p>
                ) : (
                  <p>For apps that cannot sign in. <strong>Warning:</strong> until you create a scoped link, this link carries your agent&apos;s full-access key — anyone holding it can sign any transaction as the agent, including draining its gas and bond. Treat it like a password. It has no expiry and cannot be revoked short of a new agent.</p>
                )}
                {agent && !agent.scoped && (
                  <div className="flex flex-wrap items-center gap-3">
                    <Btn variant="outline" onClick={makeScopedLink} busy={busy} disabled={funded !== true}>
                      {scoped ? "Rotate scoped link" : "Create a scoped link"}
                    </Btn>
                    <span className="text-[13px]">{funded === true ? "One transaction on the agent account, paid from its gas." : "Fund the agent first (step 2); the key change is paid from its gas."}</span>
                  </div>
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-paper px-3.5 py-3 font-mono text-[12.5px] text-ink dark:border-dark-border dark:bg-white/5 dark:text-white">{show ? link : masked}</code>
                  <div className="flex gap-2">
                    <Btn variant="outline" onClick={() => setShow((x) => !x)}>{show ? "Hide" : "Show"}</Btn>
                    <Btn onClick={() => copy("link", link)}>{copied === "link" ? "Copied" : "Copy link"}</Btn>
                  </div>
                </div>
                <p>
                  Prefer to run it yourself? See <Link href="/mcp" className="underline underline-offset-2">the local server</Link>.
                </p>
              </div>
            </details>
          </>
        )}
      </Step>

      <Step n={4} title="Try it">
        {!agent ? (
          <p>Create your agent first.</p>
        ) : rules === 0 ? (
          <>
            <p>No rule names this agent yet, so there is nothing for it to spend under. Create one, then come back.</p>
            <Link href={`/app/mandates/new?agent=${agent.account}`} className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14px] font-medium text-white hover:opacity-90 dark:bg-accent-dark dark:text-ink">
              Create a rule for this agent
            </Link>
          </>
        ) : (
          <>
            <p>Paste this to your AI app. It checks a payment without sending anything.</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <code className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-3.5 py-3 text-[13.5px] leading-relaxed text-ink dark:border-dark-border dark:bg-white/5 dark:text-white">{TRY_PROMPT}</code>
              <Btn onClick={() => copy("try", TRY_PROMPT)}>{copied === "try" ? "Copied" : "Copy prompt"}</Btn>
            </div>
          </>
        )}
      </Step>

      {agent && (
        <Card className="p-5 sm:p-6">
          <h2 className="text-[16px] font-semibold tracking-tight">What this link can do</h2>
          <div className="mt-3 grid gap-4 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute sm:grid-cols-2">
            <div>
              <Label>It can</Label>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Find the rules where it is the agent</li>
                <li>Read their limits and what is left today</li>
                <li>Check a payment before sending it</li>
                <li>Propose a payment. The contract decides.</li>
              </ul>
            </div>
            <div>
              <Label>It cannot</Label>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Create, change, fund or stop a rule</li>
                <li>Approve or veto a held payment</li>
                <li>Move money outside a rule&apos;s limits</li>
              </ul>
            </div>
          </div>
          <p className="mt-4 text-[13.5px] text-mute dark:text-dark-mute">
            {rules === null ? "" : rules === 0 ? "No rules use this agent yet. " : `${rules} rule${rules === 1 ? "" : "s"} use this agent. `}
            New rules pick it automatically. <Link href="/app/mandates/new" className="underline underline-offset-2">Create a rule</Link>
          </p>
        </Card>
      )}

      <Notice tone="warn" title="If the link leaks">
        With a scoped link, anyone holding it can only propose payments on the rules that use this agent, inside their limits — rotate the link above to kill it. With an old full-access link, they can also drain the agent&apos;s gas and bond and add keys; the only fix is a new agent and new rules, so create a scoped link and stop sharing the full one. A wallet agent is derived from a signature of a fixed message, so never sign that message on a site you do not trust. Bridle&apos;s server sees the key whenever the link is used. On testnet for now.
      </Notice>

      <ConfirmDialog
        open={confirmNew}
        destructive
        title="Make a browser-only agent?"
        confirmLabel="Make it"
        cancelLabel="Keep this one"
        onCancel={() => setConfirmNew(false)}
        onConfirm={() => {
          setConfirmNew(false);
          createInBrowser();
        }}
      >
        Your current link keeps working for the rules that already use this agent, but Bridle will stop showing it here. A browser-only agent cannot be restored on another device. Copy the old link first if you still need it.
      </ConfirmDialog>
    </div>
  );
}

const PREVIEW_STEPS = [
  { title: "Create your agent", body: "Bridle makes an agent account that belongs to you. It can only propose payments." },
  { title: "Give it a little gas", body: "A small amount of testnet NEAR pays for the agent's proposals." },
  { title: "Connect your AI app", body: "Add one link to Claude or another MCP app. The agent works only inside the rules you sign." },
  { title: "Try it", body: "Ask your agent to check a payment. The rule decides whether it clears, waits for your review or is blocked." },
];

/** What a signed-out visitor sees under the wallet prompt: the steps ahead, and a way to try Bridle with no wallet. */
function ConnectPreview() {
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-[16px] font-semibold tracking-tight">What happens next</h2>
      <ol className="mt-4 space-y-4">
        {PREVIEW_STEPS.map((s, i) => (
          <li key={s.title} className="flex items-start gap-4">
            <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full border border-line text-[12.5px] font-semibold text-mute dark:border-dark-border dark:text-dark-mute">
              {i + 1}
            </span>
            <div className="min-w-0">
              <div className="text-[14.5px] font-medium text-ink dark:text-white">{s.title}</div>
              <p className="mt-0.5 text-[14px] leading-relaxed text-mute dark:text-dark-mute">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 border-t border-line pt-4 text-[14px] text-mute dark:border-dark-border dark:text-dark-mute">
        No wallet yet?{" "}
        <Link href="/break" className="font-medium text-ink underline underline-offset-2 dark:text-white">
          Try to break a rule
        </Link>{" "}
        on testnet, no sign-in needed.
      </div>
    </Card>
  );
}

function NearConnectPage() {
  return (
    <>
      <PageHeader title="Connect your agent" lead="One link lets an AI app act as your agent. It can only work inside the rules you sign." />
      <div className="mx-auto max-w-[760px]">
        <NeedsWallet why="Connect your wallet to make an agent that belongs to you." preview={<ConnectPreview />}>
          <Connect />
        </NeedsWallet>
      </div>
    </>
  );
}

export default function ConnectPage() {
  return <RailView near={<NearConnectPage />} stellar={<div className="mx-auto max-w-[760px]"><StellarConnect /></div>} />;
}
