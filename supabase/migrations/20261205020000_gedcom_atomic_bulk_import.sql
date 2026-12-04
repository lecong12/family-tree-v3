-- Atomic, large GEDCOM replacement for authenticated clan editors.
-- Keep the public RPC signature stable; the importer opts in through
-- payload.replace_existing so existing clients remain compatible.

-- Skip per-row audit writes during this transaction-local bulk operation.
-- Normal edits continue to use the original audit behavior.
create or replace function public.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
  declare
    e_type text;
    is_soft_delete boolean := false;
    v_clan uuid := case TG_OP when 'DELETE' then OLD.clan_id else NEW.clan_id end;
  begin
    -- Do not create thousands of per-row audit entries during one atomic
    -- GEDCOM replacement. The setting is transaction-local.
    if current_setting('app.bulk_import', true) = 'on' then
      return case TG_OP when 'DELETE' then OLD else NEW end;
    end if;

    -- Preserve the historical-import service-role exemption.
    if coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '') = 'service_role'
       and exists (select 1 from public.clans where id = v_clan and kind = 'historical')
    then
      return case TG_OP when 'DELETE' then OLD else NEW end;
    end if;

    e_type := case TG_TABLE_NAME
      when 'persons'  then 'person'
      when 'families' then 'family'
      when 'branches' then 'branch'
    end;

    if TG_OP = 'INSERT' then
      insert into public.audit_log(clan_id, entity_type, entity_id, action, before, after, changed_by)
      values (NEW.clan_id, e_type, NEW.id, 'insert', null, to_jsonb(NEW), auth.uid());
      return NEW;
    elsif TG_OP = 'UPDATE' then
      is_soft_delete := OLD.deleted_at is null and NEW.deleted_at is not null;
      if is_soft_delete then
        insert into public.audit_log(clan_id, entity_type, entity_id, action, before, after, changed_by)
        values (OLD.clan_id, e_type, OLD.id, 'delete', to_jsonb(OLD), null, auth.uid());
      else
        -- Keep the existing derived-column suppression behavior.
        if (to_jsonb(OLD) - 'generation' - 'full_name_unaccent' - 'search_text')
           = (to_jsonb(NEW) - 'generation' - 'full_name_unaccent' - 'search_text')
        then
          return NEW;
        end if;
        insert into public.audit_log(clan_id, entity_type, entity_id, action, before, after, changed_by)
        values (NEW.clan_id, e_type, NEW.id, 'update', to_jsonb(OLD), to_jsonb(NEW), auth.uid());
      end if;
      return NEW;
    elsif TG_OP = 'DELETE' then
      insert into public.audit_log(clan_id, entity_type, entity_id, action, before, after, changed_by)
      values (OLD.clan_id, e_type, OLD.id, 'delete', to_jsonb(OLD), null, auth.uid());
      return OLD;
    end if;
    return null;
  end;
$$;

-- Replace the earlier fast RPC with a variant that can replace the active
-- directory atomically and preserves all fields supported by ParsedIndi.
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

    -- Replacement and insertion share one transaction. Any error rolls back
    -- the soft-deletes too, leaving the previously active tree untouched.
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
