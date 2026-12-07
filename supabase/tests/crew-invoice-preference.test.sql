-- This transaction uses synthetic reports and is rolled back.
\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

create function pg_temp.pref_id(n integer) returns uuid language sql immutable as $$
  select ('9b000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email)
select pg_temp.pref_id(n),'billing-pref-' || n || '@example.invalid' from generate_series(1,2) n;
delete from public.user_roles where user_id in (pg_temp.pref_id(1),pg_temp.pref_id(2));
delete from public.profiles where user_id in (pg_temp.pref_id(1),pg_temp.pref_id(2));
insert into public.profiles(id,user_id,first_name,last_name)
values (pg_temp.pref_id(11),pg_temp.pref_id(1),'Preference','Owner'),(pg_temp.pref_id(12),pg_temp.pref_id(2),'Other','Crew');
insert into public.user_roles(user_id,role) values (pg_temp.pref_id(1),'crew'),(pg_temp.pref_id(2),'crew');
insert into public.events(id,name,job_number,date_from,date_to)
values (pg_temp.pref_id(21),'Selection','PREF-21','2026-12-01','2026-12-01'),(pg_temp.pref_id(22),'Other','PREF-22','2026-12-01','2026-12-01');
insert into public.timelogs(id,event_id,contractor_id,status,km)
values (pg_temp.pref_id(31),pg_temp.pref_id(21),pg_temp.pref_id(11),'draft',0),
 (pg_temp.pref_id(32),pg_temp.pref_id(22),pg_temp.pref_id(12),'draft',0);

select has_function('public','set_crew_invoice_preference',array['uuid[]','boolean']);
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.pref_id(1),'role','authenticated')::text,true);
select is(public.get_crew_invoice_preference(array[pg_temp.pref_id(31)]),false,'no choice before the owner confirms');
select is(public.set_crew_invoice_preference(array[pg_temp.pref_id(31)],true),true,'owner records an advisory choice');
select is(public.get_crew_invoice_preference(array[pg_temp.pref_id(31)]),true,'another session can recover the recorded choice');
select throws_ok($$ select public.set_crew_invoice_preference(array[pg_temp.pref_id(31),pg_temp.pref_id(32)],false) $$,
 '42501','invoice_billing_unauthorized','reject a mixed-owner set atomically');
select throws_ok($$ select public.get_crew_invoice_preference(array[pg_temp.pref_id(32)]) $$,
 '42501','invoice_billing_unauthorized','only the owner can read a report choice');
select is(public.set_crew_invoice_preference(array[pg_temp.pref_id(31)],false),false,'owner can clear the choice');
select is(public.get_crew_invoice_preference(array[pg_temp.pref_id(31)]),false,'cleared choice is gone on read');
select * from finish();
rollback;
