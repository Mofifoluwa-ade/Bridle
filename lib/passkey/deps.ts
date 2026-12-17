/** The real outside world for lib/passkey/server.ts: Supabase, the at-rest key, SimpleWebAuthn and NEAR. Server only. */
import { verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from "@simplewebauthn/server";
import * as store from "../passkeyStore";
import { clientIp } from "../telegram/limit";
import { checkSigned } from "../telegram/proof";
import { stellarPublicKey, verifyStellarMessage } from "../telegram/sigs";
import { STELLAR } from "../stellar/config";
import { loadHorizonAccount, masterKeyControls } from "./stellarProof";
import { openAtRest, sealAtRest } from "./atRest";
import { PASSKEY_RECIPIENT, passkeyProofValid } from "./proof";
import type { PasskeyDeps, Result } from "./server";

export const passkeysConfigured = () =>
  Boolean(process.env.PASSKEY_AT_REST_KEY && process.env.PASSKEY_CHALLENGE_SECRET && process.env.NEXT_PUBLIC_PASSKEY_RP_ID && store.passkeyStoreConfigured());

export const NOT_CONFIGURED: Result = { status: 503, body: { error: "not configured" } };

/** The pages a passkey ceremony may run on: the site itself and its subdomains we serve. */
function origins(rpId: string): string[] {
  if (rpId === "localhost") return ["http://localhost:3000", "http://127.0.0.1:3000"];
  const extra = [process.env.NEXT_PUBLIC_SITE_URL, process.env.NEXT_PUBLIC_CLAIM_ORIGIN].filter((o): o is string => !!o).map((o) => o.replace(/\/$/, ""));
  return [...new Set([`https://${rpId}`, `https://www.${rpId}`, `https://claim.${rpId}`, ...extra])];
}

export function realDeps(req: Request): PasskeyDeps {
  const rpId = process.env.NEXT_PUBLIC_PASSKEY_RP_ID!;
  const expectedOrigin = origins(rpId);
  return {
    now: Date.now,
    ip: clientIp(req),
    rpId,
    store,
    seal: sealAtRest,
    open: openAtRest,
    async verifyProof(proof, account) {
      if (proof.account !== account) return false;
      if (stellarPublicKey(account)) {
        // Stellar: signed (SEP-53) by the account's own key, and that key still runs the account.
        if (proof.publicKey !== account || typeof proof.message !== "string" || typeof proof.signature !== "string") return false;
        if (!passkeyProofValid(proof.message, account, Date.now()) || !verifyStellarMessage(account, proof.message, proof.signature)) return false;
        return masterKeyControls(await loadHorizonAccount(STELLAR.horizon, account), account);
      }
      return (await checkSigned({ ...proof, account }, (m) => passkeyProofValid(m, account, Date.now()), PASSKEY_RECIPIENT)) === null;
    },
    async verifyRegistration(attestation, expectedChallenge) {
      try {
        const v = await verifyRegistrationResponse({
          response: attestation as unknown as RegistrationResponseJSON,
          expectedChallenge,
          expectedOrigin,
          expectedRPID: rpId,
          requireUserVerification: true,
        });
        if (!v.verified || !v.registrationInfo) return null;
        const c = v.registrationInfo.credential;
        return { credentialId: c.id, publicKey: Buffer.from(c.publicKey).toString("base64url"), counter: c.counter };
      } catch {
        return null;
      }
    },
    async verifyAssertion(assertion, expectedChallenge, row) {
      try {
        const v = await verifyAuthenticationResponse({
          response: assertion as unknown as AuthenticationResponseJSON,
          expectedChallenge,
          expectedOrigin,
          expectedRPID: rpId,
          credential: { id: row.credentialId, publicKey: new Uint8Array(Buffer.from(row.publicKey, "base64url")), counter: row.counter },
          requireUserVerification: true,
        });
        return v.verified ? { newCounter: v.authenticationInfo.newCounter } : null;
      } catch {
        return null;
      }
    },
  };
}
