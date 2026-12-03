begin;
set local lock_timeout = '5s';

-- Historical returns have no reliable attribution. Record the stage atomically from
-- now on, retaining it while Crew edits a returned report and clearing it on submit.
alter table public.timelogs add column returned_by_role text
  check (returned_by_role is null or (returned_by_role in ('crewhead', 'coo') and status = 'rejected'));

create function private.record_timelog_return_role() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.returned_by_role is not null then
      raise exception 'timelog_return_role_read_only' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.returned_by_role is distinct from old.returned_by_role then
    raise exception 'timelog_return_role_read_only' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    new.returned_by_role := case
      when new.status = 'rejected' and old.status = 'pending_ch' then 'crewhead'
      when new.status = 'rejected' and old.status = 'pending_coo' then 'coo'
    end;
  end if;
  return new;
end $$;

revoke all on function private.record_timelog_return_role() from public, anon, authenticated;
create trigger zz_record_timelog_return_role before insert or update of status, returned_by_role
  on public.timelogs for each row execute function private.record_timelog_return_role();
commit;
