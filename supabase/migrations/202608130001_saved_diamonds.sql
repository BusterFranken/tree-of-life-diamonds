create table if not exists public.saved_diamonds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tracr_id text not null check (tracr_id ~ '^[a-z\d]{20,98}$'),
  snapshot jsonb not null,
  snapshot_status text not null check (snapshot_status in ('fresh', 'stale', 'restricted')),
  snapshot_fetched_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, tracr_id)
);

create index if not exists saved_diamonds_user_created_idx
  on public.saved_diamonds (user_id, created_at desc);

alter table public.saved_diamonds enable row level security;

create policy "customers select their saved diamonds"
  on public.saved_diamonds for select
  to authenticated
  using (auth.uid() = user_id);

create policy "customers insert their saved diamonds"
  on public.saved_diamonds for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "customers update their saved diamonds"
  on public.saved_diamonds for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "customers delete their saved diamonds"
  on public.saved_diamonds for delete
  to authenticated
  using (auth.uid() = user_id);
