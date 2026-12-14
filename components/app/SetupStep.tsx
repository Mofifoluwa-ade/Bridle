"use client";

import Link from "next/link";

/** One item of the "Your first run" checklist on the dashboards (NEAR and Stellar). */
export function SetupStep({
  done,
  title,
  href,
  action,
  onAction,
}: {
  done: boolean;
  title: string;
  href: string;
  action: string;
  onAction?: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line bg-paper/50 p-3 dark:border-dark-border dark:bg-dark-bg/40">
      <span
        className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-[10px] font-bold ${
          done
            ? "bg-accent text-white"
            : "border border-line text-mute dark:border-dark-border dark:text-dark-mute"
        }`}
        aria-label={done ? "Complete" : "Not complete"}
      >
        {done ? "✓" : ""}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[11px] font-semibold ${
            done ? "text-mute line-through dark:text-dark-mute" : "text-ink dark:text-white"
          }`}
        >
          {title}
        </span>
        {done ? (
          <span className="mt-0.5 block text-[10px] text-mute dark:text-dark-mute">Done</span>
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="mt-0.5 text-[10px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            {action} →
          </button>
        ) : (
          <Link
            href={href}
            className="mt-0.5 inline-block text-[10px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            {action} →
          </Link>
        )}
      </span>
    </li>
  );
}
