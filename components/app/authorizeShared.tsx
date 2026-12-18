"use client";

import { Label } from "@/components/app/ui";
import { redirectAllowed } from "@/lib/oauthRedirect";

// Shared by the two approval pages: /app/authorize (agent) and /app/authorize/read (read-only).

export const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

export type Req = { clientId: string; redirect: string; state: string | null; challenge: string; name: string; host: string };

export function parseRequest(sp: URLSearchParams): Req | { error: string } {
  const clientId = sp.get("client_id") ?? "";
  const redirect = sp.get("redirect_uri") ?? "";
  const challenge = sp.get("code_challenge") ?? "";
  if (!clientId || !redirect) return { error: "This sign-in link is missing details. Start again from your AI app." };
  if (sp.get("response_type") !== "code" || sp.get("code_challenge_method") !== "S256" || !challenge) return { error: "This app did not use the secure sign-in Bridle requires." };
  let name = "An AI app";
  try {
    // Display only. The server checks the signature when the owner approves.
    const payload = JSON.parse(atob(clientId.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof payload.name === "string") name = payload.name;
  } catch {
    return { error: "This app is not registered with Bridle. Start again from your AI app." };
  }
  // Never follow a return address Bridle would not hand a code to (javascript:, data:, unknown hosts).
  if (!redirectAllowed(redirect)) return { error: "This app asked to return somewhere Bridle does not allow. Start again from your AI app." };
  let host = "";
  try {
    host = new URL(redirect).host;
  } catch {
    return { error: "This sign-in link has a bad return address." };
  }
  return { clientId, redirect, state: sp.get("state"), challenge, name, host };
}

export function Head({ title, lead, account, onSwitch }: { title: string; lead: string; account?: string | null; onSwitch?: () => void }) {
  return (
    <header className="mb-8">
      <Label>Connect with Bridle</Label>
      <h1 className="mt-3 text-[32px] font-semibold leading-[1.1] tracking-heading text-ink dark:text-white sm:text-[36px] [overflow-wrap:anywhere]">{title}</h1>
      <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-mute dark:text-dark-mute [overflow-wrap:anywhere]">
        {lead}
        {account && onSwitch && (
          <>
            {" "}
            <button type="button" onClick={onSwitch} className="whitespace-nowrap underline underline-offset-2 hover:text-ink dark:hover:text-white">
              Not you? Switch wallet
            </button>
          </>
        )}
      </p>
    </header>
  );
}
