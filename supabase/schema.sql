-- VAAN Invoice — Supabase schema (run in the Supabase SQL editor)
-- Tables, RLS policies, and the finalize_invoice() function.
-- Financial year = April–March (India). Numbers: INV/<FY>/<SEQ>.

-- ============ profiles ============
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  business_name text,
  address text,
  gstin text,
  state text,
  phone text,
  email text,
  logo_url text,
  upi_id text,
  bank_details text,
  plan text default 'free' check (plan in ('free', 'starter', 'pro')),
  pro_expires_at timestamptz,
  language text default 'en' check (language in ('en', 'hi', 'it')),
  invoice_prefix text default 'INV',
  created_at timestamptz default now()
);
alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

-- ============ credits_ledger (append-only; balance = SUM(amount)) ============
create table if not exists public.credits_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount int not null,
  kind text not null check (kind in ('signup_grant', 'purchase', 'invoice', 'voice_topup', 'voice_use', 'pro_voice_reset')),
  invoice_id uuid,
  payment_id text,
  created_at timestamptz default now()
);
alter table public.credits_ledger enable row level security;
drop policy if exists "own ledger" on public.credits_ledger;
create policy "own ledger" on public.credits_ledger
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============ invoices ============
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  number text unique,
  fy text,
  seq int,
  status text default 'draft' check (status in ('draft', 'final', 'cancelled')),
  buyer_name text,
  buyer_address text,
  buyer_gstin text,
  buyer_state text,
  items jsonb default '[]'::jsonb,
  subtotal numeric default 0,
  cgst numeric default 0,
  sgst numeric default 0,
  igst numeric default 0,
  round_off numeric default 0,
  total numeric default 0,
  amount_words text,
  invoice_date date,
  due_date date,
  notes text,
  pdf_generated_at timestamptz,
  created_at timestamptz default now()
);
alter table public.invoices enable row level security;
drop policy if exists "own invoices" on public.invoices;
create policy "own invoices" on public.invoices
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============ payments ============
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cashfree_order_id text,
  cashfree_payment_id text,
  amount_paise int,
  credits int,
  kind text check (kind in ('starter', 'pro', 'voice_topup')),
  status text check (status in ('created', 'paid', 'failed')),
  created_at timestamptz default now()
);
alter table public.payments enable row level security;
drop policy if exists "own payments" on public.payments;
create policy "own payments" on public.payments
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============ invoice_counters (atomic per-user per-FY numbering) ============
create table if not exists public.invoice_counters (
  user_id uuid not null references auth.users (id) on delete cascade,
  fy text not null,
  last_seq int not null default 0,
  primary key (user_id, fy)
);
alter table public.invoice_counters enable row level security;
drop policy if exists "own counters" on public.invoice_counters;
create policy "own counters" on public.invoice_counters
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============ finalize_invoice(invoice_id) ============
-- Locks the counter row, assigns the next INV/<FY>/<SEQ>, marks the invoice
-- final, and deducts 1 credit in the same transaction.
-- Skips deduction for Pro plan and when the PDF was already generated
-- (re-downloads are free). Throws if a non-Pro user has no credits.
create or replace function public.finalize_invoice(p_invoice_id uuid)
returns text
language plpgsql
security definer
as $$
declare
  v_user uuid;
  v_fy text;
  v_seq int;
  v_number text;
  v_plan text;
  v_prefix text;
  v_balance int;
  v_already_generated timestamptz;
begin
  select user_id, fy, pdf_generated_at into v_user, v_fy, v_already_generated
  from public.invoices where id = p_invoice_id for update;

  if v_user is null then
    raise exception 'invoice not found';
  end if;
  if v_user <> auth.uid() then
    raise exception 'not your invoice';
  end if;
  if v_fy is null then
    raise exception 'invoice has no financial year';
  end if;

  -- Already finalised: return the existing number, deduct nothing.
  if v_already_generated is not null then
    select number into v_number from public.invoices where id = p_invoice_id;
    return v_number;
  end if;

  select plan, invoice_prefix into v_plan, v_prefix
  from public.profiles where id = v_user;

  -- Atomic counter increment (row locked for the transaction).
  insert into public.invoice_counters (user_id, fy, last_seq)
  values (v_user, v_fy, 1)
  on conflict (user_id, fy) do update set last_seq = public.invoice_counters.last_seq + 1
  returning last_seq into v_seq;

  v_number := coalesce(v_prefix, 'INV') || '/' || v_fy || '/' || lpad(v_seq::text, 4, '0');

  -- Credit deduction (non-Pro only): balance comes from the ledger.
  if coalesce(v_plan, 'free') <> 'pro' then
    select coalesce(sum(amount), 0) into v_balance
    from public.credits_ledger where user_id = v_user;
    if v_balance < 1 then
      raise exception 'no credits left';
    end if;
    insert into public.credits_ledger (user_id, amount, kind, invoice_id)
    values (v_user, -1, 'invoice', p_invoice_id);
  end if;

  update public.invoices
  set number = v_number, status = 'final', pdf_generated_at = now()
  where id = p_invoice_id;

  return v_number;
end;
$$;

-- ============ grant_signup_credits(user_id) ============
-- Call once right after signup (e.g. from the app or an auth hook):
-- grants exactly the 3 free credits. Safe to call twice (no double grant).
create or replace function public.grant_signup_credits(p_user uuid)
returns void
language plpgsql
security definer
as $$
begin
  if not exists (
    select 1 from public.credits_ledger
    where user_id = p_user and kind = 'signup_grant'
  ) then
    insert into public.credits_ledger (user_id, amount, kind)
    values (p_user, 3, 'signup_grant');
  end if;
end;
$$;
