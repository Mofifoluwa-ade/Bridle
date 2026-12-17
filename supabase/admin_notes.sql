-- The owner page's "Recent changes" and "Still to do" lists. Run once in the Bridle Supabase project.
-- Row level security is on with no policies: only the server's service-role key can read or write,
-- behind the owner passphrase. Edit rows here or from the owner page; no redeploy needed.

create table if not exists bridle_admin_notes (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('recent', 'todo')),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null default '' check (char_length(detail) <= 600),
  created_at timestamptz not null default now()
);
create index if not exists bridle_admin_notes_kind on bridle_admin_notes (kind, created_at desc);
alter table bridle_admin_notes enable row level security;

-- The lists as they stood when they moved out of the code, oldest first. Only on an empty table.
insert into bridle_admin_notes (kind, title, detail, created_at)
select kind, title, detail, now() - make_interval(mins => n) from (values
  ('recent', 'Stellar contract v2', 'Fees, watchers and freeze on the Stellar policy contract, plus a history indexer on Supabase.', 100),
  ('recent', 'Links contract', 'NEAR claim links moved to links.bridle.testnet, with a 2-day expiry, refunds, and the 6 older links imported into its history.', 99),
  ('recent', 'Stellar claim links', 'Money waits in a small Stellar account only the link opens. The sender can take it back until it is claimed.', 98),
  ('recent', 'Claim links in agent tools', 'The SDK and MCP server can read claim links on NEAR and Stellar: what happened to one, and the links an account made. Agents cannot make or cancel links.', 97),
  ('recent', 'Passkeys on NEAR', 'New NEAR accounts from a claim link can be backed up with a passkey and used with no wallet. Money and safety changes ask for the passkey again.', 96),
  ('recent', 'Claim link cost fix', 'The cost shown before sending a NEAR claim link now always matches what is charged, whichever contract makes the link.', 95),
  ('recent', 'Passkeys on Stellar', 'New Stellar accounts from a claim link can be backed up with a passkey, sign in with it, and sign every transaction with it, asking first.', 94),
  ('recent', 'Prices from Bridle''s server', 'XLM, NEAR and ETH dollar values come from Bridle''s own server first, so a phone network or region cannot hide them. With no price, the balance shows in XLM or NEAR.', 93),
  ('recent', 'Sends that fit the locked XLM', 'Stellar sends, payments, claim links and rule deposits now stop before signing when they would dip into the 1 XLM Stellar locks in every account, and say the most that can go.', 92),
  ('recent', 'Passkey sign-in without typing', 'The Passkey tab is one button: the device lists its Bridle passkeys by account, and the chosen passkey says which NEAR or Stellar account it backs up.', 91),
  ('recent', 'SDK and MCP 0.3.0 on npm', 'bridle-sdk and bridle-mcp 0.3.0 are published, with the claim link readers and the get_claim_link and list_claim_links tools.', 90),
  ('todo', 'Mainnet', 'Everything runs on testnets with test assets.', 60),
  ('todo', 'Solana signing', 'Planned, not built.', 59),
  ('todo', 'Independent audit', 'The self-audit is published; no audit firm has reviewed the contracts.', 58),
  ('todo', 'Stellar rules on the hosted MCP endpoint', 'Agents on Stellar still need the local MCP server or the SDK.', 57),
  ('todo', 'Stellar claim link totals', 'Stellar links have no shared index, so this page cannot count them across senders yet.', 56),
  ('todo', 'Test passkeys on real devices', 'Run the claim, back up and sign-in steps on a phone and once in Firefox, on both chains.', 55)
) as seed(kind, title, detail, n)
where not exists (select 1 from bridle_admin_notes);
