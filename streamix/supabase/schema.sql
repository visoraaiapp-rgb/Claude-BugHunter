-- STREAMIX : schéma Supabase (à exécuter dans SQL Editor > New query).
-- Les comptes eux-mêmes sont gérés par Supabase Auth (auth.users).

-- Droits Premium : écrits uniquement par le webhook Stripe (clé service), lus par l'utilisateur.
create table if not exists public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null,
  expires_at timestamptz,
  lifetime boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.entitlements enable row level security;
drop policy if exists "entitlements: lecture de son droit" on public.entitlements;
create policy "entitlements: lecture de son droit" on public.entitlements
  for select to authenticated using ((select auth.uid()) = user_id);

-- Achats : historique, une ligne par session Stripe (l'identifiant rend le webhook idempotent).
create table if not exists public.payments (
  id text primary key,
  user_id uuid references auth.users (id) on delete set null,
  plan text not null,
  amount integer not null,
  currency text not null default 'eur',
  created_at timestamptz not null default now()
);
create index if not exists payments_user_id_idx on public.payments (user_id);
alter table public.payments enable row level security;
drop policy if exists "payments: lecture de ses achats" on public.payments;
create policy "payments: lecture de ses achats" on public.payments
  for select to authenticated using ((select auth.uid()) = user_id);

-- État synchronisé : profils, Ma liste, progression, historique, réglages (un document JSON par compte).
create table if not exists public.user_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_state enable row level security;
drop policy if exists "user_state: lecture" on public.user_state;
drop policy if exists "user_state: création" on public.user_state;
drop policy if exists "user_state: modification" on public.user_state;
create policy "user_state: lecture" on public.user_state for select to authenticated using ((select auth.uid()) = user_id);
create policy "user_state: création" on public.user_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "user_state: modification" on public.user_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Limite la taille du document synchronisé (500 Ko) pour éviter les abus.
alter table public.user_state drop constraint if exists user_state_size;
alter table public.user_state add constraint user_state_size check (pg_column_size(data) < 512000);
