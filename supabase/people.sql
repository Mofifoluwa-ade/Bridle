-- Visitor insight: who connects, and where they came from. Only written for visitors who tick "Allow"
-- in the notice. Run once in the Supabase SQL editor (or it was applied for you).
--
-- Nothing here is readable from the browser. Rows are written and read only by the server routes
-- under app/api/insight, with the service-role key, and every function is locked to that role.

create table if not exists public.bridle_visitors (
  vid          text primary key check (vid ~ '^[a-f0-9]{32}$'),
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  visits       integer not null default 1,
  source       text,
  medium       text,
  campaign     text,
  referrer_host text,
  landing      text
);

create table if not exists public.bridle_people (
  account      text primary key,
  vid          text,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  connects     integer not null default 1,
  source       text,
  medium       text,
  campaign     text,
  referrer_host text
);

create index if not exists bridle_visitors_last_seen on public.bridle_visitors (last_seen);
create index if not exists bridle_people_last_seen on public.bridle_people (last_seen);
create index if not exists bridle_people_vid on public.bridle_people (vid);

alter table public.bridle_visitors enable row level security;
alter table public.bridle_people enable row level security;
revoke all on public.bridle_visitors, public.bridle_people from anon, authenticated;
grant select, insert, update, delete on public.bridle_visitors, public.bridle_people to service_role;

-- A browser's first visit, or a later one. The first-touch source is kept; later visits only bump the counters.
create or replace function public.bridle_insight_visit(
  p_vid text, p_source text, p_medium text, p_campaign text, p_referrer text, p_landing text
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.bridle_visitors (vid, source, medium, campaign, referrer_host, landing)
  values (p_vid, p_source, p_medium, p_campaign, p_referrer, p_landing)
  on conflict (vid) do update
    set last_seen = now(), visits = public.bridle_visitors.visits + 1;
end $$;

-- A wallet account seen on the site. A fresh sign-in counts as a connect; a restored session only refreshes last_seen.
-- The account inherits the source of the browser it first appeared in.
create or replace function public.bridle_insight_connect(p_account text, p_vid text, p_is_signin boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v public.bridle_visitors%rowtype;
begin
  if p_vid is not null then
    select * into v from public.bridle_visitors where vid = p_vid;
  end if;
  insert into public.bridle_people (account, vid, source, medium, campaign, referrer_host)
  values (p_account, p_vid, v.source, v.medium, v.campaign, v.referrer_host)
  on conflict (account) do update
    set last_seen = now(),
        vid = coalesce(public.bridle_people.vid, excluded.vid),
        connects = public.bridle_people.connects + case when p_is_signin then 1 else 0 end;
end $$;

-- "Forget me": removes this browser's row and any account first seen in it.
create or replace function public.bridle_insight_forget(p_vid text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.bridle_people where vid = p_vid;
  delete from public.bridle_visitors where vid = p_vid;
end $$;

-- Retention: nothing is kept past 13 months of inactivity.
create or replace function public.bridle_insight_prune()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.bridle_people where last_seen < now() - interval '13 months';
  get diagnostics n = row_count;
  delete from public.bridle_visitors where last_seen < now() - interval '13 months';
  return n;
end $$;

-- One read for the admin page. Totals, a daily series, top sources and the newest accounts.
create or replace function public.bridle_insight_summary(p_days integer default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'visitors', (select count(*) from public.bridle_visitors),
    'visitors_new', (select count(*) from public.bridle_visitors where first_seen >= now() - make_interval(days => greatest(p_days, 1))),
    'people', (select count(*) from public.bridle_people),
    'people_new', (select count(*) from public.bridle_people where first_seen >= now() - make_interval(days => greatest(p_days, 1))),
    'returning', (select count(*) from public.bridle_people where last_seen - first_seen > interval '1 day'),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', g::date, 'visitors', coalesce(v.n, 0), 'people', coalesce(p.n, 0)) order by g)
      from generate_series(
        (now() at time zone 'utc')::date - (greatest(p_days, 1) - 1),
        (now() at time zone 'utc')::date,
        interval '1 day') g
      left join (select (first_seen at time zone 'utc')::date d, count(*) n from public.bridle_visitors group by 1) v on v.d = g::date
      left join (select (first_seen at time zone 'utc')::date d, count(*) n from public.bridle_people group by 1) p on p.d = g::date
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object('source', x.s, 'visitors', x.v, 'people', x.p) order by x.v desc, x.p desc)
      from (
        with vs as (
          select coalesce(nullif(source, ''), nullif(referrer_host, ''), 'direct') s, count(*) v
          from public.bridle_visitors group by 1),
        ps as (
          select coalesce(nullif(source, ''), nullif(referrer_host, ''), 'direct') s, count(*) p
          from public.bridle_people group by 1)
        select coalesce(vs.s, ps.s) s, coalesce(vs.v, 0) v, coalesce(ps.p, 0) p
        from vs full join ps on vs.s = ps.s
        order by 2 desc, 3 desc limit 12
      ) x
    ), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(r))
      from (
        select account,
               coalesce(nullif(source, ''), nullif(referrer_host, ''), 'direct') as source,
               first_seen, last_seen, connects
        from public.bridle_people order by last_seen desc limit 500
      ) r
    ), '[]'::jsonb)
  )
$$;

revoke all on function public.bridle_insight_visit(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.bridle_insight_connect(text, text, boolean) from public, anon, authenticated;
revoke all on function public.bridle_insight_forget(text) from public, anon, authenticated;
revoke all on function public.bridle_insight_prune() from public, anon, authenticated;
revoke all on function public.bridle_insight_summary(integer) from public, anon, authenticated;
grant execute on function public.bridle_insight_visit(text, text, text, text, text, text) to service_role;
grant execute on function public.bridle_insight_connect(text, text, boolean) to service_role;
grant execute on function public.bridle_insight_forget(text) to service_role;
grant execute on function public.bridle_insight_prune() to service_role;
grant execute on function public.bridle_insight_summary(integer) to service_role;
grant execute on function public.bridle_stats(text, integer) to service_role;
