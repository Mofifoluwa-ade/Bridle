"use client";

import { CardTitle } from "@/components/app/admin/parts";
import { useCallback, useEffect, useState } from "react";
import { AreaChart, ChartNote, Funnel } from "@/components/app/charts";
import { Card } from "@/components/app/ui";
import { watchPass } from "@/lib/adminPass";
import { shortAddr, timeAgo } from "@/lib/format";
import { insightFunnel, rulesByOwner } from "@/lib/insight/funnel";
import type { Summary } from "@/lib/insight/shared";
import type { Mandate, Proposal } from "@/lib/types";

const DAYS = 30;

/** Who connects, where they came from, and how far they get. Only covers visitors who allowed insight. */
export function PeopleInsight({ mandates, proposals }: { mandates: Mandate[]; proposals: Proposal[] }) {
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");
  const [shown, setShown] = useState(10);

  const load = useCallback(async (t: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/insight/stats", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: t, days: DAYS }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
      setData(j as Summary);
    } catch (e) {
      setData(null);
      setErr(e instanceof Error ? e.message : "Could not load");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(
    () =>
      watchPass((t) => {
        setToken(t);
        if (t) void load(t);
        else {
          setData(null);
          setErr(null);
        }
      }),
    [load],
  );

  if (!data) {
    return (
      <Card className="p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <CardTitle>People</CardTitle>
          {busy && <span className="text-xs font-medium text-mute dark:text-dark-mute">Loading…</span>}
        </div>
        {busy ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-3" aria-busy="true">
            <div className="space-y-3 lg:col-span-2">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2">
                    <div className="h-7 w-14 animate-pulse rounded-md bg-line/60 dark:bg-dark-border" />
                    <div className="h-3 w-20 animate-pulse rounded bg-line/60 dark:bg-dark-border" />
                  </div>
                ))}
              </div>
              <div className="h-[170px] animate-pulse rounded-2xl bg-line/60 dark:bg-dark-border" />
            </div>
            <div className="h-[240px] animate-pulse rounded-2xl bg-line/60 dark:bg-dark-border" />
          </div>
        ) : (
          <>
            <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">
              Who connects, where they came from and how far they get. Only visitors who tapped Allow are included. Unlock with your owner passphrase above to view it.
            </p>
            {err && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-bad/30 bg-bad-tint/60 px-4 py-3 dark:bg-bad-tint/15">
                <p className="text-[13px] text-bad">{err}</p>
                {token && (
                  <button
                    type="button"
                    onClick={() => void load(token)}
                    className="h-9 rounded-lg border border-bad/30 px-3 text-[13px] font-semibold text-bad hover:bg-bad hover:text-white"
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </Card>
    );
  }

  const steps = insightFunnel(data, mandates, proposals);
  const rules = rulesByOwner(mandates);
  const dayMs = (d: string) => new Date(`${d}T12:00:00`).getTime();
  const people = data.daily.map((d) => ({ t: dayMs(d.day), v: d.people }));
  const visitors = data.daily.map((d) => ({ t: dayMs(d.day), v: d.visitors }));
  const tiles: [string, number][] = [
    ["People connected", data.people],
    [`New, last ${DAYS} days`, data.people_new],
    ["Came back", data.returning],
    ["Visitors who allowed", data.visitors],
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 sm:p-6 lg:col-span-2">
          <CardTitle>People</CardTitle>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {tiles.map(([k, v]) => (
              <div key={k}>
                <div className="text-2xl font-semibold tracking-tight text-ink dark:text-white tabular-nums">{v}</div>
                <div className="mt-0.5 text-[12px] text-mute dark:text-dark-mute">{k}</div>
              </div>
            ))}
          </div>
          <div className="mt-6">
            <AreaChart
              height={170}
              format={(v) => String(Math.round(v))}
              series={[
                { label: "New visitors", data: visitors, color: "text-ink dark:text-white", dot: "bg-ink dark:bg-white" },
                { label: "New wallets", data: people, color: "text-accent dark:text-accent-dark", dot: "bg-accent dark:bg-accent-dark" },
              ]}
            />
          </div>
          <ChartNote>Only visitors who tapped Allow are counted here. Anonymous totals above count everyone.</ChartNote>
        </Card>
        <Card className="p-5 sm:p-6">
          <CardTitle>How far they get</CardTitle>
          <div className="mt-4">
            <Funnel steps={steps} />
          </div>
          <p className="mt-4 text-[12px] text-mute dark:text-dark-mute">Rule and payment steps are read from the contract for the {data.recent.length} newest accounts.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5 sm:p-6">
          <CardTitle>Where they came from</CardTitle>
          {data.sources.length === 0 ? (
            <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Nothing yet. Tag links like <span className="font-mono">?ref=rh-flyer</span>.</p>
          ) : (
            <div className="-mx-1 mt-3 overflow-x-auto">
              <table className="w-full min-w-[320px] text-[14px]">
                <thead>
                  <tr className="text-left text-[12px] text-mute dark:text-dark-mute">
                    <th className="py-1.5 font-medium">Source</th>
                    <th className="py-1.5 text-right font-medium">Visitors</th>
                    <th className="py-1.5 text-right font-medium">Wallets</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sources.map((s) => (
                    <tr key={s.source} className="border-t border-line dark:border-dark-border">
                      <td className="py-2 font-mono text-[13px] text-ink dark:text-white">{s.source}</td>
                      <td className="py-2 text-right tabular-nums">{s.visitors}</td>
                      <td className="py-2 text-right tabular-nums">{s.people}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card className="p-5 sm:p-6">
          <CardTitle>Recent accounts</CardTitle>
          {data.recent.length === 0 ? (
            <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">No wallets recorded yet.</p>
          ) : (
            <ul className="mt-3 max-h-[420px] divide-y divide-line overflow-y-auto overscroll-contain pr-1 dark:divide-dark-border">
              {data.recent.slice(0, shown).map((r) => (
                <li key={r.account} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5">
                  <span className="font-mono text-[13px] text-ink dark:text-white" title={r.account}>
                    {shortAddr(r.account, 14, 8)}
                  </span>
                  <span className="text-[12px] text-mute dark:text-dark-mute">
                    {r.source} · {rules.get(r.account) ?? 0} rules · seen {timeAgo(Date.parse(r.last_seen))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {shown < data.recent.length && (
            <button
              type="button"
              onClick={() => setShown((n) => n + 10)}
              className="mt-3 h-11 w-full rounded-xl border border-line text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
            >
              Show more
            </button>
          )}
        </Card>
      </div>
    </div>
  );
}
