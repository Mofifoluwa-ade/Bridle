-- Passkey backups of NEAR account keys. Run once in the Bridle Supabase project (SQL editor).
-- Row level security is on with no policies: only the server's service-role key can read or write.
-- `blob` is the key encrypted by the person's passkey, then encrypted again with PASSKEY_AT_REST_KEY.
-- Bridle cannot read the key: only the passkey can unwrap the inner layer.

create table if not exists bridle_passkeys (
  credential_id text primary key,
  account text not null,
  public_key text not null,
  counter bigint not null default 0,
  blob text not null,
  -- The account key this backup holds (ed25519:…), so a backup whose key was removed from the account reads as out of date.
  key_public text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists bridle_passkeys_account on bridle_passkeys (account);

-- One-time challenge nonces, kept until they expire.
create table if not exists bridle_passkey_used (
  nonce text primary key,
  expires_at timestamptz not null
);

-- Rate limits: one row per bucket (credential or IP) and window.
create table if not exists bridle_passkey_limits (
  bucket text primary key,
  hits integer not null default 0,
  reset_at timestamptz not null
);

alter table bridle_passkeys enable row level security;
alter table bridle_passkey_used enable row level security;
alter table bridle_passkey_limits enable row level security;
grant select, insert, update, delete on bridle_passkeys, bridle_passkey_used, bridle_passkey_limits to service_role;
revoke all on bridle_passkeys, bridle_passkey_used, bridle_passkey_limits from anon, authenticated;

-- Spend a challenge nonce. False if it was already spent. Clears expired nonces as it goes.
create or replace function bridle_passkey_use_nonce(p_nonce text, p_expires timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from bridle_passkey_used where expires_at < now();
  delete from bridle_passkey_limits where reset_at < now() - interval '1 day';
  insert into bridle_passkey_used (nonce, expires_at) values (p_nonce, p_expires);
  return true;
exception when unique_violation then
  return false;
end $$;

-- Count one hit against a bucket. False once the bucket is over `p_max` in the current window.
create or replace function bridle_passkey_hit(p_bucket text, p_max integer, p_window_secs integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into bridle_passkey_limits as l (bucket, hits, reset_at)
    values (p_bucket, 1, now() + make_interval(secs => p_window_secs))
  on conflict (bucket) do update
    set hits = case when l.reset_at < now() then 1 else l.hits + 1 end,
        reset_at = case when l.reset_at < now() then now() + make_interval(secs => p_window_secs) else l.reset_at end
  returning hits into n;
  return n <= p_max;
end $$;

revoke all on function bridle_passkey_use_nonce(text, timestamptz) from public, anon, authenticated;
revoke all on function bridle_passkey_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function bridle_passkey_use_nonce(text, timestamptz) to service_role;
grant execute on function bridle_passkey_hit(text, integer, integer) to service_role;
