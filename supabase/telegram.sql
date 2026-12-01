-- Telegram alert links. Run once in the Bridle Supabase project (SQL editor).
-- Row level security is on with no policies, so only the server's service-role key can read or write these.

create table if not exists bridle_tg_codes (
  code text primary key,
  account text not null,
  expires_at timestamptz not null
);

create table if not exists bridle_tg_links (
  account text primary key,
  chat_id bigint not null,
  username text,
  linked_at timestamptz not null default now()
);
create index if not exists bridle_tg_links_chat on bridle_tg_links (chat_id);

create table if not exists bridle_tg_sent (
  key text primary key,
  sent_at timestamptz not null default now()
);

alter table bridle_tg_codes enable row level security;
alter table bridle_tg_links enable row level security;
alter table bridle_tg_sent enable row level security;
