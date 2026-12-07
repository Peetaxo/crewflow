create table private.crew_invoice_preferences (
  timelog_id uuid primary key references public.timelogs(id) on delete cascade,
  chosen_by uuid not null references auth.users(id) on delete cascade
);
alter table private.crew_invoice_preferences enable row level security;
revoke all on private.crew_invoice_preferences from public, anon, authenticated;

create function private.crew_invoice_preference_owner(p_timelog_ids uuid[]) returns uuid
language plpgsql set search_path = '' as $$
declare v_profile uuid := private.invoice_billing_actor('crew');
begin
  if cardinality(p_timelog_ids) is null or cardinality(p_timelog_ids) not between 1 and 1000
    or (select count(distinct id) from unnest(p_timelog_ids) as id) <> cardinality(p_timelog_ids) then
    raise exception 'invoice_billing_invalid_report_selection' using errcode = '22023';
  end if;
  if (select count(*) from public.timelogs
      where id = any(p_timelog_ids) and contractor_id = v_profile) <> cardinality(p_timelog_ids) then
    raise exception 'invoice_billing_unauthorized' using errcode = '42501';
  end if;
  return v_profile;
end
$$;

create function private.get_crew_invoice_preference(p_timelog_ids uuid[]) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform private.crew_invoice_preference_owner(p_timelog_ids);
  return exists(select 1 from private.crew_invoice_preferences
    where timelog_id = any(p_timelog_ids) and chosen_by = auth.uid());
end
$$;

create function private.set_crew_invoice_preference(p_timelog_ids uuid[], p_self_billing boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_profile uuid := private.crew_invoice_preference_owner(p_timelog_ids);
begin
  if p_self_billing is null then raise exception 'invoice_billing_invalid_preference' using errcode = '22023'; end if;
  perform id from public.timelogs
    where id = any(p_timelog_ids) and contractor_id = v_profile order by id for no key update;
  perform private.crew_invoice_preference_owner(p_timelog_ids);
  if p_self_billing then
    insert into private.crew_invoice_preferences(timelog_id, chosen_by)
    select id, auth.uid() from unnest(p_timelog_ids) as id
    on conflict (timelog_id) do update set chosen_by = excluded.chosen_by;
  else
    delete from private.crew_invoice_preferences where timelog_id = any(p_timelog_ids) and chosen_by = auth.uid();
  end if;
  return p_self_billing;
end
$$;

create function public.get_crew_invoice_preference(p_timelog_ids uuid[]) returns boolean
language sql set search_path = '' as $$ select private.get_crew_invoice_preference(p_timelog_ids) $$;
create function public.set_crew_invoice_preference(p_timelog_ids uuid[], p_self_billing boolean) returns boolean
language sql set search_path = '' as $$ select private.set_crew_invoice_preference(p_timelog_ids,p_self_billing) $$;

revoke all on function private.crew_invoice_preference_owner(uuid[]),
  private.get_crew_invoice_preference(uuid[]), private.set_crew_invoice_preference(uuid[],boolean),
  public.get_crew_invoice_preference(uuid[]), public.set_crew_invoice_preference(uuid[],boolean)
from public, anon, authenticated;
grant execute on function private.get_crew_invoice_preference(uuid[]), private.set_crew_invoice_preference(uuid[],boolean),
  public.get_crew_invoice_preference(uuid[]), public.set_crew_invoice_preference(uuid[],boolean) to authenticated;
