-- Rule nicknames, saved per wallet so they follow the owner across browsers. Run once in the Bridle Supabase project (SQL editor).
-- Row level security is on with no policies: only the server's service-role key can read or write.
-- Writes go through /api/rule-names, which requires a wallet signature naming the rule and the new name.

create table if not exists bridle_rule_names (
  account text not null,
  rule_id bigint not null,
  name text not null check (char_length(name) between 1 and 40),
  updated_at timestamptz not null default now(),
  primary key (account, rule_id)
);

alter table bridle_rule_names enable row level security;
grant select, insert, update, delete on bridle_rule_names to service_role;
revoke all on bridle_rule_names from anon, authenticated;
