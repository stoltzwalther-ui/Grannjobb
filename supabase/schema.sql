-- Grannjobb: databasschema för Supabase
-- Kör hela filen i Supabase: SQL Editor -> New query -> klistra in -> Run.
--
-- Säkerhetsmodell:
--  * Alla (även utloggade) kan se jobben, men aldrig adress eller telefon.
--  * Adress och telefon ligger i job_private och syns bara för den som lagt
--    upp jobbet och för den ungdom som har bokat det.
--  * Ingen kan ändra jobb direkt. Alla statusändringar går via funktionerna
--    längre ner, som kontrollerar ålder, roll och vem som får göra vad.

-- ---------------------------------------------------------------------------
-- Tabeller
-- ---------------------------------------------------------------------------

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  role         text not null check (role in ('ungdom', 'bestallare')),
  birth_year   int  check (birth_year between 1900 and 2100),
  guardian_ok  boolean not null default false,
  created_at   timestamptz not null default now()
);

create table public.jobs (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 3 and 80),
  category    text not null check (category in (
                'Snöskottning', 'Gräsklippning', 'Lövkrattning', 'Hundpromenad',
                'Handla åt någon', 'Städning', 'Läxhjälp', 'Övrigt')),
  price       int  not null check (price between 20 and 5000),
  area        text not null check (char_length(area) between 2 and 40),
  job_date    date not null,
  duration    text not null check (duration in ('30 min', '1 timme', '2 timmar', 'Halv dag')),
  min_age     int  not null check (min_age in (13, 15, 16, 18)),
  description text not null default '' check (char_length(description) <= 500),
  status      text not null default 'open' check (status in ('open', 'taken', 'done', 'paid')),
  created_by  uuid not null references public.profiles (id) on delete cascade,
  taken_by    uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  taken_at    timestamptz,
  done_at     timestamptz,
  paid_at     timestamptz
);

create index jobs_status_idx on public.jobs (status, created_at desc);
create index jobs_created_by_idx on public.jobs (created_by);
create index jobs_taken_by_idx on public.jobs (taken_by);

create table public.job_private (
  job_id  uuid primary key references public.jobs (id) on delete cascade,
  address text not null check (char_length(address) between 3 and 120),
  phone   text not null check (char_length(phone) between 6 and 20)
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles    enable row level security;
alter table public.jobs        enable row level security;
alter table public.job_private enable row level security;

-- Inloggade ser varandras förnamn (för att veta vem som lagt upp/tagit ett jobb).
create policy "profiles_select" on public.profiles
  for select to authenticated using (true);

-- Man får bara byta sitt eget visningsnamn, inte roll eller födelseår.
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated, anon;
grant update (display_name) on public.profiles to authenticated;

-- Alla får se jobben.
create policy "jobs_select" on public.jobs
  for select to anon, authenticated using (true);

-- Adress och telefon: bara beställaren och den som bokat.
create policy "job_private_select" on public.job_private
  for select to authenticated using (
    exists (
      select 1 from public.jobs j
      where j.id = job_private.job_id
        and (j.created_by = auth.uid()
             or (j.taken_by = auth.uid() and j.status <> 'open'))
    )
  );

-- Inga insert/update/delete-policys på jobs och job_private:
-- allt sådant görs via funktionerna nedan.

-- ---------------------------------------------------------------------------
-- Skapa profil automatiskt när någon registrerar sig
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_year int;
begin
  begin
    v_year := nullif(meta ->> 'birth_year', '')::int;
  exception when others then
    v_year := null;
  end;

  insert into public.profiles (id, display_name, role, birth_year, guardian_ok)
  values (
    new.id,
    coalesce(nullif(left(trim(meta ->> 'display_name'), 40), ''), 'Granne'),
    case when meta ->> 'role' = 'ungdom' then 'ungdom' else 'bestallare' end,
    v_year,
    coalesce((meta ->> 'guardian_ok') = 'true', false)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Funktioner för allt som ändrar jobb
-- ---------------------------------------------------------------------------

create or replace function public.create_job(
  p_title text, p_category text, p_price int, p_area text, p_job_date date,
  p_duration text, p_min_age int, p_description text, p_address text, p_phone text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if p_job_date < current_date then
    raise exception 'date_in_past';
  end if;

  insert into public.jobs (title, category, price, area, job_date, duration, min_age, description, created_by)
  values (trim(p_title), p_category, p_price, trim(p_area), p_job_date, p_duration, p_min_age,
          coalesce(trim(p_description), ''), v_uid)
  returning id into v_id;

  insert into public.job_private (job_id, address, phone)
  values (v_id, trim(p_address), trim(p_phone));

  return v_id;
end;
$$;

create or replace function public.take_job(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_prof public.profiles;
  v_job  public.jobs;
  v_age  int;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select * into v_prof from public.profiles where id = v_uid;
  if v_prof.role is distinct from 'ungdom' then
    raise exception 'only_youth';
  end if;
  if v_prof.birth_year is null then
    raise exception 'missing_birth_year';
  end if;

  select * into v_job from public.jobs where id = p_job for update;
  if not found or v_job.status <> 'open' then
    raise exception 'not_available';
  end if;
  if v_job.created_by = v_uid then
    raise exception 'own_job';
  end if;

  -- Ålder det år jobbet utförs (samma princip som Arbetsmiljöverket använder).
  v_age := extract(year from v_job.job_date)::int - v_prof.birth_year;
  if v_age < v_job.min_age then
    raise exception 'too_young';
  end if;
  if v_age < 16 and not v_prof.guardian_ok then
    raise exception 'needs_guardian';
  end if;

  update public.jobs
     set status = 'taken', taken_by = v_uid, taken_at = now()
   where id = p_job;
end;
$$;

create or replace function public.cancel_job(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.jobs
     set status = 'open', taken_by = null, taken_at = null
   where id = p_job and taken_by = auth.uid() and status = 'taken';
  if not found then
    raise exception 'not_allowed';
  end if;
end;
$$;

create or replace function public.complete_job(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.jobs
     set status = 'done', done_at = now()
   where id = p_job and taken_by = auth.uid() and status = 'taken';
  if not found then
    raise exception 'not_allowed';
  end if;
end;
$$;

create or replace function public.mark_paid(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.jobs
     set status = 'paid', paid_at = now()
   where id = p_job and created_by = auth.uid() and status = 'done';
  if not found then
    raise exception 'not_allowed';
  end if;
end;
$$;

create or replace function public.delete_job(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.jobs
   where id = p_job and created_by = auth.uid() and status = 'open';
  if not found then
    raise exception 'not_allowed';
  end if;
end;
$$;

revoke execute on function public.create_job(text, text, int, text, date, text, int, text, text, text) from public, anon;
revoke execute on function public.take_job(uuid)     from public, anon;
revoke execute on function public.cancel_job(uuid)   from public, anon;
revoke execute on function public.complete_job(uuid) from public, anon;
revoke execute on function public.mark_paid(uuid)    from public, anon;
revoke execute on function public.delete_job(uuid)   from public, anon;
revoke execute on function public.handle_new_user()  from public, anon, authenticated;

grant execute on function public.create_job(text, text, int, text, date, text, int, text, text, text) to authenticated;
grant execute on function public.take_job(uuid)     to authenticated;
grant execute on function public.cancel_job(uuid)   to authenticated;
grant execute on function public.complete_job(uuid) to authenticated;
grant execute on function public.mark_paid(uuid)    to authenticated;
grant execute on function public.delete_job(uuid)   to authenticated;

-- ---------------------------------------------------------------------------
-- Realtid: listan uppdateras direkt när någon lägger upp eller tar ett jobb
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table public.jobs;
