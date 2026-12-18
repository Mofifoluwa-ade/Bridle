"use client";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { NeedsWallet } from "@/components/app/Gate";
import { Btn, Card, Label, LinkBtn, Notice } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { Head, parseRequest, short, type Req } from "@/components/app/authorizeShared";
import { readAccountOk } from "@/lib/mcpRead";

// Approval for the read-only connector. The app gets this account's name and nothing else: no key, no agent.

function Approve({ req, account }: { req: Req; account: string }) {
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usable = readAccountOk(account);

  const approve = async () => {
    setWorking(true);
    setErr(null);
    try {
      const r = await fetch("/api/oauth/read/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_id: req.clientId, redirect_uri: req.redirect, code_challenge: req.challenge, state: req.state, account }),
      });
      const j = await r.json();
      if (!r.ok || !j.redirect) throw new Error(j.error_description ?? "Bridle could not complete the sign-in.");
      setDone(true);
      window.location.href = j.redirect;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Bridle could not complete the sign-in.");
      setWorking(false);
    }
  };

  const deny = () => {
    const u = new URL(req.redirect);
    u.searchParams.set("error", "access_denied");
    if (req.state) u.searchParams.set("state", req.state);
    window.location.href = u.toString();
  };

  return (
    <div className="space-y-5">
      <Card className="p-5 sm:p-6">
        <p className="text-[15px] leading-relaxed">
          <strong>{req.name}</strong> <span className="text-mute dark:text-dark-mute">({req.host})</span> wants to read your Bridle activity.
        </p>
        <div className="mt-4 grid gap-4 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute sm:grid-cols-2">
          <div>
            <Label>It can</Label>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>See the rules you own or are named in</li>
              <li>See payments under them, and receipts</li>
              <li>See what happened to your claim links</li>
            </ul>
          </div>
          <div>
            <Label>It cannot</Label>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Move money or make a payment</li>
              <li>Sign anything for you</li>
              <li>Create, change or stop a rule</li>
            </ul>
          </div>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <Label>Account</Label>
        <p className="mt-2 font-mono text-[13px] text-ink dark:text-white" title={account}>{short(account)}</p>
        <p className="mt-2 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute">
          Bridle gives the app this account name only. No key leaves your browser, and nothing is signed.
        </p>
        {!usable && (
          <div className="mt-3">
            <Notice tone="warn" title="Use a NEAR or Stellar account">Connect a NEAR or Stellar wallet to use this connector.</Notice>
          </div>
        )}
        {err && <div className="mt-3"><Notice tone="bad">{err}</Notice></div>}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Btn onClick={approve} busy={working} disabled={!usable || done}>{done ? "Returning…" : `Approve ${req.name}`}</Btn>
        <Btn variant="outline" onClick={deny} disabled={working || done}>Deny</Btn>
      </div>
      <p className="text-[13px] leading-relaxed text-mute dark:text-dark-mute">
        Rules, payments and claim links are public on the chain; this lets {req.name} look them up for you. Access lasts one hour and renews for up to 90 days at a time. Bridle has no per-app revoke control yet. On testnet for now.
      </p>
    </div>
  );
}

function Inner() {
  const sp = useSearchParams();
  const { accountId, signOut } = useWallet();
  const req = useMemo(() => parseRequest(sp), [sp]);
  if ("error" in req) {
    return (
      <>
        <Head title="Connect an app" lead="Let one app read your Bridle activity. It cannot move money." />
        <Notice tone="bad">{req.error}</Notice>
        <p className="mt-4 text-[13.5px] text-mute dark:text-dark-mute">
          Nothing was approved. Close this tab and start the connection again from your AI app.
        </p>
        <div className="mt-5">
          <LinkBtn href="/app" variant="outline">Go to Bridle</LinkBtn>
        </div>
      </>
    );
  }
  const lead = accountId
    ? `${req.name} will be able to read the Bridle activity of ${short(accountId)}. It cannot move money.`
    : `${req.name} wants to read your Bridle activity. It cannot move money.`;
  return (
    <>
      <Head title={`Connect ${req.name}`} lead={lead} account={accountId} onSwitch={() => void signOut()} />
      <NeedsWallet why="Connect your wallet so Bridle knows whose activity to show this app.">
        {accountId && <Approve req={req} account={accountId} />}
      </NeedsWallet>
    </>
  );
}

export default function AuthorizeReadPage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
