\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);

create function pg_temp.travel_id(n integer) returns uuid language sql immutable as $$
  select ('98000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.travel_target(n integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('id', id, 'expected_updated_at', updated_at,
    'approval_id', null, 'approval_updated_at', null))
  from public.timelogs where id = pg_temp.travel_id(n)
$$;

insert into auth.users(id, email) values
  (pg_temp.travel_id(1), 'daily-travel-owner@crewflow-demo.test'),
  (pg_temp.travel_id(2), 'daily-travel-coo@crewflow-demo.test');
delete from public.user_roles where user_id in (pg_temp.travel_id(1), pg_temp.travel_id(2));
delete from public.profiles where user_id in (pg_temp.travel_id(1), pg_temp.travel_id(2));
insert into public.profiles(id, user_id, first_name, last_name, hourly_rate, ico, bank_account, billing_street, billing_zip, billing_city) values
  (pg_temp.travel_id(11), pg_temp.travel_id(1), 'Crew', 'Driver', 250, '12345678', '123/0800', 'Street', '10000', 'Praha'),
  (pg_temp.travel_id(12), pg_temp.travel_id(2), 'Coo', 'Billing', 250, '12345678', '123/0800', 'Street', '10000', 'Praha');
insert into public.user_roles(user_id, role) values (pg_temp.travel_id(1), 'crew'), (pg_temp.travel_id(2), 'coo');
insert into public.clients(id, name, ico, street, zip, city, country)
  values (pg_temp.travel_id(3), 'Travel buyer', '87654321', 'Buyer street', '10000', 'Praha', 'CZ');
insert into public.projects(id, name, job_number, client_id)
  values (pg_temp.travel_id(4), 'Travel project', 'TRAVEL', pg_temp.travel_id(3));
insert into public.events(id, name, project_id, job_number, date_from, date_to, meal_allowance_enabled)
  select pg_temp.travel_id(n), 'Travel event ' || n, pg_temp.travel_id(4), 'TRAVEL-' || n,
    '2026-10-10', '2026-10-11', false
  from generate_series(21, 24) n;

insert into public.timelogs(id, event_id, contractor_id, status, km, travel) values
  (pg_temp.travel_id(31), pg_temp.travel_id(21), pg_temp.travel_id(11), 'pending_coo', 5,
    '[{"date":"2026-10-10","vehicle":"company","km":60},
      {"date":"2026-10-11","vehicle":"company","km":40},
      {"date":"2026-10-11","vehicle":"personal","km":2.25}]'),
  (pg_temp.travel_id(32), pg_temp.travel_id(22), pg_temp.travel_id(11), 'pending_coo', 0,
    '[{"date":"2026-10-10","vehicle":"company","km":60},
      {"date":"2026-10-11","vehicle":"company","km":39.99},
      {"date":"2026-10-11","vehicle":"personal","km":10}]'),
  (pg_temp.travel_id(33), pg_temp.travel_id(23), pg_temp.travel_id(11), 'pending_coo', 12.35, null),
  (pg_temp.travel_id(34), pg_temp.travel_id(24), pg_temp.travel_id(11), 'pending_coo', null,
    '[{"date":"2026-10-11","vehicle":"personal","km":2.25}]');
insert into public.timelog_days(timelog_id, date, time_from, time_to, day_type)
  select pg_temp.travel_id(n), shift_date, '08:00', '16:00', 'provoz'
  from generate_series(31, 34) n cross join (values ('2026-10-10'::date), ('2026-10-11'::date)) dates(shift_date);

create temp table travel_quotes(id integer primary key, quote jsonb, report jsonb);
grant all on travel_quotes to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.travel_id(2), 'role', 'authenticated')::text, true);
insert into travel_quotes
  select n, quote, quote->'preview'->'reports'->0
  from generate_series(31, 34) n
  cross join lateral (select public.get_invoice_billing_quote(array[pg_temp.travel_id(n)]) quote) q;

select is((select (report->>'km')::numeric from travel_quotes where id = 31), 107.25::numeric,
  'quote keeps total distance from both daily vehicle categories and legacy distance');
select is((select (report->>'amount_km')::numeric from travel_quotes where id = 31), 143.75::numeric,
  '100 company kilometers qualify in full and are additive with personal and legacy travel');
select is((select (report->>'amount_km')::numeric from travel_quotes where id = 32), 70::numeric,
  '99.99 company kilometers remain unpaid even when other travel exceeds the threshold');
select is((select (report->>'amount_km')::numeric from travel_quotes where id = 33), 69.16::numeric,
  'legacy distance uses the historical rate and rounds to halere');
select is((select (report->>'km_rate')::numeric from travel_quotes where id = 33), 5.60::numeric,
  'legacy financial payload keeps its original rate');
select ok((select report->>'km' is null and (report->>'amount_km')::numeric = 15.75 from travel_quotes where id = 34),
  'invalid legacy distance leaves the quote incomplete while retaining the known daily subtotal');

select count(public.resolve_timelog_approvals_atomic(pg_temp.travel_target(id), 'approved', '', (quote->>'id')::uuid))
from travel_quotes where id in (31, 34);
select is((select (source_snapshot->>'amount_km')::numeric from public.invoice_billing_sources where timelog_id = pg_temp.travel_id(31)),
  143.75::numeric, 'approval captures the exact quoted travel amount');
select count(public.repair_invoice_billing_distance(pg_temp.travel_id(98), s.id, s.contractor_id, s.updated_at,
  jsonb_build_array(jsonb_build_object('timelog_id', x.timelog_id, 'expected_updated_at', x.report_updated_at, 'km', 4))))
from public.invoice_billing_statements s join public.invoice_billing_sources x on x.statement_id = s.id
where x.timelog_id = pg_temp.travel_id(34);
select is((select (source_snapshot->>'amount_km')::numeric from public.invoice_billing_sources where timelog_id = pg_temp.travel_id(34)),
  38.15::numeric, 'legacy distance repair keeps the previously quoted daily subtotal');

select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.travel_id(1), 'role', 'authenticated')::text, true);
select count(public.confirm_invoice_billing(pg_temp.travel_id(99), s.id, s.updated_at, true))
from public.invoice_billing_statements s join public.invoice_billing_sources x on x.statement_id = s.id
where x.timelog_id = pg_temp.travel_id(31);
reset role;
select is((select i.amount_km from public.invoices i join public.invoice_timelogs x on x.invoice_id = i.id where x.timelog_id = pg_temp.travel_id(31)),
  143.75::numeric, 'issued invoice keeps the captured travel money');
select is((select i.km from public.invoice_items i join public.invoice_timelogs x on x.invoice_id = i.invoice_id where x.timelog_id = pg_temp.travel_id(31)),
  107.25::numeric, 'invoice line retains the total traveled distance');
select * from finish();
rollback;
