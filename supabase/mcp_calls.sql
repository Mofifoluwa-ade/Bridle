-- Who calls the hosted MCP endpoints. Run once in the Supabase SQL editor.
--
-- One row per JSON-RPC message on /mcp and /mcp/read: method, tool name for
-- tools/call, the client name and version from the initialize params, the
-- endpoint, and a short hash of the account. No IP address, no token, no
-- tool arguments, no account name in the clear. Rows older than 90 days
-- are deleted on write.
--
-- Nothing here is readable from the browser. Rows are written and read only
-- by the server, with the service-role key, and every function is locked
-- to that role. The admin read sits behind the owner passphrase check in
-- app/api/insight/mcp-stats.

create table if not exists public.bridle_mcp_calls (
  id             bigint generated always as identity primary key,
  at             timestamptz not null default now(),
  endpoint       text not null check (endpoint in ('/mcp', '/mcp/read')),
  method         text not null,
  tool           text,
  client_name    text,
  client_version text,
  caller_hash    text not null
);

create index if not exists bridle_mcp_calls_at on public.bridle_mcp_calls (at);
create index if not exists bridle_mcp_calls_caller on public.bridle_mcp_calls (caller_hash);

alter table public.bridle_mcp_calls enable row level security;
revoke all on public.bridle_mcp_calls from anon, authenticated;
grant select, insert, delete on public.bridle_mcp_calls to service_role;

-- Write a batch of rows from one request. Field lengths are capped again
-- here so a hand-made call cannot store anything long.
create or replace function public.bridle_mcp_log(p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.bridle_mcp_calls (endpoint, method, tool, client_name, client_version, caller_hash)
  select
    r.endpoint,
    left(r.method, 64),
    left(r.tool, 64),
    left(r.client_name, 80),
    left(r.client_version, 32),
    left(r.caller_hash, 16)
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(
    endpoint text, method text, tool text,
    client_name text, client_version text, caller_hash text
  )
  where r.endpoint in ('/mcp', '/mcp/read')
    and coalesce(r.method, '') <> ''
    and coalesce(r.caller_hash, '') <> '';
  delete from public.bridle_mcp_calls where at < now() - interval '90 days';
end $$;

-- One read for the admin page: totals, tool calls against handshakes,
-- distinct callers, clients, tools, endpoints and the newest rows.
-- A handshake is anything that is not a tool call: initialize, ping,
-- tools/list and notifications.
create or replace function public.bridle_mcp_summary(p_days integer default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  with w as (
    select * from public.bridle_mcp_calls
    where at >= now() - make_interval(days => greatest(p_days, 1))
  )
  select jsonb_build_object(
    'days', greatest(p_days, 1),
    'total', (select count(*) from w),
    'tool_calls', (select count(*) from w where method = 'tools/call'),
    'handshakes', (select count(*) from w where method <> 'tools/call'),
    'distinct_callers', (select count(distinct caller_hash) from w),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', x.name, 'version', x.version, 'n', x.n,
        'callers', x.callers, 'last_seen', x.last_seen) order by x.n desc)
      from (
        select coalesce(nullif(client_name, ''), 'unknown client') as name,
               client_version as version,
               count(*) as n,
               count(distinct caller_hash) as callers,
               max(at) as last_seen
        from w
        where method = 'initialize'
        group by 1, 2
        order by 3 desc
        limit 12
      ) x
    ), '[]'::jsonb),
    'tools', coalesce((
      select jsonb_agg(jsonb_build_object('tool', x.tool, 'n', x.n) order by x.n desc)
      from (
        select coalesce(nullif(tool, ''), 'unknown tool') as tool, count(*) as n
        from w
        where method = 'tools/call'
        group by 1
        order by 2 desc
        limit 12
      ) x
    ), '[]'::jsonb),
    'endpoints', coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', x.endpoint, 'n', x.n) order by x.n desc)
      from (
        select endpoint, count(*) as n from w group by 1 order by 2 desc
      ) x
    ), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.at desc)
      from (
        select at, endpoint, method, tool, client_name, client_version, caller_hash
        from w order by at desc limit 50
      ) r
    ), '[]'::jsonb)
  )
$$;

revoke all on function public.bridle_mcp_log(jsonb) from public, anon, authenticated;
revoke all on function public.bridle_mcp_summary(integer) from public, anon, authenticated;
grant execute on function public.bridle_mcp_log(jsonb) to service_role;
grant execute on function public.bridle_mcp_summary(integer) to service_role;
