-- Kệ Game: chạy toàn bộ file này một lần trong Supabase > SQL Editor.
-- Chạy lại nhiều lần cũng không mất dữ liệu.

create table if not exists public.games (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{1,60}$'),
  title       text not null check (char_length(title) between 1 and 120),
  genres      text[] not null default '{}',
  platform    text not null default '',
  version     text not null default '',
  size        text not null default '',
  description text not null default '' check (char_length(description) <= 4000),
  cover       text not null default '',
  links       jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  fav         boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Danh sách tài khoản được phép sửa. Chỉ thêm được từ SQL Editor.
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.games  enable row level security;
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

-- Quyền truy cập qua API
revoke all on public.games, public.admins from anon, authenticated;
grant select on public.games to anon, authenticated;
grant insert, update, delete on public.games to authenticated;
grant all on public.games, public.admins to service_role;
grant execute on function public.is_admin() to anon, authenticated;

-- Ai cũng xem được, chỉ quản trị được thêm, sửa, xoá
drop policy if exists "games_read"   on public.games;
drop policy if exists "games_insert" on public.games;
drop policy if exists "games_update" on public.games;
drop policy if exists "games_delete" on public.games;
create policy "games_read"   on public.games for select to anon, authenticated using (true);
create policy "games_insert" on public.games for insert to authenticated with check (public.is_admin());
create policy "games_update" on public.games for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "games_delete" on public.games for delete to authenticated using (public.is_admin());

-- Kho ảnh bìa: công khai để xem, tối đa 2 MB mỗi ảnh
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 2097152, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do nothing;

drop policy if exists "covers_admin" on storage.objects;
create policy "covers_admin" on storage.objects for all to authenticated
  using (bucket_id = 'covers' and public.is_admin())
  with check (bucket_id = 'covers' and public.is_admin());
