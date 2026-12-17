"use client";

import { useEffect, useState } from "react";
import { lastAccount } from "@/lib/passkey/session";

export { createKeyHolder, lastAccount, rememberAccount } from "@/lib/passkey/session";

/** The account name last signed in with a passkey on this device, for prefilling the sign-in field. */
export function usePasskeyAccount(): [string, (v: string) => void] {
  const [name, setName] = useState("");
  useEffect(() => setName(lastAccount() ?? ""), []);
  return [name, setName];
}
