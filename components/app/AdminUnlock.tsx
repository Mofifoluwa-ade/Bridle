"use client";

import { CardTitle } from "@/components/app/admin/parts";
import { useEffect, useState } from "react";
import { Card } from "@/components/app/ui";
import { setPass, watchPass } from "@/lib/adminPass";

/** The one place the owner passphrase is entered. Visitors, People and Passkeys read it from here. */
export function AdminUnlock() {
  const [saved, setSaved] = useState(false);
  const [value, setValue] = useState("");

  useEffect(() => watchPass((t) => setSaved(!!t)), []);

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>Owner passphrase</CardTitle>
        <span
          role="status"
          className={`text-xs font-medium ${
            saved ? "text-accent dark:text-[#46D9A4]" : "text-mute dark:text-dark-mute"
          }`}
        >
          {saved ? "Unlocked" : "Locked"}
        </span>
      </div>
      {saved ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] text-mute dark:text-dark-mute">
            Saved in this browser. Visitors, People and Passkeys use it; each card shows its own error if it is rejected.
          </p>
          <button
            type="button"
            onClick={() => {
              setPass("");
              setValue("");
            }}
            className="h-11 rounded-xl border border-line px-5 text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
          >
            Lock
          </button>
        </div>
      ) : (
        <>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (value) setPass(value);
            }}
          >
            <input
              type="password"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Owner passphrase"
              aria-label="Owner passphrase"
              autoComplete="current-password"
              className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-white px-3.5 text-[15px] text-ink focus:border-ink focus:outline-none dark:border-dark-border dark:bg-dark-card dark:text-white"
            />
            <button type="submit" disabled={!value} className="h-11 rounded-xl bg-ink px-5 text-[14px] font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-ink">
              Unlock
            </button>
          </form>
          <p className="mt-2 text-[13px] text-mute dark:text-dark-mute">
            Kept in this browser only. Unlocking loads visitor and people stats; if the passphrase is wrong, each card says so.
          </p>
        </>
      )}
    </Card>
  );
}
