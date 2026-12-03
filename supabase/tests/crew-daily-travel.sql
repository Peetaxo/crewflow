-- Rollback-only travel lifecycle tests. Run as the local database owner.
\set ON_ERROR_STOP on
begin;

select travel from public.timelogs limit 0;

create function pg_temp.travel_id(n integer) returns uuid language sql immutable as $$
 select ('93d70000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.check_travel(ok boolean, label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'Failed: %', label; end if;
end $$;
create function pg_temp.reject_travel(statement text, expected_state text) returns void language plpgsql as $$
begin
 begin execute statement;
 exception when others then
  if sqlstate = expected_state then return; end if;
  raise;
 end;
 raise exception 'Expected % for %', expected_state, statement;
end $$;

insert into auth.users(id) select pg_temp.travel_id(n) from generate_series(1,4) n;
delete from public.user_roles where user_id in (select pg_temp.travel_id(n) from generate_series(1,4) n);
delete from public.profiles where user_id in (select pg_temp.travel_id(n) from generate_series(1,4) n);
insert into public.profiles(id,user_id,first_name,last_name)
 select pg_temp.travel_id(n+10),pg_temp.travel_id(n),'Daily travel',n::text from generate_series(1,4) n;
insert into public.user_roles(user_id,role) values
 (pg_temp.travel_id(1),'crewhead'),(pg_temp.travel_id(2),'coo'),
 (pg_temp.travel_id(3),'crew'),(pg_temp.travel_id(4),'crew');
insert into public.events(id,name,contact_profile_id,contact_approves_hours,date_from,date_to)
 select pg_temp.travel_id(n),'Daily travel '||n,pg_temp.travel_id(12),true,'2099-03-10','2099-03-12'
 from generate_series(21,23) n;
insert into public.event_assignments(event_id,profile_id)
 select pg_temp.travel_id(n),pg_temp.travel_id(13) from generate_series(21,23) n;
insert into public.timelogs(id,event_id,contractor_id,status,note,km)
 select pg_temp.travel_id(n+10),pg_temp.travel_id(n),pg_temp.travel_id(13),'draft','Crew note',7
 from generate_series(22,23) n;
insert into public.timelog_days(id,timelog_id,date,time_from,time_to,day_type)
 select pg_temp.travel_id(n+10),pg_temp.travel_id(n),'2099-03-10','08:00','16:00','provoz' from generate_series(32,33) n;
insert into public.shift_workflows(id,created_by) values(pg_temp.travel_id(60),pg_temp.travel_id(1));
insert into public.shift_workflow_events(workflow_id,event_id,position)
 values(pg_temp.travel_id(60),pg_temp.travel_id(22),0),(pg_temp.travel_id(60),pg_temp.travel_id(23),1);

create function pg_temp.travel_day() returns jsonb language sql immutable as $$
 select '[{"date":"2099-03-10","time_from":"08:00","time_to":"16:00","day_type":"provoz","note":"Crew day note","meals":["obed","vecere"]}]'::jsonb
$$;
create function pg_temp.trip(km numeric, vehicle text default 'personal', trip_date text default '2099-03-11')
returns jsonb language sql immutable as $$
 select jsonb_build_array(jsonb_build_object('date',trip_date,'vehicle',vehicle,'km',km))
$$;
create function pg_temp.report_travel(timelog uuid, trips jsonb default null) returns jsonb language sql stable as $$
 select jsonb_build_object('id',t.id,'event_id',t.event_id,'expected_status',t.status,'expected_updated_at',t.updated_at,
  'km',t.km,'note',t.note,'days',(select jsonb_agg(jsonb_build_object('id',d.id,'date',d.date,'time_from',d.time_from,
   'time_to',d.time_to,'day_type',d.day_type,'note',d.note,'meal',d.meal,'meals',d.meals) order by d.id)
   from public.timelog_days d where d.timelog_id=t.id))
  || case when trips is null then '{}'::jsonb else jsonb_build_object('travel',trips) end
 from public.timelogs t where t.id=timelog
$$;
create function pg_temp.standalone_save(trips jsonb, next_status public.timelog_status default 'draft') returns jsonb language sql as $$
 select public.save_timelog_atomic(t.id,t.event_id,t.contractor_id,t.updated_at,t.status,t.km,t.note,
  next_status,pg_temp.travel_day(),trips)
 from public.timelogs t where t.event_id=pg_temp.travel_id(21)
$$;
create function pg_temp.standalone_review(action text, reason text, trips jsonb default null) returns jsonb language sql as $$
 select public.review_timelog_correction(t.id,t.updated_at,action,reason,
  case when trips is not null then pg_temp.report_travel(t.id,trips) end)
 from public.timelogs t where t.event_id=pg_temp.travel_id(21)
$$;
create function pg_temp.move_travel(req integer, action text, reason text default '', corrections jsonb default null,
 include_travel boolean default true) returns jsonb language sql as $$
 select public.transition_shift_workflow_round_atomic(p_request_id=>pg_temp.travel_id(req),p_round_id=>r.id,
  p_expected_round_updated_at=>r.updated_at, p_targets=>(
   select jsonb_agg(jsonb_build_object('id',t.id,'expected_updated_at',t.updated_at,'expected_status',t.status) order by t.id)
   from public.timelogs t where t.id in(pg_temp.travel_id(32),pg_temp.travel_id(33))),
  p_action=>action,p_note=>reason,p_affected_event_id=>case when reason<>'' then pg_temp.travel_id(22) end,
  p_corrections=>corrections,p_include_travel=>include_travel)
 from public.shift_workflow_rounds r where r.id=pg_temp.travel_id(61)
$$;

create temporary table travel_receipts(name text primary key, payload jsonb, receipt jsonb);
grant all on travel_receipts to authenticated;
set local role authenticated;
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000003';

-- Create and edit through the ordinary standalone RPC. A scheduled day can have
-- travel even when the only worked interval belongs to another day.
select public.save_timelog_atomic(null,pg_temp.travel_id(21),pg_temp.travel_id(13),null,null,7,'Crew note',
 'draft',pg_temp.travel_day(),pg_temp.trip(31.25)||pg_temp.trip(8,'company'));
select pg_temp.check_travel((select travel=pg_temp.trip(8,'company')||pg_temp.trip(31.25)
 from public.timelogs where event_id=pg_temp.travel_id(21)), 'create canonicalizes travel without inventing hours');
select pg_temp.check_travel((select d.note='Crew day note' and d.meal='obed' and d.meals=array['obed','vecere']
 from public.timelogs t join public.timelog_days d on d.timelog_id=t.id where t.event_id=pg_temp.travel_id(21)),
 'standalone travel save retains the workday note and meal elections');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(2,'personal','2099-02-28'))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(2,'personal','2099-02-30'))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(2,'bicycle'))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(2)||pg_temp.trip(3))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(0))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(2.005))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save(pg_temp.trip(99999995))$q$,'22023');
select pg_temp.reject_travel($q$select pg_temp.standalone_save('[{"date":"2099-03-11","vehicle":"personal","km":8,"cost":2}]')$q$,'22023');
savepoint actual_day_outside_schedule;
select public.save_timelog_atomic(t.id,t.event_id,t.contractor_id,t.updated_at,t.status,t.km,t.note,'draft',
 jsonb_set(pg_temp.travel_day(),'{0,date}','"2099-03-09"'),pg_temp.trip(6,'personal','2099-03-09'))
 from public.timelogs t where t.event_id=pg_temp.travel_id(21);
select pg_temp.check_travel((select travel=pg_temp.trip(6,'personal','2099-03-09')
 from public.timelogs where event_id=pg_temp.travel_id(21)), 'an explicit saved workday also allows travel');
rollback to actual_day_outside_schedule;
select public.save_timelog_atomic(t.id,t.event_id,t.contractor_id,t.updated_at,t.status,7,'Crew note','draft',pg_temp.travel_day())
 from public.timelogs t where t.event_id=pg_temp.travel_id(21);
select pg_temp.check_travel((select travel=pg_temp.trip(8,'company')||pg_temp.trip(31.25)
 from public.timelogs where event_id=pg_temp.travel_id(21)), 'legacy standalone save preserves travel');
select pg_temp.reject_travel($q$update public.timelogs set crew_confirmation_snapshot='{"before":{"travel":[]}}'
 where event_id=pg_temp.travel_id(21)$q$,'42501');
select pg_temp.standalone_save(pg_temp.trip(31.25),'pending_ch');

set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000001';
select pg_temp.reject_travel($q$update public.timelogs set travel=pg_temp.trip(88) where event_id=pg_temp.travel_id(21)$q$,'42501');
select pg_temp.check_travel(pg_temp.standalone_review('correct','First CH correction',pg_temp.trip(32))->>'status'='pending_crew_confirmation',
 'CH can propose changed travel');
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000003';
select pg_temp.reject_travel($q$select pg_temp.standalone_review('confirm','',pg_temp.trip(90))$q$,'42501');
select pg_temp.check_travel(pg_temp.standalone_review('dispute','Original route')->>'status'='pending_ch','Crew dispute');
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000001';
select pg_temp.standalone_review('correct','Second CH correction',pg_temp.trip(33,'company'));
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000003';
select pg_temp.standalone_review('confirm','');
select pg_temp.check_travel((select travel=pg_temp.trip(33,'company')
 and crew_confirmation_snapshot#>'{presentation,before,travel}'=pg_temp.trip(31.25)
 and crew_confirmation_snapshot#>'{presentation,previousProposal,travel}'=pg_temp.trip(32)
 and crew_confirmation_snapshot#>'{presentation,revisions,0,after,travel}'=pg_temp.trip(32)
 and crew_confirmation_snapshot#>'{presentation,revisions,1,after,travel}'=travel
 and crew_confirmation_snapshot#>>'{presentation,confirmedAt}' is not null
 from public.timelogs where event_id=pg_temp.travel_id(21)), 'standalone dispute, revisions and confirmation retain travel');

-- The linked round uses the same protected payload. A failed second report must
-- roll back both reports and the successful sibling must preserve its distances.
select pg_temp.reject_travel($q$select public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(70),pg_temp.travel_id(60),
 pg_temp.travel_id(13),pg_temp.travel_id(22),jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32),pg_temp.trip(12)),
 pg_temp.report_travel(pg_temp.travel_id(33),pg_temp.trip(16,'personal','2099-01-01'))),p_include_travel=>true)$q$,'22023');
select pg_temp.check_travel((select bool_and(travel is null) from public.timelogs where id in(pg_temp.travel_id(32),pg_temp.travel_id(33))),
 'failed batch preserves both legacy reports');

insert into travel_receipts(name,payload)
 values('save',jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32),pg_temp.trip(12)),pg_temp.report_travel(pg_temp.travel_id(33))));
update travel_receipts set receipt=public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(70),pg_temp.travel_id(60),
 pg_temp.travel_id(13),pg_temp.travel_id(22),payload,p_include_travel=>true) where name='save';
select pg_temp.check_travel((select receipt#>'{timelogs,0,travel}'=pg_temp.trip(12) and not (receipt#>'{timelogs,1}' ? 'travel')
 and public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(70),pg_temp.travel_id(60),pg_temp.travel_id(13),pg_temp.travel_id(22),payload,p_include_travel=>true)=receipt
 and not (public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(70),pg_temp.travel_id(60),pg_temp.travel_id(13),pg_temp.travel_id(22),payload)#>'{timelogs,0}' ? 'travel')
 from travel_receipts where name='save'), 'new and old receipts share the historical atomic replay');
select pg_temp.reject_travel($q$select public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(78),pg_temp.travel_id(60),
 pg_temp.travel_id(13),pg_temp.travel_id(22),payload,p_include_travel=>true) from travel_receipts where name='save'$q$,'40001');
select public.submit_shift_workflow_round_atomic(pg_temp.travel_id(71),pg_temp.travel_id(61),pg_temp.travel_id(60),
 pg_temp.travel_id(13),pg_temp.travel_id(22),jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32)),pg_temp.report_travel(pg_temp.travel_id(33))));

set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000001';
select pg_temp.move_travel(72,'handoff');
update public.timelogs set travel=pg_temp.trip(70) where id=pg_temp.travel_id(32);
select pg_temp.check_travel((select travel=pg_temp.trip(12) from public.timelogs where id=pg_temp.travel_id(32)),
 'CH cannot change a report handed off to COO');
update public.events set allow_approver_timelog_edits=true where id in(pg_temp.travel_id(22),pg_temp.travel_id(23));
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000002';
select pg_temp.check_travel(pg_temp.move_travel(73,'correct','COO proposal',
 jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32),pg_temp.trip(22)),
 pg_temp.report_travel(pg_temp.travel_id(33),pg_temp.trip(17,'company'))))#>'{timelogs,0,travel}'=pg_temp.trip(22), 'assigned COO correction');

set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000003';
select pg_temp.reject_travel($q$select public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(74),pg_temp.travel_id(60),
 pg_temp.travel_id(13),pg_temp.travel_id(22),jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32),'[]'),
 pg_temp.report_travel(pg_temp.travel_id(33))),p_round_id=>pg_temp.travel_id(61),p_include_travel=>true)$q$,'42501');
select pg_temp.check_travel(not (pg_temp.move_travel(75,'confirm',include_travel=>false)#>'{timelogs,0}' ? 'travel'),
 'old confirmation receipt omits the new property');
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000002';
select pg_temp.move_travel(76,'return','Verify the route');
set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000003';
select pg_temp.check_travel((select travel=pg_temp.trip(22) and returned_by_role='coo' and
 crew_confirmation_snapshot#>'{presentation,before,travel}'=pg_temp.trip(12) and
 crew_confirmation_snapshot#>'{presentation,revisions,0,after,travel}'=travel from public.timelogs where id=pg_temp.travel_id(32)),
 'COO return retains travel and revisions');
select pg_temp.check_travel(public.save_shift_workflow_drafts_atomic(pg_temp.travel_id(77),pg_temp.travel_id(60),pg_temp.travel_id(13),pg_temp.travel_id(22),
 jsonb_build_array(pg_temp.report_travel(pg_temp.travel_id(32),'[]'),pg_temp.report_travel(pg_temp.travel_id(33))),
 p_include_travel=>true)#>'{timelogs,0,travel}'='[]'::jsonb, 'explicit clear stays distinct from a legacy null');

set local request.jwt.claim.sub='93d70000-0000-4000-8000-000000000004';
select pg_temp.check_travel(not exists(select 1 from public.timelogs where id in(pg_temp.travel_id(32),pg_temp.travel_id(33))),
 'other Crew cannot read daily travel through the timelog');
set constraints all immediate;
rollback;
