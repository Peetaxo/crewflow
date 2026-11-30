-- Synthetic records. Run under the database owner against a migrated local database.
\set ON_ERROR_STOP on
begin;
update private.notification_control set history_enabled=true where singleton;
create function pg_temp.id(n int) returns uuid language sql immutable as $$
 select ('936a0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.check_result(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Failed: %',label; end if; end $$;
insert into auth.users(id) select pg_temp.id(n) from generate_series(1,4) n;
delete from public.user_roles where user_id in(select pg_temp.id(n) from generate_series(1,4) n);
delete from public.profiles where user_id in(select pg_temp.id(n) from generate_series(1,4) n);
insert into public.profiles(id,user_id,first_name,last_name)
 select pg_temp.id(10+n),pg_temp.id(n),'Review fixture',n::text from generate_series(1,4) n;
insert into public.user_roles(user_id,role) values (pg_temp.id(1),'crewhead'),(pg_temp.id(2),'coo'),(pg_temp.id(3),'crew'),(pg_temp.id(4),'coo');
insert into public.events(id,name,contact_profile_id) select pg_temp.id(n),'Fixture',pg_temp.id(12) from generate_series(21,23)n;
insert into public.event_assignments(event_id,profile_id) select pg_temp.id(n),pg_temp.id(13) from generate_series(21,23)n;
insert into public.timelogs(id,event_id,contractor_id,status,note) select pg_temp.id(n+10),pg_temp.id(n),pg_temp.id(13),
 case when n=21 then 'pending_ch'::public.timelog_status else 'draft'::public.timelog_status end,'Crew note' from generate_series(21,23)n;
insert into public.timelog_days(id,timelog_id,date,time_from,time_to,day_type,note)
 select pg_temp.id(n+10),pg_temp.id(n),'2099-03-10','08:00','16:00','provoz','Crew day note' from generate_series(31,33)n;
insert into public.shift_workflows(id,created_by) values(pg_temp.id(60),pg_temp.id(1));
insert into public.shift_workflow_events(workflow_id,event_id,position) values(pg_temp.id(60),pg_temp.id(22),0),(pg_temp.id(60),pg_temp.id(23),1);
create function pg_temp.report(n int,finish text default '15:00') returns jsonb language sql stable as $$
 select jsonb_build_object('id',t.id,'event_id',t.event_id,'expected_status',t.status,'expected_updated_at',t.updated_at,
 'km',12,'note',t.note,'days',jsonb_build_array(jsonb_build_object('id',d.id,'date',d.date,'time_from','08:00','time_to',finish,
 'day_type',d.day_type,'note',d.note,'meal','obed','meals',jsonb_build_array('obed','vecere'))))
 from public.timelogs t join public.timelog_days d on d.timelog_id=t.id where t.id=pg_temp.id(n)
$$;
create function pg_temp.review(action text,reason text,report jsonb default null) returns jsonb language sql as $$
 select public.review_timelog_correction(t.id,t.updated_at,action,reason,report) from public.timelogs t where t.id=pg_temp.id(31)
$$;
create function pg_temp.move(req int, action text, reason text default '',revised jsonb default null) returns jsonb language sql as $$
 select public.transition_shift_workflow_round_atomic(pg_temp.id(req),r.id,r.updated_at,
 (select jsonb_agg(jsonb_build_object('id',t.id,'expected_updated_at',t.updated_at,'expected_status',t.status)) from public.timelogs t where t.id in(pg_temp.id(32),pg_temp.id(33))),
 action,reason,case when reason<>'' then pg_temp.id(22) end,revised) from public.shift_workflow_rounds r where r.id=pg_temp.id(61)
$$;
set local role authenticated;
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
select public.handoff_timelogs_for_approval_atomic(jsonb_build_array(jsonb_build_object('id',id,'expected_updated_at',updated_at,'approval_id',pg_temp.id(51),'approval_round_id',pg_temp.id(52)))) from public.timelogs where id=pg_temp.id(31);
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000002';
do $$ begin
 begin perform pg_temp.review('correct','First',pg_temp.report(31)); raise exception 'Missing grant should deny';
 exception when insufficient_privilege then null; end;
 begin update public.events set allow_approver_timelog_edits=true where id=pg_temp.id(21); raise exception 'COO set their own grant';
 exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
update public.events set allow_approver_timelog_edits=true where id in(pg_temp.id(21),pg_temp.id(22));
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000004';
do $$ begin
 begin perform pg_temp.review('correct','Other',pg_temp.report(31)); raise exception 'Wrong COO accepted';
 exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000002';
do $$ begin
 begin perform pg_temp.review('correct','Other',jsonb_set(pg_temp.report(31),'{days,0,note}','"Changed"')); raise exception 'Crew note changed';
 exception when invalid_parameter_value then null; end;
end $$;
select pg_temp.check_result(pg_temp.review('correct','Konec v 15',pg_temp.report(31))->>'status'='pending_crew_confirmation','legacy correction');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000003';
select pg_temp.check_result(pg_temp.review('dispute','Byl jsem do 16')->>'status'='pending_coo','return disagreement to same COO');
select pg_temp.check_result((select t.crew_disputed_at is not null and t.review_note like '%Crew: Byl jsem do 16' and d.time_to='15:00' and d.note='Crew day note'
 and t.crew_confirmation_snapshot->'days'->0->>'time_to'='16:00' and cardinality(d.meals)=2
 from public.timelogs t join public.timelog_days d on t.id=d.timelog_id where t.id=pg_temp.id(31)),'proposed value, original value and both comments');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000002';
select pg_temp.check_result(exists(select 1 from public.app_notifications where recipient_profile_id=pg_temp.id(12)
 and kind='timelog_approval' and title like 'Crew nesouhlasí%' and target->>'timelogId'=pg_temp.id(31)::text),'disagreement reaches assigned COO');
select pg_temp.check_result(pg_temp.review('correct','Druhá úprava',pg_temp.report(31,'15:30'))->>'status'='pending_crew_confirmation','resolving a disagreement');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000003';
select pg_temp.check_result(pg_temp.review('confirm','',pg_temp.report(31,'15:30'))->>'status'='pending_coo','legacy crew accepts');
select pg_temp.check_result((select crew_disputed_at is null from public.timelogs where id=pg_temp.id(31)),'confirmed disagreement cleared');
select public.submit_shift_workflow_round_atomic(pg_temp.id(62),pg_temp.id(61),pg_temp.id(60),pg_temp.id(13),pg_temp.id(22),jsonb_build_array(pg_temp.report(32,'16:00'),pg_temp.report(33,'16:00')));
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
select pg_temp.move(70,'correct','První korekce CH',jsonb_build_array(pg_temp.report(32),pg_temp.report(33)));
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000003';
select pg_temp.check_result(pg_temp.move(71,'dispute','Jiný konec')->'timelogs'->0->>'crew_disputed_at' is not null,'disputed round receipt');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
do $$ begin
 begin perform pg_temp.move(72,'handoff'); raise exception 'Disputed hours handed off';
 exception when invalid_parameter_value then if sqlerrm<>'timelog_correction_disputed' then raise; end if; end;
end $$;
select pg_temp.move(73,'correct','Nová domluva',jsonb_build_array(pg_temp.report(32),pg_temp.report(33)));
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000003';
select pg_temp.check_result(pg_temp.move(74,'confirm')->'round'->>'status'='pending_ch','CH corrections come back to CH');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
select pg_temp.move(63,'handoff');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000002';
do $$ begin
 begin perform pg_temp.move(64,'correct','One event only',jsonb_build_array(pg_temp.report(32),pg_temp.report(33))); raise exception 'Partial permission accepted';
 exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000001';
update public.events set allow_approver_timelog_edits=true where id=pg_temp.id(23);
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000002';
select pg_temp.check_result(pg_temp.move(65,'correct','Konec v 15',jsonb_build_array(pg_temp.report(32),pg_temp.report(33)))->'round'->>'status'='pending_crew_confirmation','linked correction');
set local request.jwt.claim.sub='936a0000-0000-4000-8000-000000000003';
select pg_temp.check_result(pg_temp.move(66,'confirm')->'round'->>'status'='pending_coo','linked crew confirmation');
select pg_temp.check_result((select count(*)=2 from public.timelog_approvals where timelog_id in(pg_temp.id(32),pg_temp.id(33)) and approver_profile_id=pg_temp.id(12) and status='pending'),'original named approvals');
rollback;
