-- ═══════════════════════════════════════════════════════════════
-- Spend tracker: run once in Supabase → SQL Editor. Safe to re-run.
-- ═══════════════════════════════════════════════════════════════

-- One row per transaction. Bank texts are kept raw; the app parses them and
-- stores only your corrections in `edits`.
create table if not exists public.spend_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source      text not null default 'manual' check (source in ('sms', 'paste', 'manual')),
  raw_text    text check (char_length(raw_text) <= 2000),
  sender      text,
  received_at timestamptz not null default now(),
  edits       jsonb not null default '{}'::jsonb
);
create index if not exists spend_entries_user_time on public.spend_entries (user_id, received_at desc);

-- Budget, currency and learned merchant → category rules.
create table if not exists public.spend_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data    jsonb not null default '{}'::jsonb
);

-- SHA-256 of the secret your iPhone Shortcut sends. The secret itself is never stored.
create table if not exists public.spend_tokens (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);

alter table public.spend_entries  enable row level security;
alter table public.spend_settings enable row level security;
alter table public.spend_tokens   enable row level security;

drop policy if exists own_rows on public.spend_entries;
create policy own_rows on public.spend_entries for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists own_rows on public.spend_settings;
create policy own_rows on public.spend_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists own_rows on public.spend_tokens;
create policy own_rows on public.spend_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.spend_entries, public.spend_settings, public.spend_tokens from anon;
grant select, insert, update, delete
  on public.spend_entries, public.spend_settings, public.spend_tokens to authenticated;

-- The only thing reachable without signing in. It can add a message for the
-- token's owner and nothing else: it cannot read, change or delete.
create or replace function public.ingest_sms(p_token text, p_body text, p_sender text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_body text := left(btrim(coalesce(p_body, ''), E' \t\r\n'), 2000);
begin
  select user_id into v_user from public.spend_tokens
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if v_user is null then
    raise exception 'invalid token' using errcode = '28000';
  end if;
  if v_body = '' then return 'empty'; end if;

  -- Never store one-time passcodes.
  if v_body ~* '(\m[0-9]{4,8}\M\s+is\s+(your|the)\M.{0,40}\m(otp|code|password|passcode)\M)|(\m(otp|code|password|passcode)\M\s*(is\M|:)\s*[0-9]{4,8}\M)|(\muse\s+[0-9]{4,8}\s+(as|to)\M)' then
    return 'ignored';
  end if;

  -- The Shortcut can fire twice for one text. Serialise per user, then dedupe.
  perform pg_advisory_xact_lock(hashtext(v_user::text));
  if exists (select 1 from public.spend_entries
              where user_id = v_user and raw_text = v_body
                and received_at > now() - interval '2 minutes') then
    return 'duplicate';
  end if;

  insert into public.spend_entries (user_id, source, raw_text, sender)
  values (v_user, 'sms', v_body, left(p_sender, 100));
  return 'saved';
end;
$$;

revoke all on function public.ingest_sms(text, text, text) from public;
grant execute on function public.ingest_sms(text, text, text) to anon, authenticated;
