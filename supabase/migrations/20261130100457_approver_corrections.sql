begin;
set local lock_timeout='5s';
alter table public.timelogs add column crew_disputed_at timestamptz;

alter table public.events add column allow_approver_timelog_edits boolean not null default false;

create function private.guard_event_approver_grant() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_approver uuid := case when new.contact_approves_hours then new.contact_profile_id else new.timelog_approver_profile_id end;
begin
 if tg_op='UPDATE' and not coalesce(public.has_role(auth.uid(),'crewhead'),false) then
  if (case when old.contact_approves_hours then old.contact_profile_id else old.timelog_approver_profile_id end)
      is distinct from v_approver then new.allow_approver_timelog_edits:=false;
  elsif old.allow_approver_timelog_edits is distinct from new.allow_approver_timelog_edits then
   raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
 end if;
 if new.allow_approver_timelog_edits and (v_approver is null or (tg_op='INSERT' and not coalesce(public.has_role(auth.uid(),'crewhead'),false))) then
  raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function private.guard_event_approver_grant() from public, anon, authenticated;
create trigger guard_event_approver_grant before insert or update on public.events
 for each row execute function private.guard_event_approver_grant();

create function private.assigned_coo_can_correct(p_id uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from public.timelogs t join public.events e on e.id=t.event_id
  join public.timelog_approvals a on a.timelog_id=t.id and a.superseded_at is null and a.status='pending'
  where t.id=p_id and t.status='pending_coo' and e.allow_approver_timelog_edits
  and a.approver_profile_id=case when e.contact_approves_hours then e.contact_profile_id else e.timelog_approver_profile_id end
  and a.approver_user_id=auth.uid() and a.approver_profile_id=public.current_profile_id()
  and public.has_role(auth.uid(),'coo'));
$$;

-- A manager keeps each crew-authored note attached to its original time entry.
create function private.check_correction_notes(p_reports jsonb) returns void
language plpgsql set search_path='' as $$
begin
 if exists(select 1 from jsonb_array_elements(p_reports) r join public.timelogs t on t.id=(r->>'id')::uuid
  where coalesce(t.note,'')<>coalesce(r->>'note','') or exists(
   select 1 from (select d.id,d.note from public.timelog_days d where d.timelog_id=t.id) d
   full join jsonb_array_elements(r->'days') x on d.id=(x->>'id')::uuid
   where coalesce(d.note,'')<>coalesce(x->>'note',''))) then
   raise exception 'timelog_crew_note_read_only' using errcode='22023';
 end if;
end $$;

-- Only the checked, transaction-scoped lifecycle functions can issue these permits.
create function private.is_correction_write(p_old public.timelogs,p_new public.timelogs) returns boolean
language sql stable set search_path='' as $$
 select p_old.id=p_new.id and p_old.event_id=p_new.event_id and p_old.contractor_id=p_new.contractor_id
  and p_old.created_at=p_new.created_at and exists(select 1 from private.shift_workflow_write_permits p
  where p.transaction_id=pg_current_xact_id() and p.actor_id=auth.uid() and p.timelog_id=p_old.id
   and p.from_status=p_old.status and p_new.status in(p.from_status,p.to_status)
   and ((p.operation='correct' and p.edit_days and p.to_status='pending_crew_confirmation')
    or (p.operation in('confirm','dispute') and p.from_status='pending_crew_confirmation')));
$$;
revoke all on function private.assigned_coo_can_correct(uuid), private.check_correction_notes(jsonb),
 private.is_correction_write(public.timelogs,public.timelogs) from public,anon,authenticated;
alter table private.shift_workflow_write_permits drop constraint shift_workflow_write_permits_operation_check;
alter table private.shift_workflow_write_permits add check(operation in ('save','submit','correct','confirm','dispute','handoff','approve','return'));

CREATE OR REPLACE FUNCTION public.enforce_timelog_update_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if private.is_correction_write(old,new) then return new; end if;
 if old.status='pending_crew_confirmation' and new.status<>old.status
   and exists(select 1 from public.timelog_approvals a where a.timelog_id=old.id and a.superseded_at is null and a.status='pending') then
  raise exception 'timelog_correction_confirmation_required' using errcode='42501'; end if;
 if private.invoice_billing_allow_distance_repair(old,new) then return new; end if;
 if old.status='approved' and new.status='invoiced'
  and (to_jsonb(new)-array['status','updated_at'])=(to_jsonb(old)-array['status','updated_at'])
  and exists(select 1 from private.invoice_billing_write_permits p
   join public.invoice_timelogs l on l.invoice_id=p.invoice_id and l.timelog_id=p.timelog_id
   join public.invoices i on i.id=p.invoice_id and i.billing_statement_id is not null
   where p.transaction_id=pg_current_xact_id() and p.timelog_id=old.id and p.actor_id is not distinct from auth.uid()) then return new; end if;
 if old.status='approved' and new.status='invoiced' then raise exception 'invoice_billing_statement_confirmation_required' using errcode='42501'; end if;
 if auth.uid() is null then raise exception 'Timelog update requires authentication.' using errcode='42501'; end if;
 if new.id is distinct from old.id or new.event_id is distinct from old.event_id
  or new.contractor_id is distinct from old.contractor_id or new.created_at is distinct from old.created_at then
  raise exception 'Timelog identity fields cannot be changed.' using errcode='42501';
 end if;
 if public.has_role(auth.uid(),'crewhead') and old.status='pending_ch'
  and new.status in('pending_ch','pending_crew_confirmation') and exists(
   select 1 from private.shift_workflow_write_permits p where p.transaction_id=pg_current_xact_id()
    and p.actor_id=auth.uid() and p.timelog_id=old.id and p.operation='correct'
    and p.from_status='pending_ch' and p.to_status='pending_crew_confirmation' and p.edit_days
  ) then return new; end if;
 if current_setting('crewflow.approved_timelog_import',true)='on' and public.has_role(auth.uid(),'coo')
  and old.status in('draft','rejected','pending_coo') and new.status in(old.status,'approved') then return new; end if;
 if public.has_role(auth.uid(),'crew') and old.contractor_id=public.current_profile_id()
  and old.status in('draft','rejected','pending_crew_confirmation')
  and new.status in('draft','rejected','pending_crew_confirmation','pending_ch') then return new; end if;
 if public.has_role(auth.uid(),'crewhead') and (
  (old.status='draft' and new.status in('draft','pending_ch'))
  or (old.status='pending_ch' and new.status in('pending_ch','pending_coo','rejected'))
 ) then return new; end if;
 if public.has_role(auth.uid(),'coo') and new.id is not distinct from old.id
  and new.event_id is not distinct from old.event_id and new.contractor_id is not distinct from old.contractor_id
  and new.km is not distinct from old.km and new.note is not distinct from old.note and new.created_at is not distinct from old.created_at
  and ((old.status='pending_coo' and new.status in('approved','rejected'))
   or (old.status='approved' and new.status in('invoiced','paid'))
   or (old.status='invoiced' and new.status in('approved','paid'))) then return new; end if;
 raise exception 'Timelog update is not allowed for this role and status.' using errcode='42501';
end $function$;

create or replace function private.guard_targeted_timelog_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_profile_id uuid;
  v_approval public.timelog_approvals%rowtype;
  v_has_history boolean;
begin
  if private.is_correction_write(old,new) then return new; end if;
  select exists (
    select 1 from public.timelog_approvals a where a.timelog_id = old.id
  ) into v_has_history;

  select p.id into v_actor_profile_id
  from public.profiles p
  where p.user_id = auth.uid();

  -- Every new CH handoff must have been staged by the targeted RPC. Existing
  -- zero-history pending_coo rows remain legacy only after they already exist.
  if old.status = 'pending_ch'::public.timelog_status
    and new.status = 'pending_coo'::public.timelog_status then
    select a.* into v_approval
    from public.timelog_approvals a
    where a.timelog_id = old.id
      and a.superseded_at is null
      and a.status = 'pending';

    if not found
      or auth.uid() is null
      or v_actor_profile_id is null
      or v_approval.requested_by_profile_id <> v_actor_profile_id
      or v_approval.requested_by_user_id <> auth.uid()
      or not public.has_role(auth.uid(), 'crewhead'::public.app_role)
      or new.id is distinct from old.id
      or new.event_id is distinct from old.event_id
      or new.contractor_id is distinct from old.contractor_id
      or new.km is distinct from old.km
      or new.note is distinct from old.note
      or new.submitted_at is distinct from old.submitted_at
      or new.approved_at is distinct from old.approved_at
      or new.created_at is distinct from old.created_at
      or new.crew_confirmation_snapshot is distinct from old.crew_confirmation_snapshot
      or new.review_note is distinct from old.review_note then
      raise exception 'timelog_approval_unauthorized' using errcode = '42501';
    end if;

    return new;
  end if;

  if not v_has_history then
    return new;
  end if;

  -- Explicit post-approval billing transitions retain their established path.
  if old.status in (
    'approved'::public.timelog_status,
    'invoiced'::public.timelog_status,
    'paid'::public.timelog_status
  ) then
    return new;
  end if;

  if pg_catalog.current_setting('crewflow.approved_timelog_import', true) = 'on'
    and old.status in ('draft'::public.timelog_status, 'rejected'::public.timelog_status) then
    raise exception 'timelog_approval_unauthorized' using errcode = '42501';
  end if;

  if old.status = 'pending_coo'::public.timelog_status then
    select a.* into v_approval
    from public.timelog_approvals a
    where a.timelog_id = old.id
      and a.superseded_at is null;

    if not found
      or v_approval.status not in ('approved', 'returned')
      or auth.uid() is null
      or v_actor_profile_id is null
      or v_approval.approver_profile_id <> v_actor_profile_id
      or v_approval.approver_user_id <> auth.uid()
      or not public.has_role(auth.uid(), 'coo'::public.app_role)
      or new.status is distinct from (case v_approval.status
          when 'approved' then 'approved'::public.timelog_status
          else 'rejected'::public.timelog_status
        end)
      or new.id is distinct from old.id
      or new.event_id is distinct from old.event_id
      or new.contractor_id is distinct from old.contractor_id
      or new.km is distinct from old.km
      or new.note is distinct from old.note
      or new.submitted_at is distinct from old.submitted_at
      or new.created_at is distinct from old.created_at
      or new.crew_confirmation_snapshot is distinct from old.crew_confirmation_snapshot
      or (v_approval.status = 'returned' and new.review_note is distinct from v_approval.note)
      or (v_approval.status = 'approved' and new.review_note is not null) then
      raise exception 'timelog_approval_unauthorized' using errcode = '42501';
    end if;

    return new;
  end if;

  if new.status = 'approved'::public.timelog_status then
    raise exception 'timelog_approval_unauthorized' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- An unresolved crew disagreement must go back through review before handoff or payment.
create function private.record_timelog_dispute() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_action text;
begin
 if tg_op='INSERT' then new.crew_disputed_at:=null; return new; end if;
 if new.crew_disputed_at is distinct from old.crew_disputed_at then
  raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
 if new.status=old.status then return new; end if;
 if old.crew_disputed_at is not null and ((old.status='pending_ch' and new.status='pending_coo') or new.status='approved') then
  raise exception 'timelog_correction_disputed' using errcode='22023'; end if;
 select operation into v_action from private.shift_workflow_write_permits where transaction_id=pg_current_xact_id()
  and actor_id=auth.uid() and timelog_id=old.id and from_status=old.status and to_status=new.status;
 if v_action='dispute' then new.crew_disputed_at:=clock_timestamp();
 elsif v_action in('confirm','correct') or new.status='rejected' then new.crew_disputed_at:=null;
 end if;
 return new;
end $$;
revoke all on function private.record_timelog_dispute() from public,anon,authenticated;
create trigger zz_record_timelog_dispute before insert or update on public.timelogs for each row execute function private.record_timelog_dispute();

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
    || case when t.crew_disputed_at is null then '{}'::jsonb else jsonb_build_object('crew_disputed_at',t.crew_disputed_at) end order by t.id)
   from public.timelogs t where t.id=any(p_ids)),'[]'::jsonb))
$$;

create or replace function private.transition_shift_workflow_round_atomic(p_request_id uuid,p_round_id uuid,p_expected_round_updated_at timestamptz,
 p_targets jsonb,p_action text,p_note text,p_affected_event_id uuid,p_corrections jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid(); v_profile uuid; v_payload jsonb; v_previous public.shift_workflow_requests%rowtype;
 v_round public.shift_workflow_rounds%rowtype; v_ids uuid[]; v_expected uuid[]; v_events uuid[];
 v_next text; v_result jsonb; v_before jsonb; v_internal jsonb; v_count integer; v_note text:=btrim(coalesce(p_note,''));
begin
 if v_actor is null or (select count(*) from public.profiles where user_id=v_actor)<>1 then
  raise exception 'shift_workflow_unauthorized' using errcode='42501'; end if;
 v_profile:=public.current_profile_id();
 if p_request_id is null or p_round_id is null or p_expected_round_updated_at is null or not isfinite(p_expected_round_updated_at)
  or p_action is null or p_action not in('approve','handoff','return','correct','confirm','dispute') then
  raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
 v_payload:=jsonb_build_object('round_id',p_round_id,'expected_round_updated_at',p_expected_round_updated_at,
  'targets',p_targets,'action',p_action,'note',p_note,'affected_event_id',p_affected_event_id,'corrections',p_corrections);
 perform singleton from public.shift_workflow_state where singleton for update;
 select * into v_previous from public.shift_workflow_requests where request_id=p_request_id;
 if found then
  if v_previous.actor_id<>v_actor or v_previous.kind<>'transition_round' or v_previous.payload is distinct from v_payload then
   raise exception 'shift_workflow_request_conflict' using errcode='22023'; end if;
  -- The original actor/request match proves idempotency, not present access.
  -- Authorize the full historical result against current timelog read roles
  -- and frozen round ownership, without requiring the old transition status.
  if (select count(*) from public.profiles where user_id=v_actor)<>1 or not exists(
   select 1 from public.shift_workflow_rounds r where r.id=p_round_id and (
    public.has_role(v_actor,'crewhead') or public.has_role(v_actor,'coo')
    or (public.has_role(v_actor,'crew') and r.contractor_user_id=v_actor
      and exists(select 1 from public.profiles p where p.id=r.contractor_id and p.user_id=v_actor))
   )
  ) then raise exception 'shift_workflow_unauthorized' using errcode='42501'; end if;
  return v_previous.result;
 end if;
 select * into v_round from public.shift_workflow_rounds where id=p_round_id;
 if not found then raise exception 'shift_workflow_round_not_found' using errcode='P0002'; end if;
 select array_agg(i.timelog_id order by i.timelog_id),array_agg(i.event_id order by i.event_id) into v_expected,v_events
  from public.shift_workflow_round_items i where i.round_id=p_round_id;
 if cardinality(v_expected) is distinct from v_round.expected_item_count then raise exception 'shift_workflow_round_invalid' using errcode='22023'; end if;
 perform id from public.events where id=any(v_events) order by id for update;
 select * into v_round from public.shift_workflow_rounds where id=p_round_id for update;
 if v_round.updated_at is distinct from p_expected_round_updated_at then raise exception 'shift_workflow_round_conflict' using errcode='40001'; end if;
 if p_targets is null or jsonb_typeof(p_targets)<>'array' or jsonb_array_length(p_targets)<>v_round.expected_item_count then
  raise exception 'shift_workflow_set_invalid' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_targets) x where case when jsonb_typeof(x)<>'object' then true
  else (select array_agg(k order by k) from jsonb_object_keys(x) k) is distinct from array['expected_status','expected_updated_at','id']::text[] end) then
  raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
 begin
  select array_agg((x->>'id')::uuid order by (x->>'id')::uuid) into v_ids from jsonb_array_elements(p_targets) x;
  if exists(select 1 from jsonb_array_elements(p_targets) x where (x->>'expected_updated_at')::timestamptz is null
    or not isfinite((x->>'expected_updated_at')::timestamptz) or (x->>'expected_status')::public.timelog_status is null) then
   raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
 exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'shift_workflow_invalid' using errcode='22023'; end;
 if v_ids is distinct from v_expected then raise exception 'shift_workflow_set_invalid' using errcode='22023'; end if;
 perform id from public.timelogs where id=any(v_ids) order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>v_round.expected_item_count or exists(
  select 1 from public.shift_workflow_round_items i join public.timelogs t on t.id=i.timelog_id
   join jsonb_array_elements(p_targets) x on (x->>'id')::uuid=t.id
  where i.round_id=p_round_id and (i.released_at is not null or t.event_id<>i.event_id or t.contractor_id<>v_round.contractor_id
   or t.status::text<>v_round.status or t.status::text<>x->>'expected_status'
   or t.updated_at is distinct from (x->>'expected_updated_at')::timestamptz)
 ) then raise exception 'shift_workflow_timelog_conflict' using errcode='40001'; end if;
 if p_action in('return','correct','dispute') then
  if v_note='' or p_affected_event_id is null or not p_affected_event_id=any(v_events) then
   raise exception 'shift_workflow_note_required' using errcode='22023'; end if;
 elsif p_affected_event_id is not null or v_note<>'' then raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
 if p_action<>'correct' and p_corrections is not null then raise exception 'shift_workflow_invalid' using errcode='22023'; end if;
 if v_round.status='pending_ch' and public.has_role(v_actor,'crewhead') and p_action in('approve','handoff','return','correct') then
  v_next:=case when p_action in('approve','handoff') then 'pending_coo' when p_action='correct' then 'pending_crew_confirmation' else 'rejected' end;
 elsif v_round.status='pending_coo' and public.has_role(v_actor,'coo') and p_action in('approve','return') then
  v_next:=case when p_action='approve' then 'approved' else 'rejected' end;
 elsif v_round.status='pending_coo' and p_action='correct'
  and not exists(select 1 from unnest(v_ids) id where not private.assigned_coo_can_correct(id)) then
  v_next:='pending_crew_confirmation';
 elsif v_round.status='pending_crew_confirmation' and p_action in('confirm','dispute') and v_round.contractor_id=v_profile
  and v_round.contractor_user_id=v_actor and public.has_role(v_actor,'crew') then
  v_next:=case when exists(select 1 from public.timelog_approvals a where a.timelog_id=any(v_ids)
   and a.superseded_at is null and a.status='pending') then 'pending_coo' else 'pending_ch' end;
 else raise exception 'shift_workflow_unauthorized' using errcode='42501'; end if;
 -- Lock every profile the existing targeted helpers will touch, in their UUID
 -- order. Checking the frozen author without this lock could race a profile
 -- relink while handoff/resolution subsequently waits for that same profile.
 perform p.id from public.profiles p where p.id in(v_profile,v_round.contractor_id)
  or p.id in(select case when e.contact_approves_hours then e.contact_profile_id else e.timelog_approver_profile_id end
    from public.events e where e.id=any(v_events))
  or p.id in(select a.approver_profile_id from public.timelog_approvals a where a.timelog_id=any(v_ids) and a.superseded_at is null)
  or p.id in(select a.requested_by_profile_id from public.timelog_approvals a where a.timelog_id=any(v_ids) and a.superseded_at is null)
  order by p.id for update;
 -- Every decision also checks the frozen author binding, including managers.
 if not exists(select 1 from public.profiles where id=v_round.contractor_id and user_id=v_round.contractor_user_id)
  or not exists(select 1 from public.profiles where id=v_profile and user_id=v_actor)
  or (select count(*) from public.profiles where user_id=v_actor)<>1 then
  raise exception 'shift_workflow_unauthorized' using errcode='42501'; end if;
 if v_next='pending_coo' and v_round.status='pending_ch' then
  if exists(select 1 from public.events e where e.id=any(v_events)
    and (case when e.contact_approves_hours then e.contact_profile_id else e.timelog_approver_profile_id end) is null)
   or (select count(distinct case when e.contact_approves_hours then e.contact_profile_id else e.timelog_approver_profile_id end)
    from public.events e where e.id=any(v_events))<>1 then
   raise exception 'shift_workflow_approver_mismatch' using errcode='22023'; end if;
 end if;
 if p_action='correct' then
  perform private.validate_shift_timelog_payload(p_corrections,true);
  perform private.check_correction_notes(p_corrections);
  if (select array_agg((x->>'id')::uuid order by (x->>'id')::uuid) from jsonb_array_elements(p_corrections) x) is distinct from v_ids
    or exists(select 1 from jsonb_array_elements(p_corrections) x join public.timelogs t on t.id=(x->>'id')::uuid
      where t.event_id<>(x->>'event_id')::uuid or t.updated_at is distinct from (x->>'expected_updated_at')::timestamptz or t.status::text<>x->>'expected_status') then
   raise exception 'shift_workflow_set_invalid' using errcode='22023'; end if;
  select jsonb_agg(x-'crew_confirmation_snapshot' order by x->>'id') into v_before
   from jsonb_array_elements(private.shift_round_result(p_request_id,v_round.workflow_id,p_round_id,v_ids)->'timelogs') x;
 end if;
 insert into private.shift_workflow_write_permits(transaction_id,actor_id,timelog_id,operation,from_status,to_status,edit_days)
 select pg_current_xact_id(),v_actor,id,case when v_next='pending_coo' and v_round.status='pending_ch' then 'handoff' else p_action end,status,v_next::public.timelog_status,p_action='correct'
  from public.timelogs where id=any(v_ids);
 if v_next='pending_coo' and v_round.status='pending_ch' then
  select jsonb_agg(jsonb_build_object('id',t.id,'expected_updated_at',t.updated_at,'approval_id',gen_random_uuid(),'approval_round_id',gen_random_uuid()) order by t.id)
   into v_internal from public.timelogs t where t.id=any(v_ids);
  perform private.handoff_timelogs_for_approval_atomic(v_internal);
 elsif v_round.status='pending_coo' and p_action<>'correct' then
  if (select count(*) from public.timelog_approvals a where a.timelog_id=any(v_ids) and a.superseded_at is null and a.status='pending')<>v_round.expected_item_count then
   raise exception 'shift_workflow_round_invalid' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('id',t.id,'expected_updated_at',t.updated_at,'approval_id',a.id,'approval_updated_at',a.updated_at) order by t.id)
   into v_internal from public.timelogs t join public.timelog_approvals a on a.timelog_id=t.id and a.superseded_at is null and a.status='pending' where t.id=any(v_ids);
  perform private.resolve_timelog_approvals_atomic(v_internal,case when p_action='approve' then 'approved' else 'returned' end,v_note);
 else
  if p_action='correct' then
   update public.timelogs t set crew_confirmation_snapshot=(select x from jsonb_array_elements(v_before) x where (x->>'id')::uuid=t.id) where t.id=any(v_ids);
   perform private.write_shift_timelog_payload(p_corrections);
  end if;
  update public.timelogs set status=v_next::public.timelog_status,
   review_note=case when p_action in('return','correct') then v_note when p_action='dispute' then concat_ws(E'\n',nullif(review_note,''),'Crew: '||v_note) else review_note end where id=any(v_ids);
  if p_action='confirm' then perform private.assert_timelog_complete(id) from unnest(v_ids) id; end if;
 end if;
 update public.shift_workflow_rounds set status=v_next,note=case when p_action in('return','correct') then v_note when p_action='dispute' then concat_ws(E'\n',nullif(note,''),'Crew: '||v_note) else note end,
  updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=p_round_id;
 if v_next in('approved','rejected') then update public.shift_workflow_round_items set released_at=clock_timestamp() where round_id=p_round_id; end if;
 insert into public.shift_workflow_round_actions(round_id,actor_id,event_id,action,from_status,to_status,note,before_snapshot)
  values(p_round_id,v_actor,p_affected_event_id,p_action,v_round.status,v_next,v_note,v_before);
 v_result:=private.shift_round_result(p_request_id,v_round.workflow_id,p_round_id,v_ids);
 insert into public.shift_workflow_requests(request_id,actor_id,kind,payload,result) values(p_request_id,v_actor,'transition_round',v_payload,v_result);
 delete from private.shift_workflow_write_permits where transaction_id=pg_current_xact_id() and actor_id=v_actor and timelog_id=any(v_ids);
 return v_result;
end $$;

create function private.review_timelog_correction(p_id uuid,p_expected_updated_at timestamptz,p_action text,
 p_reason text,p_report jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid(); v_profile uuid:=public.current_profile_id(); v_report public.timelogs%rowtype;
 v_next public.timelog_status; v_before jsonb; v_reason text:=btrim(coalesce(p_reason,'')); v_event uuid;
begin
 if v_actor is null or v_profile is null or (select count(*) from public.profiles where user_id=v_actor)<>1 then
  raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
 if p_action is null or p_action not in('correct','confirm','dispute') or
   (p_action in('correct','dispute'))<>(v_reason<>'') or (p_action='correct' and p_report is null) or (p_action='dispute' and p_report is not null) then
  raise exception 'timelog_mutation_invalid' using errcode='22023'; end if;
 -- Serialize this legacy path with linking, event grants and parent-first batch writes.
 perform singleton from public.shift_workflow_state where singleton for update;
 select event_id into v_event from public.timelogs where id=p_id;
 perform id from public.events where id=v_event for update;
 select * into v_report from public.timelogs where id=p_id for update;
 if not found or exists(select 1 from public.shift_workflow_round_items where timelog_id=p_id)
  or exists(select 1 from public.shift_workflow_events where event_id=v_report.event_id) then
  raise exception 'timelog_mutation_not_found' using errcode='42501'; end if;
 if v_report.updated_at is distinct from p_expected_updated_at then
  raise exception 'timelog_mutation_conflict' using errcode='40001'; end if;
 if p_action='correct' then
  if not ((v_report.status='pending_ch' and public.has_role(v_actor,'crewhead'))
    or private.assigned_coo_can_correct(p_id)) then raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
  perform private.check_correction_notes(jsonb_build_array(p_report));
  v_before:=(private.shift_round_result(null,null,null,array[p_id])->'timelogs'->0)-'crew_confirmation_snapshot';
  v_next:='pending_crew_confirmation';
 else
  if v_report.status<>'pending_crew_confirmation' or not public.has_role(v_actor,'crew')
    or v_profile<>v_report.contractor_id then raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
  if p_report is null then perform private.assert_timelog_complete(p_id); end if;
  v_next:=case when exists(select 1 from public.timelog_approvals a where a.timelog_id=p_id
    and a.superseded_at is null and a.status='pending') then 'pending_coo'::public.timelog_status else 'pending_ch'::public.timelog_status end;
 end if;
 if p_report is not null then
  perform private.validate_shift_timelog_payload(jsonb_build_array(p_report),true);
  if (p_report->>'id')::uuid<>p_id or (p_report->>'event_id')::uuid<>v_report.event_id or
    (p_report->>'expected_updated_at')::timestamptz<>v_report.updated_at or p_report->>'expected_status'<>v_report.status::text then
   raise exception 'timelog_mutation_conflict' using errcode='40001'; end if;
 end if;
 insert into private.shift_workflow_write_permits(transaction_id,actor_id,timelog_id,operation,from_status,to_status,edit_days)
 values(pg_current_xact_id(),v_actor,p_id,p_action,v_report.status,v_next,p_report is not null);
 if p_report is not null then perform private.write_shift_timelog_payload(jsonb_build_array(p_report)); end if;
 update public.timelogs set status=v_next,
  crew_confirmation_snapshot=case when p_action='correct' then v_before else crew_confirmation_snapshot end,
  review_note=case when p_action='correct' then v_reason when p_action='dispute'
   then concat_ws(E'\n',nullif(review_note,''),'Crew: '||v_reason) else review_note end
 where id=p_id returning * into v_report;
 delete from private.shift_workflow_write_permits where transaction_id=pg_current_xact_id() and actor_id=v_actor and timelog_id=p_id;
 return jsonb_build_object('id',p_id,'updated_at',v_report.updated_at,'status',v_report.status);
end $$;
create function public.review_timelog_correction(p_id uuid,p_expected_updated_at timestamptz,p_action text,
 p_reason text,p_report jsonb default null) returns jsonb language sql security invoker set search_path='' as $$
 select private.review_timelog_correction(p_id,p_expected_updated_at,p_action,p_reason,p_report);
$$;
revoke all on function private.review_timelog_correction(uuid,timestamptz,text,text,jsonb),
 public.review_timelog_correction(uuid,timestamptz,text,text,jsonb) from public,anon;
grant execute on function private.review_timelog_correction(uuid,timestamptz,text,text,jsonb),
 public.review_timelog_correction(uuid,timestamptz,text,text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.save_timelog_atomic(p_timelog_id uuid, p_event_id uuid, p_contractor_id uuid, p_expected_updated_at timestamp with time zone, p_expected_status public.timelog_status, p_km numeric, p_note text, p_status public.timelog_status, p_days jsonb) RETURNS jsonb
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

    update public.timelogs
    set km = p_km,
      note = coalesce(p_note, '')
    where id = p_timelog_id
    returning * into v_timelog;

    if not found then
      raise exception 'timelog_mutation_not_found' using errcode = 'P0002';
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
    note, meal, meals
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

create or replace function private.notify_timelog_change() returns trigger language plpgsql security definer set search_path='' as $$
declare e public.events; who uuid; title text; kind text;
begin
 if tg_op='UPDATE' and new.status=old.status then return new; end if;
 select * into e from public.events where id=new.event_id;
 if new.status in ('rejected','pending_crew_confirmation','approved') then
  kind:=case new.status when 'rejected' then 'timelog_returned' when 'pending_crew_confirmation' then 'hours_confirmation' else 'timelog_approved' end;
  title:=case new.status when 'rejected' then 'Výkaz vrácen k opravě: ' when 'pending_crew_confirmation' then 'Potvrďte upravené hodiny: ' else 'Výkaz byl schválen: ' end;
  perform private.emit_notification(new.contractor_id,'timelogs',kind,title||e.name,coalesce(nullif(new.review_note,''),'Otevřete výkaz a zkontrolujte jeho aktuální stav.'),
   jsonb_build_object('tab','my-timelogs','timelogId',new.id),'timelog:'||private.notification_event_group(e.id)||':'||new.contractor_id||':'||new.status||':'||pg_current_xact_id(),private.notification_event_group(e.id));
 elsif tg_op='UPDATE' and new.status='pending_coo' and old.status='pending_crew_confirmation' then
  select a.approver_profile_id into who from public.timelog_approvals a where a.timelog_id=new.id and a.status='pending' and a.superseded_at is null;
  if who is not null then
   perform private.emit_notification(who,'timelogs','timelog_approval',
    case when new.crew_disputed_at is not null then 'Crew nesouhlasí s úpravou: ' else 'Crew potvrdila úpravu: ' end||e.name,
    'Otevřete výkaz a zkontrolujte odpověď crew.',jsonb_build_object('tab','timelogs','timelogId',new.id),
    'correction:'||new.id||':'||pg_current_xact_id(),private.notification_event_group(e.id));
  end if;
 elsif new.status='pending_ch' then
  for who in select private.notification_managers(e.id) loop
   perform private.emit_notification(who,'timelogs','timelog_review','Výkaz ke kontrole: '||e.name,'Nový výkaz čeká na kontrolu.',
    jsonb_build_object('tab','timelogs','timelogId',new.id),'review:'||private.notification_event_group(e.id)||':'||new.contractor_id||':'||pg_current_xact_id(),private.notification_event_group(e.id));
  end loop;
 end if;
 return new;
end $$;
commit;
