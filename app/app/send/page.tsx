"use client";

import { RailView } from "@/components/app/ChainRail";
import { StellarSend } from "@/components/app/stellar/StellarPages";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClaimLinks } from "@/components/app/ClaimLinks";
import { QrCode } from "@/components/app/QrCode";
import { Btn, Card, Field, Label, Notice, PageHeader, monoInputCls } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { formatNear, parseNear, validNearAccount } from "@/lib/format";
import { CONFIG } from "@/lib/config";
import { CLAIM_OVERHEAD, LEGACY_LINKDROP_ACCOUNT, LEGACY_LINKDROP_FEE, claimLink, linksReady, linksTerms, newDrop, ownClaimsSupported, removeDrop, saveDrop } from "@/lib/linkdrop";
import { explainLinkError, failedWithoutFunding } from "@/lib/linkdropErrors";
import { accountExists, feeConfig } from "@/lib/near";
import { buildRequestLink, cleanMemo } from "@/lib/request";

function NearSendPage() {
  const router = useRouter();
  const { accountId, call, signIn } = useWallet();
  const [mode, setMode] = useState<"account" | "link">("account");
  const [made, setMade] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toId = to.trim().toLowerCase();
  const toOk = validNearAccount(toId);
  const amt = parseNear(amount.trim());
  const amtOk = amt !== null && amt > BigInt(0);

  const go = async () => {
    if (!toOk || !amtOk) return;
    setChecking(true);
    setErr(null);
    try {
      const exists = await accountExists(toId);
      if (exists === false) {
        setErr(`${toId} does not exist on this network. Check the spelling.`);
        return;
      }
      // Hand off to the same pay page a request link opens, so there is one payment flow.
      const href = buildRequestLink("", { to: toId, amount: amount.trim(), memo });
      router.push(href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not check that account. Try again.");
    } finally {
      setChecking(false);
    }
  };

  const makeLink = async () => {
    if (!amtOk || amt === null) return;
    setCreating(true);
    setErr(null);
    setMade(null);
    const drop = newDrop();
    try {
      const m = cleanMemo(memo);
      // Save the key before the wallet opens: a wallet that redirects would otherwise lose it.
      saveDrop({ ...drop, amount: amt.toString(), memo: m, createdAt: Date.now(), from: accountId ?? "" });
      // New links go to the links contract once it is deployed; it refunds a failed link in full.
      if (await linksReady()) {
        const terms = await linksTerms();
        if (terms.paused) throw new Error("Bridle links are paused");
        await call({ to: CONFIG.linksContract, method: "create_link", args: { public_key: drop.publicKey, max_claim_fee: terms.claimFee.toString() }, deposit: (amt + CLAIM_OVERHEAD + terms.claimFee).toString(), gas: "80000000000000" });
        setMade(claimLink(window.location.origin, drop.secret, m));
        setRefresh((n) => n + 1);
        return;
      }
      // Before that, through the rules contract (also refunded automatically). A contract that
      // predates fees has no such method, so use the linkdrop account directly there.
      const fees = await feeConfig();
      if (fees.legacy) {
        await call({ to: LEGACY_LINKDROP_ACCOUNT, method: "send", args: { public_key: drop.publicKey, max_claim_fee: fees.claimFee.toString() }, deposit: (amt + LEGACY_LINKDROP_FEE).toString(), gas: "30000000000000" });
      } else {
        // A contract that has its own claim links keeps a small fixed overhead; an older one
        // still forwards to the legacy linkdrop and needs its 1 NEAR.
        const own = await ownClaimsSupported();
        await call({ to: CONFIG.contractId, method: "create_linkdrop", args: { public_key: drop.publicKey, max_claim_fee: fees.claimFee.toString() }, deposit: (amt + (own ? CLAIM_OVERHEAD : LEGACY_LINKDROP_FEE) + fees.claimFee).toString(), gas: "80000000000000" });
      }
      setMade(claimLink(window.location.origin, drop.secret, m));
      setRefresh((n) => n + 1);
    } catch (e) {
      const raw = e instanceof Error ? e.message : "";
      // A link that was never funded must not stay in the list, where it would read as "Claimed".
      if (failedWithoutFunding(raw)) {
        removeDrop(drop.publicKey);
        setRefresh((n) => n + 1);
      }
      setErr(explainLinkError(raw));
    } finally {
      setCreating(false);
    }
  };

  const copyMade = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {}
  };

  const tab = (m: "account" | "link", label: string, short: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      onClick={() => {
        setMode(m);
        setErr(null);
      }}
      className={`relative z-10 flex-1 rounded-full px-3 py-2 text-[14px] font-medium transition-colors duration-200 ${mode === m ? "text-white dark:text-ink" : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"}`}
    >
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );

  return (
    <>
      <PageHeader
        title="Send a payment"
        lead="Pay someone with only their NEAR account name, or send a claim link to anyone, even if they have no account yet."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6 lg:self-start">
        <Card className="space-y-5 p-4 sm:p-7 md:p-8">
          <div className="relative flex gap-1 rounded-full border border-line p-1 dark:border-dark-border" role="tablist">
              {/* The pill only moves with a transform, so switching never reflows the page. */}
              <span
                aria-hidden
                className="tab-pill absolute inset-y-1 left-1 w-[calc(50%-6px)] rounded-full bg-ink dark:bg-white"
                style={{ transform: mode === "link" ? "translateX(calc(100% + 4px))" : "translateX(0)" }}
              />
            {tab("account", "To a NEAR account", "NEAR account")}
            {tab("link", "To anyone (claim link)", "Claim link")}
          </div>

          {mode === "account" && (
            <Field label="Recipient's NEAR account" error={to && !toOk ? "Enter a valid NEAR account, such as them.testnet" : null}>
              <input className={monoInputCls} value={to} onChange={(e) => setTo(e.target.value.trim())} spellCheck={false} placeholder="them.testnet" />
            </Field>
          )}
          <Field label="Amount (NEAR)" error={amount && !amtOk ? "Enter an amount above zero" : null}>
            <input className={monoInputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1.5" />
          </Field>
          <Field label="Note (optional)" hint="Up to 140 characters.">
            <input className={monoInputCls} value={memo} maxLength={140} onChange={(e) => setMemo(e.target.value)} />
          </Field>
          {err && <Notice tone="bad" title="Cannot continue">{err}</Notice>}

          {mode === "account" ? (
            <Btn size="lg" busy={checking} disabled={!toOk || !amtOk} onClick={go}>Review payment</Btn>
          ) : !accountId ? (
            <Btn size="lg" onClick={signIn}>Connect wallet</Btn>
          ) : (
            <div>
              <Btn size="lg" busy={creating} disabled={!amtOk} onClick={makeLink}>Create claim link</Btn>
              {amtOk && amt !== null && (
                <p className="mt-3 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
                  Your wallet will send {formatNear(amt + CLAIM_OVERHEAD)} plus any claim fee shown by your wallet: {formatNear(amt)} for the recipient plus {formatNear(CLAIM_OVERHEAD)} Bridle keeps for storage and claim gas. The link lasts 2 days. Cancel before it is claimed, or let it expire, to get the {formatNear(amt)} back.
                </p>
              )}
            </div>
          )}
        </Card>
        {made && (
          <Card className="p-5 sm:p-6 lg:hidden">
            <Label>Your claim link</Label>
            <p className="mt-3 break-all rounded-xl border border-line bg-paper p-3.5 font-mono text-[12.5px] leading-relaxed dark:border-dark-border dark:bg-dark-bg">{made}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Btn size="sm" onClick={copyMade}>{copiedLink ? "Copied" : "Copy link"}</Btn>
            </div>
            <div className="mt-5"><QrCode value={made} label="Claim link" filename="bridle-claim-link.png" /></div>
            <p className="mt-4 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">Anyone with this link can claim the money within 2 days. Send it only to the person you mean to pay.</p>
          </Card>
        )}
        <ClaimLinks accountId={accountId} refreshKey={refresh} />
        </div>
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-6 lg:self-start">
          {made && (
            <Card className="hidden p-5 sm:p-6 lg:block">
              <Label>Your claim link</Label>
              <p className="mt-3 break-all rounded-xl border border-line bg-paper p-3.5 font-mono text-[12.5px] leading-relaxed dark:border-dark-border dark:bg-dark-bg">{made}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Btn size="sm" onClick={copyMade}>{copiedLink ? "Copied" : "Copy link"}</Btn>
              </div>
              <div className="mt-5"><QrCode value={made} label="Claim link" filename="bridle-claim-link.png" /></div>
              <p className="mt-4 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">Anyone with this link can claim the money within 2 days. Send it only to the person you mean to pay.</p>
            </Card>
          )}
          {mode === "account" ? (
            <Notice title="Check the account first">
              <p>Payments on NEAR cannot be reversed. You will see the full account name on the next screen before anything is sent. A mistyped name that happens to exist will still be paid.</p>
              <p className="mt-2">No NEAR account for them yet? Use a claim link instead.</p>
            </Notice>
          ) : (
            <Notice title="How a claim link works">
              <p>The money is locked against a one-time key that lives only in the link. The person you send it to opens it, picks a name for a new account (or uses one they have), and claims. They need no wallet and no gas.</p>
              <p className="mt-2">Links last 2 days. If nobody claims it, cancel it from the list below, on any device, or let it expire and the money refunds to you. The link itself can only be copied from the browser that made it.</p>
            </Notice>
          )}
        </aside>
      </div>
    </>
  );
}

export default function SendPage() {
  return <RailView near={<NearSendPage />} stellar={<StellarSend />} />;
}
