begin;
set local lock_timeout = '5s';

-- Keep only fields shown in a comparison. Never nest previous histories inside revisions.
create function private.timelog_revision_values(report jsonb) returns jsonb
language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'km', coalesce((report->>'km')::numeric, 0), 'note', coalesce(report->>'note', ''),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d->>'id', 'd', d->>'date', 'f', coalesce(d->>'time_from', ''),
      't', coalesce(d->>'time_to', ''), 'type', d->>'day_type', 'note', coalesce(d->>'note', ''),
      'meal', d->'meal', 'meals', d->'meals') order by position)
      from jsonb_array_elements(report->'days') with ordinality as days(d, position)), '[]'::jsonb)
  )
$$;

-- Both correction RPCs acquire the same per-report transaction permit. The shared
-- RPC captures its before image ahead of the day writes; the single RPC supplies
-- it in the final status update. Append the after image only at the status change.
create function private.record_timelog_revision() returns trigger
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
  protected_keys constant text[] := array['presentation','confirmedAt','previousProposal','revisions','reason','disputeReason'];
begin
  if tg_op = 'INSERT' then
    if snapshot ?| protected_keys then raise exception 'timelog_correction_unauthorized' using errcode='42501'; end if;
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
      select private.timelog_revision_values(jsonb_build_object('km', new.km, 'note', new.note,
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
    and ((snapshot ?| protected_keys) or (old.crew_confirmation_snapshot ?| protected_keys)) then
    if operation_name = 'submit' and snapshot is null then
      -- A return and resubmission starts a fresh review but retains factual history.
      new.crew_confirmation_snapshot := old.crew_confirmation_snapshot #- '{presentation,confirmedAt}';
    else
      raise exception 'timelog_correction_unauthorized' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.timelog_revision_values(jsonb), private.record_timelog_revision()
  from public, anon, authenticated;
create trigger zz_record_timelog_revision before insert or update of crew_confirmation_snapshot, status
  on public.timelogs for each row execute function private.record_timelog_revision();

-- Legacy standalone reports can be returned by CH before an approval round exists.
-- Lock in stable order, apply status and reason together and roll back the entire
-- selection if an identity or version changed while the reason dialog was open.
create function public.return_ch_timelogs_atomic(p_targets jsonb, p_reason text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  rows_updated jsonb;
begin
  if not coalesce(public.has_role(auth.uid(),'crewhead'), false) then
    raise exception 'timelog_correction_unauthorized' using errcode='42501';
  end if;
  if nullif(btrim(p_reason),'') is null or jsonb_typeof(p_targets) is distinct from 'array'
    or jsonb_array_length(p_targets) = 0 then
    raise exception 'timelog_mutation_invalid' using errcode='22023';
  end if;
  perform t.id from public.timelogs t join jsonb_to_recordset(p_targets) x(id uuid) on x.id=t.id order by t.id for update of t;
  with changed as (
    update public.timelogs t set status='rejected', review_note=btrim(p_reason)
      from jsonb_to_recordset(p_targets) x(id uuid,expected_updated_at timestamptz)
      where t.id=x.id and t.updated_at=x.expected_updated_at and t.status='pending_ch'
      returning t.id,t.updated_at,t.status
  ) select coalesce(jsonb_agg(to_jsonb(changed) order by id),'[]'::jsonb) into rows_updated from changed;
  if jsonb_array_length(rows_updated) <> jsonb_array_length(p_targets) then
    raise exception 'timelog_mutation_conflict' using errcode='40001';
  end if;
  return rows_updated;
end $$;
revoke all on function public.return_ch_timelogs_atomic(jsonb,text) from public, anon;
grant execute on function public.return_ch_timelogs_atomic(jsonb,text) to authenticated;
commit;
