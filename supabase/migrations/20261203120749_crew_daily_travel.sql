begin;
set local lock_timeout = '5s';

-- NULL marks legacy reports that only carried a single distance. An empty
-- array explicitly records that the daily-travel editor contains no trips.
alter table public.timelogs add column travel jsonb;

create function private.normalize_timelog_travel(trips jsonb) returns jsonb
language plpgsql immutable strict set search_path = '' as $$
declare
  trip jsonb;
  distance numeric;
  normalized jsonb;
begin
  if jsonb_typeof(trips) <> 'array' or jsonb_array_length(trips) > 1000 then
    raise exception 'timelog_travel_invalid' using errcode='22023';
  end if;
  for trip in select value from jsonb_array_elements(trips) loop
    if jsonb_typeof(trip) <> 'object'
      or trip - array['date','vehicle','km'] <> '{}'::jsonb
      or jsonb_typeof(trip->'date') is distinct from 'string'
      or trip->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(trip->'vehicle') is distinct from 'string'
      or trip->>'vehicle' not in ('company','personal')
      or jsonb_typeof(trip->'km') is distinct from 'number' then
      raise exception 'timelog_travel_invalid' using errcode='22023';
    end if;
    perform (trip->>'date')::date;
    distance := (trip->>'km')::numeric;
    if distance <= 0 or distance > 99999999.99 or distance <> round(distance,2) then
      raise exception 'timelog_travel_invalid' using errcode='22023';
    end if;
  end loop;

  select coalesce(jsonb_agg(trip.value order by trip.value->>'date', trip.value->>'vehicle'), '[]'::jsonb)
  into normalized
  from jsonb_array_elements(trips) trip
  having count(*) = count(distinct (trip.value->>'date',trip.value->>'vehicle'));
  if normalized is null then raise exception 'timelog_travel_invalid' using errcode='22023'; end if;
  return normalized;
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
  raise exception 'timelog_travel_invalid' using errcode='22023';
end $$;

-- Runs alongside the existing timelog and shared-round guards. In review,
-- only the existing transaction-scoped correction capability may change travel.
create function private.guard_timelog_travel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous_travel jsonb;
  allowed_from date;
  allowed_to date;
begin
  if tg_op='UPDATE' then previous_travel:=old.travel; end if;
  if new.travel is null and previous_travel is null then return new; end if;
  if new.travel is null then
    raise exception 'timelog_travel_invalid' using errcode='22023';
  end if;
  if new.travel is distinct from previous_travel then
    new.travel:=private.normalize_timelog_travel(new.travel);
  end if;

  if new.travel is distinct from previous_travel then
    if tg_op='INSERT' then
      if auth.uid() is not null and new.status <> 'draft' then
        raise exception 'timelog_travel_locked' using errcode='42501';
      end if;
    elsif not (
      (old.status in ('draft','rejected') and new.status=old.status
        and (public.has_role(auth.uid(),'crew') and old.contractor_id=public.current_profile_id()
          or old.status='draft' and public.has_role(auth.uid(),'crewhead')))
      or exists(select 1 from private.shift_workflow_write_permits p
        where p.transaction_id=pg_current_xact_id() and p.actor_id=auth.uid() and p.timelog_id=old.id
          and p.operation='correct' and p.edit_days and p.from_status=old.status
          and p.to_status='pending_crew_confirmation' and new.status in (p.from_status,p.to_status))
    ) then
      raise exception 'timelog_travel_locked' using errcode='42501';
    end if;

    -- Recheck every new date against the event schedule or an explicit workday.
    -- A date already recorded remains valid if the planned dates later change.
    select e.date_from,coalesce(e.date_to,e.date_from) into allowed_from,allowed_to
    from public.events e where e.id=new.event_id;
    if exists (
      select 1
      from jsonb_to_recordset(new.travel) trip(date date)
      where (trip.date between allowed_from and allowed_to) is not true
        and not exists(select 1 from public.timelog_days d where d.timelog_id=new.id and d.date=trip.date)
        and not exists(select 1 from jsonb_to_recordset(previous_travel) prior(date date) where prior.date=trip.date)
    ) then raise exception 'timelog_travel_invalid' using errcode='22023'; end if;
  end if;

  -- Invoice items retain their numeric(10,2) distance capacity. The scalar
  -- distance remains independent for historical reports and mixed reports.
  if coalesce(new.km,0) < 0 or coalesce(new.km,0) + (
      select coalesce(sum(trip.km),0) from jsonb_to_recordset(new.travel) trip(km numeric)
    ) > 99999999.99 then
    raise exception 'timelog_travel_invalid' using errcode='22023';
  end if;
  return new;
end $$;

revoke all on function private.normalize_timelog_travel(jsonb),private.guard_timelog_travel()
 from public,anon,authenticated,service_role;
create trigger guard_timelog_travel before insert or update of travel,km on public.timelogs
 for each row execute function private.guard_timelog_travel();

create or replace function private.validate_shift_timelog_payload(p_timelogs jsonb,p_complete boolean) returns void
language plpgsql set search_path='' as $$
declare v_row jsonb; v_day jsonb; v_status public.timelog_status; v_days uuid[]:='{}'::uuid[]; v_day_id uuid;
begin
 if p_timelogs is null or jsonb_typeof(p_timelogs)<>'array' or jsonb_array_length(p_timelogs) not between 1 and 200 then
  raise exception 'shift_workflow_invalid' using errcode='22023';
 end if;
 for v_row in select value from jsonb_array_elements(p_timelogs) loop
  if jsonb_typeof(v_row)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(v_row-'travel') k)
    is distinct from array['days','event_id','expected_status','expected_updated_at','id','km','note']::text[] then
   raise exception 'shift_workflow_invalid' using errcode='22023';
  end if;
  if (v_row->>'id')::uuid is null or (v_row->>'event_id')::uuid is null
   or (v_row->>'expected_updated_at')::timestamptz is null or not isfinite((v_row->>'expected_updated_at')::timestamptz)
   or (v_row->>'expected_status')::public.timelog_status is null
   or jsonb_typeof(v_row->'km')<>'number' or (v_row->>'km')::numeric<0
   or jsonb_typeof(v_row->'note')<>'string' or jsonb_typeof(v_row->'days')<>'array'
   or jsonb_array_length(v_row->'days')>500 then raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
  v_status:=(v_row->>'expected_status')::public.timelog_status;
  if jsonb_array_length(v_row->'days')=0 and (p_complete or v_status<>'draft') then
   raise exception 'shift_workflow_incomplete' using errcode='22023';
  end if;
  for v_day in select value from jsonb_array_elements(v_row->'days') loop
   if jsonb_typeof(v_day)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(v_day) k)
    is distinct from array['date','day_type','id','meal','meals','note','time_from','time_to']::text[] then
    raise exception 'shift_workflow_day_invalid' using errcode='22023';
   end if;
   v_day_id:=(v_day->>'id')::uuid;
   if v_day_id is null or v_day_id=any(v_days) or nullif(v_day->>'date','') is null
    or not isfinite((v_day->>'date')::date) or (v_day->>'day_type')::public.timelog_type is null
    or (v_day->>'meal' is not null and v_day->>'meal' not in('obed','vecere'))
    or jsonb_typeof(v_day->'meals')<>'array'
    or exists(select 1 from jsonb_array_elements(v_day->'meals') m where jsonb_typeof(m)<>'string' or m#>>'{}' not in('obed','vecere'))
    or jsonb_typeof(v_day->'note') not in('null','string')
    or jsonb_typeof(v_day->'time_from') not in('null','string') or jsonb_typeof(v_day->'time_to') not in('null','string')
    or (nullif(v_day->>'time_from','') is not null and not public.is_valid_timelog_time(v_day->>'time_from'))
    or (nullif(v_day->>'time_to','') is not null and not public.is_valid_timelog_time(v_day->>'time_to')) then
    raise exception 'shift_workflow_day_invalid' using errcode='22023';
   end if;
   if p_complete and (not public.is_valid_timelog_time(v_day->>'time_from') or not public.is_valid_timelog_time(v_day->>'time_to')
    or (v_day->>'time_from')::time=(v_day->>'time_to')::time) then
    raise exception 'shift_workflow_incomplete' using errcode='22023';
   end if;
   v_days:=array_append(v_days,v_day_id);
  end loop;
 end loop;
 if jsonb_array_length(p_timelogs)<>(select count(distinct (x->>'id')::uuid) from jsonb_array_elements(p_timelogs) x)
  or jsonb_array_length(p_timelogs)<>(select count(distinct (x->>'event_id')::uuid) from jsonb_array_elements(p_timelogs) x) then
  raise exception 'shift_workflow_set_invalid' using errcode='22023';
 end if;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
 raise exception 'shift_workflow_invalid' using errcode='22023';
end $$;

create or replace function private.write_shift_timelog_payload(p_timelogs jsonb) returns void
language plpgsql set search_path='' as $$
declare v_row jsonb; v_id uuid; v_written integer;
begin
 for v_row in select value from jsonb_array_elements(p_timelogs) order by (value->>'id')::uuid loop
  v_id:=(v_row->>'id')::uuid;
  if exists(select 1 from public.timelog_days d join jsonb_array_elements(v_row->'days') x on d.id=(x->>'id')::uuid
    where d.timelog_id<>v_id) then raise exception 'shift_workflow_day_invalid' using errcode='22023'; end if;
  delete from public.timelog_days d where d.timelog_id=v_id
   and not exists(select 1 from jsonb_array_elements(v_row->'days') x where (x->>'id')::uuid=d.id);
  insert into public.timelog_days as target_day(id,timelog_id,date,time_from,time_to,day_type,note,meal,meals)
  select (x->>'id')::uuid,v_id,(x->>'date')::date,x->>'time_from',x->>'time_to',
   (x->>'day_type')::public.timelog_type,x->>'note',x->>'meal',array(select jsonb_array_elements_text(x->'meals'))
  from jsonb_array_elements(v_row->'days') x
  on conflict(id) do update set date=excluded.date,time_from=excluded.time_from,time_to=excluded.time_to,
   day_type=excluded.day_type,note=excluded.note,meal=excluded.meal,meals=excluded.meals
   where target_day.timelog_id=excluded.timelog_id;
  -- A concurrent insertion may be invisible to the ownership precheck yet win
  -- the unique-index wait. Check its parent atomically in ON CONFLICT and reject
  -- any skipped row, rolling back every preceding parent/day write in the batch.
  get diagnostics v_written=row_count;
  if v_written<>jsonb_array_length(v_row->'days') then raise exception 'shift_workflow_day_invalid' using errcode='22023'; end if;
  update public.timelogs
  set km=(v_row->>'km')::numeric, note=v_row->>'note', travel=coalesce(v_row->'travel',travel)
  where id=v_id;
 end loop;
end $$;

create function public.save_timelog_atomic(p_timelog_id uuid, p_event_id uuid, p_contractor_id uuid, p_expected_updated_at timestamp with time zone, p_expected_status public.timelog_status, p_km numeric, p_note text, p_status public.timelog_status, p_days jsonb, p_travel jsonb) returns jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_timelog public.timelogs%rowtype;
begin
  if auth.uid() is null then
    raise exception 'timelog_mutation_not_found' using errcode = '42501';
  end if;

  if p_event_id is null
    or p_contractor_id is null
    or p_km is null
    or p_km < 0
    or p_status is null
    or p_days is null
    or pg_catalog.jsonb_typeof(p_days) <> 'array' then
    raise exception 'timelog_mutation_invalid' using errcode = '22023';
  end if;

  -- Structural errors keep their generic contract regardless of target status.
  if exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_days) day
      where pg_catalog.jsonb_typeof(day) <> 'object'
        or nullif(day->>'date', '') is null
        or nullif(day->>'day_type', '') is null
        or day->>'day_type' not in ('pripravy', 'instal', 'provoz', 'deinstal')
    ) then
    raise exception 'timelog_mutation_invalid' using errcode = '22023';
  end if;

  begin
    perform (day->>'date')::date
    from pg_catalog.jsonb_array_elements(p_days) day;
  exception
    when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
      raise exception 'timelog_mutation_invalid' using errcode = '22023';
  end;

  -- Review/financial targets require actuals, while drafts may remain partial.
  if p_status in ('pending_ch', 'pending_coo', 'approved', 'invoiced', 'paid')
    and (pg_catalog.jsonb_array_length(p_days) = 0 or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_days) day
      where case
        when public.is_valid_timelog_time(day->>'time_from')
          and public.is_valid_timelog_time(day->>'time_to')
        then nullif(day->>'time_from', '')::time = nullif(day->>'time_to', '')::time
        else true
      end
    )) then
    raise exception 'timelog_incomplete' using errcode = '22023';
  end if;

  -- Empty draft payloads and malformed nonempty draft clocks remain prohibited.
  -- Run this after the strict check so every incomplete actual has the same token.
  if pg_catalog.jsonb_array_length(p_days) = 0 or exists (
    select 1 from pg_catalog.jsonb_array_elements(p_days) day
    where (nullif(day->>'time_from', '') is not null
        and not public.is_valid_timelog_time(day->>'time_from'))
      or (nullif(day->>'time_to', '') is not null
        and not public.is_valid_timelog_time(day->>'time_to'))
  ) then
    raise exception 'timelog_mutation_invalid' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_event_id::text || ':' || p_contractor_id::text, 0)
  );

  if p_timelog_id is null then
    if p_expected_updated_at is not null
      or p_expected_status is not null
      or p_status <> 'draft'::public.timelog_status then
      raise exception 'timelog_mutation_invalid' using errcode = '22023';
    end if;

    begin
      insert into public.timelogs (
        event_id,
        contractor_id,
        km,
        note,
        status
      ) values (
        p_event_id,
        p_contractor_id,
        p_km,
        coalesce(p_note, ''),
        'draft'::public.timelog_status
      )
      returning * into v_timelog;
    exception
      when unique_violation then
        raise exception 'timelog_mutation_conflict' using errcode = '40001';
    end;
  else
    if p_expected_updated_at is null or p_expected_status is null then
      raise exception 'timelog_mutation_invalid' using errcode = '22023';
    end if;

    select t.* into v_timelog
    from public.timelogs t
    where t.id = p_timelog_id
    for update;

    if not found then
      raise exception 'timelog_mutation_not_found' using errcode = 'P0002';
    end if;

    if v_timelog.event_id is distinct from p_event_id
      or v_timelog.contractor_id is distinct from p_contractor_id
      or v_timelog.updated_at is distinct from p_expected_updated_at
      or v_timelog.status is distinct from p_expected_status then
      raise exception 'timelog_mutation_conflict' using errcode = '40001';
    end if;

  end if;

  delete from public.timelog_days
  where timelog_id = v_timelog.id;

  if exists (
    select 1
    from public.timelog_days
    where timelog_id = v_timelog.id
  ) then
    raise exception 'timelog_mutation_not_found' using errcode = '42501';
  end if;

  insert into public.timelog_days (
    timelog_id,
    date,
    time_from,
    time_to,
    day_type,
    note,
    meal,
    meals
  )
  select
    v_timelog.id,
    (source.day->>'date')::date,
    source.day->>'time_from',
    source.day->>'time_to',
    (source.day->>'day_type')::public.timelog_type,
    nullif(pg_catalog.btrim(coalesce(source.day->>'note', '')), ''),
    source.day->'meals'->>0,
    array(select jsonb_array_elements_text(coalesce(source.day->'meals','[]'::jsonb)))
  from pg_catalog.jsonb_array_elements(p_days) with ordinality source(day, ordinal)
  order by
    (source.day->>'date')::date,
    nullif(source.day->>'time_from', '')::time,
    nullif(source.day->>'time_to', '')::time,
    source.day->>'day_type',
    coalesce(source.day->>'note', ''),
    source.ordinal;

  -- The proposed travel can refer to an explicit workday outside the planned
  -- range. Apply travel after the day rows and validate everything in this write.
  if p_timelog_id is not null or p_travel is not null then
    update public.timelogs
    set km = p_km,
      note = coalesce(p_note, ''),
      travel = coalesce(p_travel, travel)
    where id = v_timelog.id
    returning * into v_timelog;

    if not found then
      raise exception 'timelog_mutation_not_found' using errcode = 'P0002';
    end if;
  end if;

  if v_timelog.status is distinct from p_status then
    update public.timelogs
    set status = p_status
    where id = v_timelog.id
    returning * into v_timelog;

    if not found then
      raise exception 'timelog_mutation_conflict' using errcode = '40001';
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', v_timelog.id,
    'updated_at', v_timelog.updated_at,
    'status', v_timelog.status
  );
end;
$$;


create or replace function public.save_timelog_atomic(
 p_timelog_id uuid,p_event_id uuid,p_contractor_id uuid,p_expected_updated_at timestamptz,
 p_expected_status public.timelog_status,p_km numeric,p_note text,p_status public.timelog_status,p_days jsonb
) returns jsonb language sql security invoker set search_path='' as $$
 select public.save_timelog_atomic(p_timelog_id,p_event_id,p_contractor_id,p_expected_updated_at,p_expected_status,
  p_km,p_note,p_status,p_days,null::jsonb)
$$;

revoke all on function public.save_timelog_atomic(uuid,uuid,uuid,timestamptz,public.timelog_status,numeric,text,public.timelog_status,jsonb,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.save_timelog_atomic(uuid,uuid,uuid,timestamptz,public.timelog_status,numeric,text,public.timelog_status,jsonb,jsonb)
 to authenticated;

create or replace function private.shift_round_result(p_request_id uuid,p_workflow_id uuid,p_round_id uuid,p_ids uuid[]) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('request_id',p_request_id,'workflow_id',p_workflow_id,'round',(
  select jsonb_build_object('id',r.id,'workflow_id',r.workflow_id,'contractor_id',r.contractor_id,'status',r.status,
   'event_ids',(select jsonb_agg(i.event_id order by i.position) from public.shift_workflow_round_items i where i.round_id=r.id),
   'timelog_ids',(select jsonb_agg(i.timelog_id order by i.position) from public.shift_workflow_round_items i where i.round_id=r.id),
   'note',r.note,'updated_at',r.updated_at) from public.shift_workflow_rounds r where r.id=p_round_id),
  'timelogs',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'event_id',t.event_id,'contractor_id',t.contractor_id,
   'status',t.status,'updated_at',t.updated_at,'km',t.km,'note',t.note,'review_note',t.review_note,
   'crew_confirmation_snapshot',t.crew_confirmation_snapshot,'submitted_at',t.submitted_at,'approved_at',t.approved_at,
   'days',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'date',d.date,'time_from',d.time_from,'time_to',d.time_to,
    'day_type',d.day_type,'note',d.note,'meal',d.meal,'meals',d.meals) order by d.date,d.created_at,d.id)
    from public.timelog_days d where d.timelog_id=t.id),'[]'::jsonb),
   'approval',(select jsonb_build_object('id',a.id,'approval_round_id',a.approval_round_id,
    'status',a.status,'updated_at',a.updated_at,'approver_profile_id',a.approver_profile_id,'approver_user_id',a.approver_user_id)
    from public.timelog_approvals a where a.timelog_id=t.id and a.superseded_at is null))
    || case when t.crew_disputed_at is null then '{}'::jsonb else jsonb_build_object('crew_disputed_at',t.crew_disputed_at) end
    || case when t.travel is null then '{}'::jsonb else jsonb_build_object('travel',t.travel) end order by t.id)
   from public.timelogs t where t.id=any(p_ids)),'[]'::jsonb))
$$;

create or replace function private.timelog_revision_values(report jsonb) returns jsonb
language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'km', coalesce((report->>'km')::numeric, 0), 'note', coalesce(report->>'note', ''),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d->>'id', 'd', d->>'date', 'f', coalesce(d->>'time_from', ''),
      't', coalesce(d->>'time_to', ''), 'type', d->>'day_type', 'note', coalesce(d->>'note', ''),
      'meal', d->'meal', 'meals', d->'meals') order by position)
      from jsonb_array_elements(report->'days') with ordinality as days(d, position)), '[]'::jsonb)
  ) || case when report ? 'travel' and report->'travel'<>'null'::jsonb
    then jsonb_build_object('travel',report->'travel') else '{}'::jsonb end
$$;

-- Both correction RPCs acquire the same per-report transaction permit. The shared
-- RPC captures its before image ahead of the day writes; the single RPC supplies
-- it in the final status update. Append the after image only at the status change.
create or replace function private.record_timelog_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  operation_name text;
  snapshot jsonb := new.crew_confirmation_snapshot;
  previous jsonb;
  comparison jsonb;
  start_values jsonb;
  after_values jsonb;
  original_values jsonb;
  revisions jsonb;
  protected_keys constant text[] := array['presentation','confirmedAt','previousProposal','revisions','reason','disputeReason','travel'];
begin
  if tg_op = 'INSERT' then
    if snapshot ?| protected_keys or snapshot#>'{before,travel}' is not null then raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
    return new;
  end if;
  select p.operation into operation_name from private.shift_workflow_write_permits p
    where p.transaction_id = pg_current_xact_id() and p.actor_id = auth.uid()
      and p.timelog_id = old.id and p.from_status = old.status and new.status in (p.from_status, p.to_status);
  if operation_name = 'correct' then
    if snapshot is distinct from old.crew_confirmation_snapshot and snapshot is not null then
      start_values := private.timelog_revision_values(snapshot);
      previous := old.crew_confirmation_snapshot;
      original_values := coalesce(previous#>'{presentation,before}', previous->'before', private.timelog_revision_values(previous));
      revisions := coalesce(previous#>'{presentation,revisions}', '[]'::jsonb);
      comparison := jsonb_build_object('before', start_values, 'revisions', revisions, 'changedAt', clock_timestamp());
      if old.crew_disputed_at is not null and original_values is not null then
        if previous#>'{presentation,revisions}' is null then
          revisions := jsonb_build_array(jsonb_build_object('before', original_values, 'after', start_values));
        end if;
        comparison := comparison || jsonb_build_object('before', original_values, 'previousProposal', start_values, 'revisions', revisions);
      end if;
      snapshot := snapshot || jsonb_build_object('presentation', comparison);
    end if;
    if new.status = 'pending_crew_confirmation' and old.status <> new.status then
      comparison := snapshot->'presentation';
      start_values := private.timelog_revision_values(snapshot);
      select private.timelog_revision_values(jsonb_build_object('km', new.km, 'note', new.note, 'travel', new.travel,
        'days', coalesce(jsonb_agg(to_jsonb(d) order by d.date, d.created_at, d.id), '[]'::jsonb)))
        into after_values from public.timelog_days d where d.timelog_id = new.id;
      comparison := comparison || jsonb_build_object('reason', coalesce(new.review_note, ''), 'revisions',
        (comparison->'revisions') || jsonb_build_array(jsonb_build_object('before', start_values, 'after', after_values)));
      snapshot := snapshot || jsonb_build_object('presentation', comparison);
    end if;
    new.crew_confirmation_snapshot := snapshot;
  elsif operation_name in ('dispute','confirm') and old.status <> new.status and snapshot is not null then
    if snapshot ? 'before' then
      -- Older installations read the original UI format strictly. Convert to the
      -- supported server format before adding metadata to an existing proposal.
      comparison := snapshot;
      select jsonb_build_object('id',new.id,'event_id',new.event_id,'contractor_id',new.contractor_id,
        'km',snapshot#>'{before,km}','note',snapshot#>'{before,note}','days',coalesce(jsonb_agg(
          jsonb_build_object('id',coalesce(d->>'id',''),'date',d->>'d','time_from',d->>'f','time_to',d->>'t',
            'day_type',d->>'type','note',d->>'note','meal',d->>'meal','meals',coalesce(nullif(d->'meals','null'::jsonb),
              case when d->>'meal' is null then '[]'::jsonb else jsonb_build_array(d->>'meal') end)) order by position
        ),'[]'::jsonb)) into snapshot
        from jsonb_array_elements(comparison#>'{before,days}') with ordinality as days(d,position);
      if comparison#>'{before,travel}' is not null then
        snapshot := snapshot || jsonb_build_object('travel',comparison#>'{before,travel}');
      end if;
    else
      comparison := coalesce(snapshot->'presentation', jsonb_build_object(
        'before', private.timelog_revision_values(snapshot), 'changedAt', old.updated_at));
    end if;
    if operation_name = 'dispute' then
      -- Strip only the exact prefix added by the RPC, preserving multiline reasons.
      comparison := comparison || jsonb_build_object('reason', coalesce(old.review_note,''),
        'disputeReason', substr(new.review_note, char_length(concat_ws(E'\n', nullif(old.review_note,''), 'Crew: ')) + 1));
    else
      comparison := comparison || jsonb_build_object('confirmedAt', clock_timestamp());
    end if;
    new.crew_confirmation_snapshot := snapshot || jsonb_build_object('presentation', comparison);
  elsif new.status = 'rejected' and old.status <> new.status and snapshot = old.crew_confirmation_snapshot then
    new.crew_confirmation_snapshot := (snapshot #- '{presentation,confirmedAt}') - 'confirmedAt';
  elsif snapshot is distinct from old.crew_confirmation_snapshot
    and ((snapshot ?| protected_keys) or (old.crew_confirmation_snapshot ?| protected_keys)
      or snapshot#>'{before,travel}' is not null or old.crew_confirmation_snapshot#>'{before,travel}' is not null) then
    if operation_name = 'submit' and snapshot is null then
      -- A return and resubmission starts a fresh review but retains factual history.
      new.crew_confirmation_snapshot := old.crew_confirmation_snapshot #- '{presentation,confirmedAt}';
    else
      raise exception 'timelog_correction_unauthorized' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
-- Older installed clients validate the report receipt keys strictly. Keep the
-- stored receipt complete and project out travel only for older callers, even
-- on request replay. Their accepted nested revision schemas ignore extra keys.
create function private.shift_round_receipt(result jsonb, include_travel boolean) returns jsonb
language sql immutable strict set search_path='' as $$
 select case when include_travel then result else jsonb_set(result,'{timelogs}',coalesce((
  select jsonb_agg(report - 'travel' order by position)
  from jsonb_array_elements(result->'timelogs') with ordinality reports(report,position)
 ),'[]'::jsonb)) end
$$;

create function public.save_shift_workflow_drafts_atomic(
 p_request_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb,
 p_include_travel boolean,p_round_id uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select private.shift_round_receipt(private.save_shift_drafts_or_submit(
  p_request_id,p_round_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,false),coalesce(p_include_travel,false))
$$;

create or replace function public.save_shift_workflow_drafts_atomic(
 p_request_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb,p_round_id uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select public.save_shift_workflow_drafts_atomic(p_request_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,false,p_round_id)
$$;

create function public.submit_shift_workflow_round_atomic(
 p_request_id uuid,p_round_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb,
 p_include_travel boolean
) returns jsonb language sql security invoker set search_path='' as $$
 select private.shift_round_receipt(private.submit_shift_workflow_with_invoice(
  p_request_id,p_round_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,null,false),coalesce(p_include_travel,false))
$$;

create or replace function public.submit_shift_workflow_round_atomic(
 p_request_id uuid,p_round_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb
) returns jsonb language sql security invoker set search_path='' as $$
 select public.submit_shift_workflow_round_atomic(p_request_id,p_round_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,false)
$$;

create function public.submit_shift_workflow_invoice_atomic(
 p_request_id uuid,p_round_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb,
 p_attachment_id uuid,p_include_travel boolean
) returns jsonb language sql security invoker set search_path='' as $$
 select private.shift_round_receipt(private.submit_shift_workflow_with_invoice(
  p_request_id,p_round_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,p_attachment_id,true),coalesce(p_include_travel,false))
$$;

create or replace function public.submit_shift_workflow_invoice_atomic(
 p_request_id uuid,p_round_id uuid,p_workflow_id uuid,p_contractor_id uuid,p_anchor_event_id uuid,p_timelogs jsonb,p_attachment_id uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select public.submit_shift_workflow_invoice_atomic(p_request_id,p_round_id,p_workflow_id,p_contractor_id,p_anchor_event_id,p_timelogs,p_attachment_id,false)
$$;

create function public.transition_shift_workflow_round_atomic(
 p_request_id uuid,p_round_id uuid,p_expected_round_updated_at timestamptz,p_targets jsonb,p_action text,p_note text,
 p_affected_event_id uuid,p_corrections jsonb,p_include_travel boolean,p_billing_quote uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select private.shift_round_receipt(private.invoice_billing_transition_round(p_request_id,p_round_id,p_expected_round_updated_at,
  p_targets,p_action,p_note,p_affected_event_id,p_corrections,p_billing_quote),coalesce(p_include_travel,false))
$$;

create or replace function public.transition_shift_workflow_round_atomic(
 p_request_id uuid,p_round_id uuid,p_expected_round_updated_at timestamptz,p_targets jsonb,p_action text,p_note text,
 p_affected_event_id uuid,p_corrections jsonb,p_billing_quote uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select public.transition_shift_workflow_round_atomic(p_request_id,p_round_id,p_expected_round_updated_at,
  p_targets,p_action,p_note,p_affected_event_id,p_corrections,false,p_billing_quote)
$$;

create function public.transition_shift_workflow_invoice_atomic(
  p_request_id uuid,p_round_id uuid,p_expected_round_updated_at timestamptz,p_targets jsonb,p_action text,p_note text,
  p_affected_event_id uuid,p_corrections jsonb,p_attachment_id uuid,p_include_travel boolean,p_billing_quote uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_existing boolean;
begin
  if p_action is distinct from 'confirm' or p_billing_quote is not null then
    raise exception 'shift_invoice_attachment_not_eligible' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,721));
  v_existing:=exists(select 1 from public.shift_workflow_requests where request_id=p_request_id);
  v_result:=private.invoice_billing_transition_round(p_request_id,p_round_id,p_expected_round_updated_at,p_targets,p_action,p_note,p_affected_event_id,p_corrections,null);
  perform private.record_shift_invoice_choice(p_request_id,p_round_id,p_attachment_id,true,v_existing);
  return private.shift_round_receipt(v_result,p_include_travel);
end $$;

create or replace function public.transition_shift_workflow_invoice_atomic(
 p_request_id uuid,p_round_id uuid,p_expected_round_updated_at timestamptz,p_targets jsonb,p_action text,p_note text,
 p_affected_event_id uuid,p_corrections jsonb,p_attachment_id uuid,p_billing_quote uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select public.transition_shift_workflow_invoice_atomic(p_request_id,p_round_id,p_expected_round_updated_at,
  p_targets,p_action,p_note,p_affected_event_id,p_corrections,p_attachment_id,false,p_billing_quote)
$$;

revoke all on function private.shift_round_receipt(jsonb,boolean),
 public.save_shift_workflow_drafts_atomic(uuid,uuid,uuid,uuid,jsonb,boolean,uuid),
 public.submit_shift_workflow_round_atomic(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),
 public.submit_shift_workflow_invoice_atomic(uuid,uuid,uuid,uuid,uuid,jsonb,uuid,boolean),
 public.transition_shift_workflow_round_atomic(uuid,uuid,timestamptz,jsonb,text,text,uuid,jsonb,boolean,uuid),
 public.transition_shift_workflow_invoice_atomic(uuid,uuid,timestamptz,jsonb,text,text,uuid,jsonb,uuid,boolean,uuid)
 from public,anon,authenticated,service_role;
grant execute on function private.shift_round_receipt(jsonb,boolean),
 public.save_shift_workflow_drafts_atomic(uuid,uuid,uuid,uuid,jsonb,boolean,uuid),
 public.submit_shift_workflow_round_atomic(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),
 public.submit_shift_workflow_invoice_atomic(uuid,uuid,uuid,uuid,uuid,jsonb,uuid,boolean),
 public.transition_shift_workflow_round_atomic(uuid,uuid,timestamptz,jsonb,text,text,uuid,jsonb,boolean,uuid),
 public.transition_shift_workflow_invoice_atomic(uuid,uuid,timestamptz,jsonb,text,text,uuid,jsonb,uuid,boolean,uuid)
 to authenticated;

notify pgrst,'reload schema';
commit;
