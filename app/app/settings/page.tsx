"use client";

import { useState, useEffect } from "react";
import { Card, Label, LinkBtn, NearAccountLink, Notice, PageHeader, Skeleton, Btn, Toast } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { usePoll } from "@/hooks/usePoll";
import { CONFIG } from "@/lib/config";
import { api, view } from "@/lib/near";

import { useTour } from "@/components/app/SpotlightTour";
import { useTelegram } from "@/hooks/useTelegram";
import { useRail, useStellarAddress } from "@/components/app/ChainRail";
import { useSavedMandateIds } from "@/components/app/stellar/useStellarData";
import { STELLAR, usingSupersededContract } from "@/lib/stellar/config";
import { latestLedger } from "@/lib/stellar/read";

export default function Settings() {
  const { rail, ready } = useRail();
  const stellar = rail === "stellar";
  const { openGuideModal } = useTour();
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("bridle_theme") as "light" | "dark" | null;
      if (saved) {
        setTheme(saved);
        document.documentElement.classList.toggle("dark", saved === "dark");
      } else if (document.documentElement.classList.contains("dark")) {
        setTheme("dark");
      }
    } catch {}
  }, []);

  const handleSetTheme = (next: "light" | "dark") => {
    setTheme(next);
    try {
      localStorage.setItem("bridle_theme", next);
    } catch {}
    document.documentElement.classList.toggle("dark", next === "dark");
    setMsg(`Appearance set to ${next} mode.`);
    setTimeout(() => setMsg(null), 3000);
  };

  const handleResetGuide = () => {
    try {
      localStorage.removeItem("bridle_hide_getting_started");
      sessionStorage.removeItem("bridle_guide_dismissed_session");
    } catch {}
    setMsg("Getting started guide reset. It will appear on your next navigation, or you can open it now.");
    setTimeout(() => setMsg(null), 4000);
  };

  return (
    <>
      <PageHeader
        title="Settings"
        lead={`Customize your theme, check ${stellar ? "Stellar" : "NEAR"} network details, and see system status.`}
      />

      {ready && <TestnetBanner stellar={stellar} />}

      <Toast open={Boolean(msg)} onClose={() => setMsg(null)} title="Settings updated">
        {msg}
      </Toast>

      <div className="grid gap-6 md:grid-cols-2">
        {/* Notifications */}
        {ready && (stellar ? <StellarNotifications /> : <NearNotifications />)}

        {/* Appearance Setting Card */}
        <Card className="p-7 sm:p-8">
          <Label>Appearance</Label>
          <div className="mt-5 space-y-4">
            <p className="text-[14.5px] text-mute dark:text-dark-mute">
              Select your interface color preference. Your choice is saved in this browser.
            </p>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                aria-pressed={theme === "light"}
                onClick={() => handleSetTheme("light")}
                className={`flex items-center justify-center gap-2.5 rounded-2xl border p-4 text-[14.5px] font-semibold transition-all duration-200 ${
                  theme === "light"
                    ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink shadow-sm"
                    : "border-line dark:border-dark-border bg-paper dark:bg-dark-bg text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white"
                }`}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="5" />
                  <line x1="12" y1="1" x2="12" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="23" />
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                  <line x1="1" y1="12" x2="3" y2="12" />
                  <line x1="21" y1="12" x2="23" y2="12" />
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                </svg>
                <span>Light</span>
              </button>

              <button
                type="button"
                aria-pressed={theme === "dark"}
                onClick={() => handleSetTheme("dark")}
                className={`flex items-center justify-center gap-2.5 rounded-2xl border p-4 text-[14.5px] font-semibold transition-all duration-200 ${
                  theme === "dark"
                    ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink shadow-sm"
                    : "border-line dark:border-dark-border bg-paper dark:bg-dark-bg text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white"
                }`}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
                <span>Dark</span>
              </button>
            </div>

            <div className="pt-4 border-t border-line dark:border-dark-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-ink dark:text-white">Getting started guide</div>
                <div className="text-[12px] text-mute dark:text-dark-mute">
                Walkthrough and 4-step onboarding checklist for {stellar ? "Stellar" : "NEAR"}.
              </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={openGuideModal}
                  className="text-xs font-semibold text-accent dark:text-[#46D9A4] hover:underline transition-colors"
                >
                  Open guide now
                </button>
                <span className="text-dim dark:text-dark-dim text-xs">·</span>
                <button
                  type="button"
                  onClick={handleResetGuide}
                  className="text-xs font-medium text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white transition-colors"
                >
                  Reset guide
                </button>
              </div>
            </div>
          </div>
        </Card>

        {/* Connection + System status */}
        {ready && (stellar ? <StellarConnection /> : <NearConnection />)}
      </div>
    </>
  );
}


function TestnetBanner({ stellar }: { stellar: boolean }) {
  return (
      <div className="mb-6 rounded-2xl border border-line dark:border-dark-border bg-paper/60 dark:bg-dark-card/60 p-4 sm:p-5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-mute dark:text-dark-mute">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex-none inline-flex items-center gap-1.5 rounded-full bg-accent-tint dark:bg-accent-tint/15 border border-accent/25 px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider font-semibold text-accent dark:text-[#46D9A4]">
            <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-[#46D9A4]" />
            Testnet live
          </span>
          <span className="text-ink dark:text-white font-medium text-sm">
            {stellar ? "Stellar Testnet" : "NEAR Testnet"}
          </span>
          <span className="hidden sm:inline text-dim dark:text-dark-dim">·</span>
          <span className="text-amber-600 dark:text-amber-400 font-medium">
            Test tokens only (no real money)
          </span>
        </div>
        <p className="text-[12px] text-mute dark:text-dark-mute sm:text-right max-w-lg leading-relaxed">
          {stellar
            ? "All spending rules, escrow deposits and payments use free test XLM on Stellar testnet."
            : "All spending rules, payments, and security deposits use free test tokens on NEAR testnet."}
        </p>
      </div>

  );
}

function NearNotifications() {
  const { accountId } = useWallet();
  const tg = useTelegram();
  return (
        <div id="notifications" className="md:col-span-2 scroll-mt-24">
        <Card className="p-7 sm:p-8">
          <Label>Notifications</Label>
          <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <p className="text-[15px] font-semibold text-ink dark:text-white">Telegram alerts</p>
              <p className="mt-1 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute">
                Get a message when your agent has a payment that needs your decision, with Approve and Block buttons that open it in Bridle. You still approve in your wallet.
              </p>
              {!accountId && <p className="mt-2 text-[13px] text-mute dark:text-dark-mute">Connect your wallet to set this up.</p>}
              {tg.available === false && accountId && <p className="mt-2 text-[13px] text-mute dark:text-dark-mute">Telegram alerts are not switched on for this deployment yet.</p>}
              {tg.waiting && <p className="mt-2 text-[13px] text-mute dark:text-dark-mute" role="status">Waiting for you to press Start in Telegram…</p>}
              {tg.error && <p className="mt-2 text-[13px] text-bad" role="alert">{tg.error}</p>}
            </div>
            <div className="flex-none">
              {tg.linked ? (
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent-tint px-2.5 py-1 font-mono text-[11px] font-semibold text-accent dark:bg-accent-tint/15 dark:text-[#46D9A4]">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-[#46D9A4]" /> Connected
                  </span>
                  <Btn variant="outline" size="sm" busy={tg.busy} onClick={tg.disconnect}>Disconnect</Btn>
                </div>
              ) : (
                <Btn
                  busy={tg.busy}
                  disabled={!accountId || tg.available === false || tg.available === null || tg.linked === null || tg.waiting}
                  onClick={tg.connect}
                >
                  {accountId && (tg.available === null || tg.linked === null) ? "Checking…" : "Connect Telegram"}
                </Btn>
              )}
            </div>
          </div>
        </Card>
        </div>

  );
}

function NearConnection() {
  const { accountId } = useWallet();
  const health = usePoll(
    CONFIG.contractId ? "health" : null,
    async () => {
      const [cfg, mandates, proposals] = await Promise.all([
        api.config(),
        view<number>("count_mandates"),
        view<number>("count_proposals"),
      ]);
      return { cfg, mandates, proposals };
    },
    15000
  );

  return (
    <>
        {/* Connection Setting Card */}
        <Card className="p-7 sm:p-8">
          <Label>Connection</Label>
          <dl className="mt-5 space-y-4 text-[14.5px]">
            <Item k="Network" v={CONFIG.network} />
            <Item k="Release" v={<span className="font-mono text-[13px]">NEAR testnet · v0.1</span>} />
            <Item
              k="Contract"
              v={
                CONFIG.contractId ? (
                  <NearAccountLink id={CONFIG.contractId} />
                ) : (
                  <span className="text-bad font-semibold">not configured</span>
                )
              }
            />
            <Item
              k="RPC"
              v={<span className="break-all font-mono text-[13px]">{CONFIG.rpc}</span>}
            />
            <Item
              k="Connected account"
              v={
                accountId ? (
                  <NearAccountLink id={accountId} />
                ) : (
                  <span className="text-mute dark:text-dark-mute">not connected</span>
                )
              }
            />
          </dl>
          <p className="mt-6 text-[12.5px] text-mute dark:text-dark-mute leading-relaxed">
            These endpoints are loaded from <code className="font-mono text-ink dark:text-white">.env.local</code>. View smart contracts and source references in the <a href="/docs" className="text-accent dark:text-[#46D9A4] hover:underline">Documentation</a>.
          </p>
        </Card>

        {/* Contract Health Card */}
        <Card className="p-7 sm:p-8 md:col-span-2">
          <Label>System Status</Label>
          <div className="mt-5">
            {!CONFIG.contractId ? (
              <Notice tone="warn" title="Contract address not configured">
                Deploy the Bridle contract to NEAR Testnet and set <code className="font-mono text-[13px]">NEXT_PUBLIC_BRIDLE_CONTRACT</code> in your configuration to view live state.
              </Notice>
            ) : health.loading ? (
              <Skeleton className="h-28" />
            ) : health.error ? (
              <Notice tone="bad" title="Cannot reach contract RPC">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>{health.error}</span>
                  <Btn size="sm" variant="outline" onClick={health.refresh}>Try again</Btn>
                </div>
              </Notice>
            ) : (
              <dl className="grid gap-4 sm:grid-cols-4 text-[14.5px]">
                <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                  <dt className="text-xs text-mute dark:text-dark-mute">Status</dt>
                  <dd className="mt-1 font-semibold text-accent dark:text-[#46D9A4]">Online</dd>
                </div>
                <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                  <dt className="text-xs text-mute dark:text-dark-mute">Executor</dt>
                  <dd className="mt-1 font-mono text-[13px] truncate">
                    <NearAccountLink id={health.data!.cfg.executor} />
                  </dd>
                </div>
                <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                  <dt className="text-xs text-mute dark:text-dark-mute">Total Spending Rules</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold text-ink dark:text-white">
                    {String(health.data!.mandates)}
                  </dd>
                </div>
                <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                  <dt className="text-xs text-mute dark:text-dark-mute">Total Payments Requested</dt>
                  <dd className="mt-1 font-mono text-xl font-semibold text-ink dark:text-white">
                    {String(health.data!.proposals)}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </Card>
    </>
  );
}

/** Alerts on Stellar come from the Stellar watcher, not the NEAR-signed Telegram link. */
function StellarNotifications() {
  return (
    <div id="notifications" className="md:col-span-2 scroll-mt-24">
      <Card className="p-7 sm:p-8">
        <Label>Notifications</Label>
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-xl">
            <p className="text-[15px] font-semibold text-ink dark:text-white">Stellar alerts</p>
            <p className="mt-1 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute">
              The Stellar watcher reads the bridle_policy contract and sends an alert for every new rule, payment,
              approval, deposit, withdrawal and revoke, through Telegram, Discord or a webhook. It only reads; it never
              signs.
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
              Run <code className="font-mono text-ink dark:text-white">npm run watcher:stellar</code> with{" "}
              <code className="font-mono text-ink dark:text-white">TELEGRAM_BOT_TOKEN</code> and{" "}
              <code className="font-mono text-ink dark:text-white">TELEGRAM_CHAT_ID</code> (or{" "}
              <code className="font-mono text-ink dark:text-white">DISCORD_WEBHOOK_URL</code> /{" "}
              <code className="font-mono text-ink dark:text-white">ALERT_WEBHOOK_URL</code>) set. Telegram linking in
              the app is signed by a NEAR wallet, so it is on the NEAR chain only.
            </p>
          </div>
          <div className="flex-none">
            <LinkBtn href="/app/watch" variant="outline" size="sm">
              Open Watch
            </LinkBtn>
          </div>
        </div>
      </Card>
    </div>
  );
}

function StellarLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-[13px] text-ink dark:text-white underline decoration-rule dark:decoration-dark-border underline-offset-4 hover:decoration-accent dark:hover:decoration-[#46D9A4] transition-colors"
    >
      {children}
    </a>
  );
}

function StellarConnection() {
  const { stellarWalletState } = useRail();
  const address = useStellarAddress();
  const tracked = useSavedMandateIds();
  const superseded = usingSupersededContract();
  const health = usePoll("stellar-health", () => latestLedger(), 15000);
  const wallet =
    address ? (
      <StellarLink href={STELLAR.explorerAccount(address)}>{address}</StellarLink>
    ) : stellarWalletState.status === "wrong-network" ? (
      <span className="text-bad font-semibold">Freighter is not on testnet</span>
    ) : stellarWalletState.status === "not-installed" ? (
      <span className="text-mute dark:text-dark-mute">Freighter not installed</span>
    ) : (
      <span className="text-mute dark:text-dark-mute">not connected</span>
    );
  return (
    <>
      <Card className="p-7 sm:p-8">
        <Label>Connection</Label>
        <dl className="mt-5 space-y-4 text-[14.5px]">
          <Item k="Network" v={STELLAR.network} />
          <Item k="Release" v={<span className="font-mono text-[13px]">Stellar testnet · v0.1</span>} />
          <Item
            k="Policy contract"
            v={<StellarLink href={STELLAR.explorerContract(STELLAR.policyContract)}>{STELLAR.policyContract}</StellarLink>}
          />
          <Item k="Soroban RPC" v={<span className="break-all font-mono text-[13px]">{STELLAR.rpc}</span>} />
          <Item k="Wallet" v={<span className="font-mono text-[13px]">Freighter</span>} />
          <Item k="Connected account" v={wallet} />
        </dl>
        <p className="mt-6 text-[12.5px] text-mute dark:text-dark-mute leading-relaxed">
          Set <code className="font-mono text-ink dark:text-white">NEXT_PUBLIC_STELLAR_POLICY_CONTRACT</code> and{" "}
          <code className="font-mono text-ink dark:text-white">NEXT_PUBLIC_STELLAR_RPC</code> in{" "}
          <code className="font-mono text-ink dark:text-white">.env.local</code>. Methods, escrow and limits are in the{" "}
          <a href="/docs#stellar" className="text-accent dark:text-[#46D9A4] hover:underline">
            Stellar docs
          </a>
          .
        </p>
      </Card>

      <Card className="p-7 sm:p-8 md:col-span-2">
        <Label>System Status</Label>
        <div className="mt-5 space-y-4">
          {health.loading && health.data === null ? (
            <Skeleton className="h-28" />
          ) : health.error ? (
            <Notice tone="bad" title="Cannot reach Soroban RPC">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{health.error}</span>
                <Btn size="sm" variant="outline" onClick={health.refresh}>Try again</Btn>
              </div>
            </Notice>
          ) : (
            <dl className="grid gap-4 sm:grid-cols-4 text-[14.5px]">
              <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                <dt className="text-xs text-mute dark:text-dark-mute">Status</dt>
                <dd className="mt-1 font-semibold text-accent dark:text-[#46D9A4]">Online</dd>
              </div>
              <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                <dt className="text-xs text-mute dark:text-dark-mute">Latest ledger</dt>
                <dd className="mt-1 font-mono text-xl font-semibold text-ink dark:text-white">
                  {health.data?.toLocaleString("en-US")}
                </dd>
              </div>
              <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                <dt className="text-xs text-mute dark:text-dark-mute">Escrow model</dt>
                <dd className={`mt-1 font-semibold ${superseded ? "text-bad" : "text-ink dark:text-white"}`}>
                  {superseded ? "Pooled (unsafe)" : "Per rule"}
                </dd>
              </div>
              <div className="p-4 rounded-2xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border">
                <dt className="text-xs text-mute dark:text-dark-mute">Rules tracked here</dt>
                <dd className="mt-1 font-mono text-xl font-semibold text-ink dark:text-white">{tracked.length}</dd>
              </div>
            </dl>
          )}
        </div>
      </Card>
    </>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line dark:border-dark-border pb-3 last:border-b-0">
      <dt className="text-mute dark:text-dark-mute text-xs sm:text-[13.5px]">{k}</dt>
      <dd className="min-w-0 text-right font-mono text-[13.5px] text-ink dark:text-white [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}
