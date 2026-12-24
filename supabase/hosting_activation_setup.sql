create table if not exists public.hosting_activations (
 order_id uuid primary key references public.website_orders(id),
 user_id uuid not null references auth.users(id),
 live_url text not null,
 domain text,
 status text not null check(status='active'),
 activated_at timestamptz not null default now()
);
alter table public.hosting_activations enable row level security;
revoke all on public.hosting_activations from anon, authenticated;
