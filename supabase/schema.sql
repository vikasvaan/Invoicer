-- VAAN Invoice — Supabase schema (run in the Supabase SQL editor)
-- Tables, RLS policies, and the finalize_invoice() function.
-- Financial year = April–March (India). Numbers: INV/<FY>/<SEQ>.
-- LIVE DB NOTE (2026-12-07, from dashboard Table Editor): the live project
-- already has coupon_redemptions, coupons, credit_ledger, invoices, payments,
-- profiles, voice_usage — plus products and templates (columns unknown, not
-- in this file). invoice_counters and finalize_invoice() below are NOT in the
-- live DB yet; run this file only for the missing pieces and the admin
-- policies, not to re-create tables that already exist.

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

-- ============ credit_ledger (append-only; balance = SUM(amount)) ============
create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount int not null,
  kind text not null check (kind in ('signup_grant', 'purchase', 'invoice', 'voice_topup', 'voice_use', 'pro_voice_reset')),
  invoice_id uuid,
  payment_id text,
  created_at timestamptz default now()
);
alter table public.credit_ledger enable row level security;
drop policy if exists "own ledger" on public.credit_ledger;
create policy "own ledger" on public.credit_ledger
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
    from public.credit_ledger where user_id = v_user;
    if v_balance < 1 then
      raise exception 'no credits left';
    end if;
    insert into public.credit_ledger (user_id, amount, kind, invoice_id)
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
    select 1 from public.credit_ledger
    where user_id = p_user and kind = 'signup_grant'
  ) then
    insert into public.credit_ledger (user_id, amount, kind)
    values (p_user, 3, 'signup_grant');
  end if;
end;
$$;

-- ================= v2 additions (VAAN Invoicer final blueprint) =================
-- Invoice vs Quotation, Paid / To Be Paid, transaction type, admin flag.
alter table public.invoices add column if not exists doc_type text default 'invoice' check (doc_type in ('invoice', 'quotation'));
alter table public.invoices add column if not exists payment_status text default 'paid' check (payment_status in ('paid', 'pending'));
alter table public.invoices add column if not exists transaction_type text default 'cash' check (transaction_type in ('cash', 'upi', 'card', 'others'));
alter table public.invoices add column if not exists buyer_mobile text;
alter table public.profiles add column if not exists is_admin boolean default false;
alter table public.profiles add column if not exists city text;
alter table public.profiles add column if not exists country text;
alter table public.profiles add column if not exists signing_authority text;
alter table public.profiles add column if not exists signature_data text; -- typed/drawn/uploaded signature (data URL or text)
alter table public.profiles add column if not exists custom_taxes jsonb default '[]'::jsonb; -- [{name, rate, side: 'client'|'owner'}]

-- ============ coupons (admin-created; soft-delete via deleted_at) ============
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  free_credits int default 0,
  percent_off int default 0,
  max_uses int,
  per_user_limit int,
  expires_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz default now()
);
alter table public.coupons enable row level security;
drop policy if exists "coupons readable by all logged-in users" on public.coupons;
create policy "coupons readable by all logged-in users" on public.coupons
  for select using (auth.uid() is not null);

-- ============ coupon_redemptions ============
create table if not exists public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz default now()
);
alter table public.coupon_redemptions enable row level security;
drop policy if exists "own redemptions" on public.coupon_redemptions;
create policy "own redemptions" on public.coupon_redemptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============ voice_usage (Pro: 100 voice invoices/month) ============
create table if not exists public.voice_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  invoice_id uuid,
  created_at timestamptz default now()
);
alter table public.voice_usage enable row level security;
drop policy if exists "own voice usage" on public.voice_usage;
create policy "own voice usage" on public.voice_usage
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());


-- ================= v3: admin read policies (for admin.html) =================
-- Admins (profiles.is_admin = true) can read all rows across tables.
-- Run this in Supabase SQL editor along with the rest of the schema.
-- Note: service_role bypasses RLS; these policies are for the admin's own login.
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_admin = true
  );
$$;

drop policy if exists "admins read all profiles" on public.profiles;
create policy "admins read all profiles" on public.profiles
  for select using (public.is_admin());
drop policy if exists "admins read all ledger" on public.credit_ledger;
create policy "admins read all ledger" on public.credit_ledger
  for select using (public.is_admin());
drop policy if exists "admins read all invoices" on public.invoices;
create policy "admins read all invoices" on public.invoices
  for select using (public.is_admin());
drop policy if exists "admins read all payments" on public.payments;
create policy "admins read all payments" on public.payments
  for select using (public.is_admin());
drop policy if exists "admins read all counters" on public.invoice_counters;
create policy "admins read all counters" on public.invoice_counters
  for select using (public.is_admin());
drop policy if exists "admins read all redemptions" on public.coupon_redemptions;
create policy "admins read all redemptions" on public.coupon_redemptions
  for select using (public.is_admin());
drop policy if exists "admins read all voice usage" on public.voice_usage;
create policy "admins read all voice usage" on public.voice_usage
  for select using (public.is_admin());
drop policy if exists "admins manage coupons" on public.coupons;
create policy "admins manage coupons" on public.coupons
  for all using (public.is_admin()) with check (public.is_admin());
