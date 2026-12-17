/**
 * A passkey sign-in's session: the restored account key, held in memory only (never state,
 * localStorage or sessionStorage), and the last account name, so the sign-in field is prefilled.
 */
export type KeyHolder = {
  get(): { account: string; key: string } | null;
  set(account: string, key: string): void;
  clear(): void;
};

export function createKeyHolder(): KeyHolder {
  let held: { account: string; key: string } | null = null;
  return {
    get: () => held,
    set: (account, key) => {
      held = { account, key };
    },
    clear: () => {
      held = null;
    },
  };
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const LAST_ACCOUNT_KEY = "bridle.passkey.last";
const browserStore = (): Store | null => (typeof window === "undefined" ? null : window.localStorage);
const validName = (a: string) => /^[a-z\d._-]{2,64}$/.test(a) || /^G[A-Z2-7]{55}$/.test(a);

/** Remember the account name (never the key) for next time. */
export function rememberAccount(account: string, store: Store | null = browserStore()): void {
  try {
    store?.setItem(LAST_ACCOUNT_KEY, account);
  } catch {
    /* private mode */
  }
}

export function lastAccount(store: Store | null = browserStore()): string | null {
  try {
    const a = store?.getItem(LAST_ACCOUNT_KEY) ?? null;
    return a && validName(a) ? a : null;
  } catch {
    return null;
  }
}
