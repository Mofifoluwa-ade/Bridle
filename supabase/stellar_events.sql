-- Stellar policy-contract history. Soroban RPC keeps events for about 7 days; this keeps them for good.
-- Run once in the Bridle Supabase project (SQL editor). Row level security is on with no policies:
-- only the server's service-role key reads or writes. /api/stellar/index fills it (every 5 minutes,
-- from the scheduled workflow); /api/stellar/history serves it to the app. The events are public
-- on-chain data; nothing private is stored.

create table if not exists bridle_stellar_events (
  id text primary key,                 -- RPC event id (unique, stable)
  contract text not null,
  kind text not null,
  mandate_id bigint,
  ledger bigint not null,
  tx_hash text not null,
  data jsonb not null default '{}'::jsonb,
  indexed_at timestamptz not null default now()
);
create index if not exists bridle_stellar_events_contract_ledger on bridle_stellar_events (contract, ledger desc);
create index if not exists bridle_stellar_events_contract_mandate on bridle_stellar_events (contract, mandate_id, ledger desc);

-- Where the indexer stopped, per contract.
create table if not exists bridle_stellar_cursor (
  contract text primary key,
  cursor text,
  last_ledger bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table bridle_stellar_events enable row level security;
alter table bridle_stellar_cursor enable row level security;
grant select, insert, update, delete on bridle_stellar_events, bridle_stellar_cursor to service_role;
revoke all on bridle_stellar_events, bridle_stellar_cursor from anon, authenticated;
