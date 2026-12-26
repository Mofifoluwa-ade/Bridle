"use client";

import { CardTitle } from "@/components/app/admin/parts";
import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/app/ui";
import { watchPass } from "@/lib/adminPass";
import { timeAgo } from "@/lib/format";
import type { McpSummary } from "@/lib/mcpCallerLog";

const DAYS = 30;

/** Who is calling the MCP endpoints: clients, tool calls against handshakes, distinct callers. */
export function McpCallers() {
  const [data, setData] = useState<McpSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (t: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/insight/mcp-stats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: t, days: DAYS }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
      setData(j as McpSummary);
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
          <CardTitle>MCP callers</CardTitle>
          {busy && <span className="text-xs font-medium text-mute dark:text-dark-mute">Loading…</span>}
        </div>
        <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">
          Which clients call the agent connector, and whether the calls are real tool use or just handshakes.
          Unlock with your owner passphrase above to view it.
        </p>
        {err && <p className="mt-2 text-[13px] text-bad">{err}</p>}
      </Card>
    );
  }

  const stats: [string, string][] = [
    ["Distinct callers", String(data.distinct_callers)],
    ["Tool calls", String(data.tool_calls)],
    ["Handshakes", String(data.handshakes)],
    ["All messages", String(data.total)],
  ];

  return (
    <Card className="p-5 sm:p-6">
      <CardTitle>MCP callers</CardTitle>
      <p className="mt-0.5 text-[13px] text-mute dark:text-dark-mute">
        Last {data.days} days, /mcp and /mcp/read. A handshake is initialize, ping, tools/list or a
        notification. Callers are counted by a hash of the account, never named.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        {stats.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <p className="text-xs text-mute dark:text-dark-mute">{k}</p>
            <p className="mt-1 truncate text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums dark:text-white">
              {v}
            </p>
          </div>
        ))}
      </div>

      {data.total === 0 ? (
        <p className="mt-5 text-[14px] text-mute dark:text-dark-mute">
          Nothing logged yet. Rows appear once a client calls either endpoint.
        </p>
      ) : (
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <div>
            <h3 className="text-[15px] font-semibold text-ink dark:text-white">Clients</h3>
            <p className="text-[13px] text-mute dark:text-dark-mute">From the initialize handshake</p>
            <ul className="mt-3 space-y-2">
              {data.clients.map((c) => (
                <li key={`${c.name}@${c.version ?? ""}`} className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="min-w-0 truncate text-ink dark:text-white">
                    {c.name}
                    {c.version ? <span className="text-mute dark:text-dark-mute"> {c.version}</span> : null}
                  </span>
                  <span className="shrink-0 text-mute tabular-nums dark:text-dark-mute">
                    {c.n} · {c.callers} caller{c.callers === 1 ? "" : "s"} · {timeAgo(new Date(c.last_seen).getTime())}
                  </span>
                </li>
              ))}
              {data.clients.length === 0 && (
                <li className="text-[14px] text-mute dark:text-dark-mute">No initialize calls in this window.</li>
              )}
            </ul>
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-ink dark:text-white">Tools</h3>
            <p className="text-[13px] text-mute dark:text-dark-mute">Real tool use, by name</p>
            <ul className="mt-3 space-y-2">
              {data.tools.map((t) => (
                <li key={t.tool} className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="min-w-0 truncate font-mono text-[13px] text-ink dark:text-white">{t.tool}</span>
                  <span className="shrink-0 text-mute tabular-nums dark:text-dark-mute">{t.n}</span>
                </li>
              ))}
              {data.tools.length === 0 && (
                <li className="text-[14px] text-mute dark:text-dark-mute">No tool calls in this window. Handshakes only.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {data.recent.length > 0 && (
        <div className="mt-6">
          <h3 className="text-[15px] font-semibold text-ink dark:text-white">Newest messages</h3>
          <ul className="mt-3 space-y-1.5">
            {data.recent.slice(0, 10).map((r, i) => (
              <li key={`${r.at}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-mute dark:text-dark-mute">
                <span className="font-mono text-ink dark:text-white">{r.tool ?? r.method}</span>
                <span>{r.endpoint}</span>
                {r.client_name && (
                  <span>
                    {r.client_name}
                    {r.client_version ? ` ${r.client_version}` : ""}
                  </span>
                )}
                <span className="font-mono">{r.caller_hash.slice(0, 8)}</span>
                <span>{timeAgo(new Date(r.at).getTime())}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
