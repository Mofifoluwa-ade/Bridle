"use client";

import Link from "next/link";
import { PageHeader } from "@/components/app/ui";
import { StellarMandateForm } from "@/components/app/StellarMandateForm";

export default function StellarPage() {
  return (
    <>
      <div className="mb-3">
        <Link
          href="/app/mandates/new"
          className="inline-flex items-center gap-1.5 text-xs text-mute transition-colors hover:text-ink dark:text-dark-mute dark:hover:text-white"
        >
          <span>←</span>
          <span>Back to new spending rule (change chain there)</span>
        </Link>
      </div>
      <PageHeader
        title="Stellar testnet rule"
        lead="Give your agent a limit on Stellar, enforced by the bridle_policy Soroban contract in native XLM."
        action={
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-accent/25 bg-accent-tint px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent dark:bg-accent-tint/15 dark:text-[#46D9A4] sm:self-end">
            <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-[#46D9A4]" />
            Stellar testnet · test tokens only
          </span>
        }
      />
      <StellarMandateForm />
    </>
  );
}
