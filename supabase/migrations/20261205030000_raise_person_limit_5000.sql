-- Raise the person cap to 5,000 for existing and future clans.
-- Migration runs with database-owner privileges, so the platform-admin-only
-- protection trigger does not block this controlled administrative change.

alter table public.clans
  alter column max_persons set default 5000;

update public.clans
set max_persons = 5000
where max_persons < 5000;

-- Keep ordinary single-person inserts consistent with the new default.
create or replace function public.enforce_max_persons()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    current_count int;
    clan_limit int;
  begin
    if current_setting('app.bulk_import', true) = 'on' then
      return new;
    end if;

    perform pg_advisory_xact_lock(
      hashtext('max_persons:' || new.clan_id::text)::bigint
    );

    select count(*) into current_count
      from public.persons
      where clan_id = new.clan_id and deleted_at is null;

    select max_persons into clan_limit
      from public.clans
      where id = new.clan_id;

    if current_count >= coalesce(clan_limit, 5000) then
      raise exception 'Clan has reached max_persons limit (%)', coalesce(clan_limit, 5000)
        using errcode = 'check_violation';
    end if;

    return new;
  end;
  $$;

-- Keep the bulk GEDCOM importer consistent with the 5,000-person cap.
create or replace function public.bulk_import_persons(
  target_clan uuid,
  payload jsonb,
  p_finalize boolean default true
)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    caller uuid := auth.uid();
    persons_arr jsonb := coalesce(payload->'persons', '[]'::jsonb);
    families_arr jsonb := coalesce(payload->'families', '[]'::jsonb);
    branches_arr jsonb := coalesce(payload->'branches', '[]'::jsonb);
    persons_to_add int := jsonb_array_length(persons_arr);
    current_count int;
    clan_limit int;
  begin
    if caller is null then
      raise exception 'Not authenticated' using errcode = '42501';
    end if;
    if not public.can_edit_clan(target_clan) then
      raise exception 'Not allowed to edit this clan' using errcode = '42501';
    end if;

    perform pg_advisory_xact_lock(
      hashtext('max_persons:' || target_clan::text)::bigint
    );
    perform set_config('app.bulk_import', 'on', true);
    set constraints all deferred;

    if coalesce((payload->>'replace_existing')::boolean, false) then
      update public.families set deleted_at = now()
        where clan_id = target_clan and deleted_at is null;
      update public.persons set deleted_at = now()
        where clan_id = target_clan and deleted_at is null;
      update public.branches set deleted_at = now()
        where clan_id = target_clan and deleted_at is null;
    end if;

    select count(*) into current_count
      from public.persons
      where clan_id = target_clan and deleted_at is null;
    select max_persons into clan_limit
      from public.clans where id = target_clan;

    if current_count + persons_to_add > coalesce(clan_limit, 5000) then
      raise exception
        'Import would exceed max_persons (% existing + % new > %)',
        current_count, persons_to_add, coalesce(clan_limit, 5000)
        using errcode = 'check_violation';
    end if;

    insert into public.branches(id, clan_id, name)
    select (b->>'id')::uuid, target_clan, b->>'name'
      from jsonb_array_elements(branches_arr) as b
      on conflict (id) do nothing;

    insert into public.families(id, clan_id, husband_id, wife_id, union_type)
    select
      (f->>'id')::uuid,
      target_clan,
      nullif(f->>'husband_id', '')::uuid,
      nullif(f->>'wife_id', '')::uuid,
      coalesce(nullif(f->>'union_type', ''), 'marriage')
      from jsonb_array_elements(families_arr) as f
      on conflict (id) do update
        set husband_id = excluded.husband_id,
            wife_id = excluded.wife_id,
            union_type = excluded.union_type;

    insert into public.persons(
      id, clan_id, full_name, gender, is_living, is_root,
      birth_date, birth_date_precision, death_date, death_date_precision,
      birth_place, burial_place, courtesy_name, nickname, posthumous_name, bio,
      birth_lunar_year, birth_lunar_month, birth_lunar_day,
      death_lunar_year, death_lunar_month, death_lunar_day,
      death_anniv_lunar_month, death_anniv_lunar_day,
      branch_id, birth_family_id
    )
    select
      (p->>'id')::uuid,
      target_clan,
      coalesce(nullif(p->>'full_name', ''), '—'),
      coalesce(nullif(p->>'gender', ''), 'M'),
      coalesce((p->>'is_living')::boolean, true),
      coalesce((p->>'is_root')::boolean, false),
      nullif(p->>'birth_date', '')::date,
      nullif(p->>'birth_date_precision', ''),
      nullif(p->>'death_date', '')::date,
      nullif(p->>'death_date_precision', ''),
      nullif(p->>'birth_place', ''),
      nullif(p->>'burial_place', ''),
      nullif(p->>'courtesy_name', ''),
      nullif(p->>'nickname', ''),
      nullif(p->>'posthumous_name', ''),
      nullif(p->>'bio', ''),
      nullif(p->>'birth_lunar_year', '')::integer,
      nullif(p->>'birth_lunar_month', '')::integer,
      nullif(p->>'birth_lunar_day', '')::integer,
      nullif(p->>'death_lunar_year', '')::integer,
      nullif(p->>'death_lunar_month', '')::integer,
      nullif(p->>'death_lunar_day', '')::integer,
      nullif(p->>'death_anniv_lunar_month', '')::integer,
      nullif(p->>'death_anniv_lunar_day', '')::integer,
      nullif(p->>'branch_id', '')::uuid,
      nullif(p->>'birth_family_id', '')::uuid
      from jsonb_array_elements(persons_arr) as p
      on conflict (id) do nothing;

    if p_finalize then
      update public.clans
        set person_count = (
          select count(*) from public.persons
          where clan_id = target_clan and deleted_at is null
        )
        where id = target_clan;
      perform public.recompute_generation_for_clan(target_clan);
    end if;

    return jsonb_build_object(
      'imported_branches', jsonb_array_length(branches_arr),
      'imported_families', jsonb_array_length(families_arr),
      'imported_persons', persons_to_add
    );
  end;
  $$;

revoke execute on function public.bulk_import_persons(uuid, jsonb, boolean) from public;
grant execute on function public.bulk_import_persons(uuid, jsonb, boolean) to authenticated;
