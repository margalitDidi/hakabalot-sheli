-- =====================================================
--  הקבלות שלי — מבנה מסד הנתונים ב-Supabase
--  להדביק הכול ב-SQL Editor ולהריץ (Run) פעם אחת
-- =====================================================

-- 1) רשימת המורשים: רק מיילים שמופיעים כאן יראו את הנתונים
create table if not exists public.team_members (
  email     text primary key,
  added_at  timestamptz default now()
);

-- ✏️ להחליף למיילים האמיתיים (את + האדם הנוסף)
insert into public.team_members (email) values
  ('your-email@example.com'),
  ('partner-email@example.com')
on conflict do nothing;

-- 2) פונקציה שבודקת אם המשתמש המחובר נמצא ברשימת המורשים
create or replace function public.is_member()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members
    where lower(email) = lower(auth.jwt() ->> 'email')
  );
$$;

-- 3) טבלת התנועות: כל הכנסה או הוצאה היא שורה אחת
create table if not exists public.transactions (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('income','expense')),
  tx_date         date not null default current_date,
  amount          numeric(12,2) not null check (amount >= 0),
  party           text,   -- ספק (בהוצאה) או לקוח (בהכנסה)
  category        text,
  description     text,
  doc_number      text,   -- מספר קבלה / חשבונית
  payment_method  text,
  file_path       text,   -- הנתיב של הקובץ ב-Storage
  created_by      uuid default auth.uid() references auth.users(id),
  created_by_email text default (auth.jwt() ->> 'email'),
  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

create index if not exists transactions_date_idx on public.transactions (tx_date);

-- עדכון אוטומטי של updated_at בכל עריכה
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists trg_touch on public.transactions;
create trigger trg_touch before update on public.transactions
for each row execute function public.touch_updated_at();

-- 4) אבטחה (RLS): רק מורשים יכולים לקרוא / לכתוב
alter table public.transactions enable row level security;
alter table public.team_members enable row level security;

drop policy if exists "members can do all" on public.transactions;
create policy "members can do all" on public.transactions
  for all to authenticated
  using (public.is_member()) with check (public.is_member());

drop policy if exists "members can read team" on public.team_members;
create policy "members can read team" on public.team_members
  for select to authenticated using (public.is_member());

-- 5) תיקייה פרטית לקבצים (קבלות בתמונה / PDF)
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

drop policy if exists "members read receipts"   on storage.objects;
drop policy if exists "members upload receipts" on storage.objects;
drop policy if exists "members update receipts" on storage.objects;
drop policy if exists "members delete receipts" on storage.objects;

create policy "members read receipts" on storage.objects
  for select to authenticated using (bucket_id = 'receipts' and public.is_member());
create policy "members upload receipts" on storage.objects
  for insert to authenticated with check (bucket_id = 'receipts' and public.is_member());
create policy "members update receipts" on storage.objects
  for update to authenticated using (bucket_id = 'receipts' and public.is_member());
create policy "members delete receipts" on storage.objects
  for delete to authenticated using (bucket_id = 'receipts' and public.is_member());
