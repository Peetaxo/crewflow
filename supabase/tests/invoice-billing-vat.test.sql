-- Synthetic fixtures only. Run against an isolated local database.
\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select has_function('public', 'confirm_invoice_billing_vat',
  array['uuid','uuid','timestamp with time zone','numeric','boolean'], 'Crew has an explicit per-statement VAT confirmation RPC');
select ok(not has_function_privilege('anon','public.confirm_invoice_billing_vat(uuid,uuid,timestamptz,numeric,boolean)','execute'),
  'anonymous callers cannot execute VAT confirmation');

create function pg_temp.vat_id(n integer) returns uuid language sql immutable as $$
  select ('9a000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;

insert into auth.users(id,email)
select pg_temp.vat_id(n),'billing-vat-' || n || '@example.invalid' from generate_series(1,5) n;
delete from public.user_roles where user_id in (select pg_temp.vat_id(n) from generate_series(1,5) n);
delete from public.profiles where user_id in (select pg_temp.vat_id(n) from generate_series(1,5) n);
insert into public.profiles(id,user_id,first_name,last_name,ico,dic,bank_account,billing_street,billing_zip,billing_city,billing_country,hourly_rate)
select pg_temp.vat_id(n+10),pg_temp.vat_id(n),'Billing VAT',n::text,'12345678',case when n<>3 then 'cz 12345678' end,
  '123/0800','Test street','10000','Praha','Česká republika',250 from generate_series(1,5) n;
insert into public.user_roles(user_id,role) values
  (pg_temp.vat_id(1),'crew'),(pg_temp.vat_id(2),'crew'),(pg_temp.vat_id(3),'crew'),(pg_temp.vat_id(4),'coo'),(pg_temp.vat_id(5),'crewhead');
insert into public.clients(id,name,ico,dic,street,zip,city,country) values
  (pg_temp.vat_id(50),'VAT buyer','87654321','CZ87654321','Buyer street','10000','Praha','Czechia'),
  (pg_temp.vat_id(60),'Foreign buyer','87654321','DE123456789','Buyer street','10000','Berlin','DE');
insert into public.projects(id,name,job_number,client_id) values
  (pg_temp.vat_id(51),'VAT billing project','BILL-VAT',pg_temp.vat_id(50)),
  (pg_temp.vat_id(61),'Foreign billing project','BILL-FOREIGN',pg_temp.vat_id(60));
insert into public.events(id,name,project_id,job_number,date_from,date_to,meal_allowance_enabled)
select pg_temp.vat_id(n),'VAT event '||n,pg_temp.vat_id(case when n=104 then 61 else 51 end),'VAT-'||n,
  (transaction_timestamp() at time zone 'Europe/Prague')::date + case when n=105 then 1 else -1 end,
  (transaction_timestamp() at time zone 'Europe/Prague')::date + case when n=105 then 1 else -1 end,false
from generate_series(101,107) n;
insert into public.timelogs(id,event_id,contractor_id,status,km)
select pg_temp.vat_id(n+100),pg_temp.vat_id(n),pg_temp.vat_id(case when n=103 then 13 else 11 end),'pending_coo',0
from generate_series(101,107) n;
insert into public.timelog_days(timelog_id,date,time_from,time_to,day_type)
select pg_temp.vat_id(n+100),date_from,'08:00','18:00','provoz'
from generate_series(101,107) n join public.events e on e.id=pg_temp.vat_id(n);

create temporary table vat_fixtures(n integer primary key, statement jsonb);
grant select,insert on vat_fixtures to authenticated;
create temporary table vat_results(name text primary key, result jsonb);
grant select,insert on vat_results to authenticated,service_role;
create function pg_temp.approve(n integer) returns jsonb language plpgsql as $$
declare v_id uuid := pg_temp.vat_id(n); v_quote uuid; v_targets jsonb;
begin
  v_quote := (public.get_invoice_billing_quote(array[v_id])->>'id')::uuid;
  select jsonb_build_array(jsonb_build_object('id',id,'expected_updated_at',updated_at,'approval_id',null,'approval_updated_at',null))
  into v_targets from public.timelogs where id=v_id;
  return public.resolve_timelog_approvals_atomic(v_targets,'approved','',v_quote);
end $$;

create function pg_temp.confirm_vat(n integer, p_request integer, p_amount numeric default 3025, p_confirmed boolean default true,
  p_version_delta interval default interval '0 seconds') returns jsonb language sql as $$
  select public.confirm_invoice_billing_vat(pg_temp.vat_id(p_request),(statement->>'id')::uuid,
    (statement->>'updated_at')::timestamptz + p_version_delta,p_amount,p_confirmed)
  from pg_temp.vat_fixtures where vat_fixtures.n=confirm_vat.n
$$;

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(4),'role','authenticated')::text,true);
select pg_temp.approve(n) from generate_series(201,206) n;
insert into vat_fixtures(n,statement)
select n,to_jsonb(s) from generate_series(201,206) n
join public.invoice_billing_sources x on x.timelog_id=pg_temp.vat_id(n)
join public.invoice_billing_statements s on s.id=x.statement_id;

select throws_ok($$select pg_temp.confirm_vat(201,300)$$,'42501','invoice_billing_unauthorized','COO cannot issue someone else’s VAT invoice');
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(2),'role','authenticated')::text,true);
select throws_ok($$select pg_temp.confirm_vat(201,300)$$,'42501','invoice_billing_unauthorized','unrelated Crew cannot issue a VAT invoice');
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(3),'role','authenticated')::text,true);
select throws_ok($$select pg_temp.confirm_vat(203,300)$$,'22023','invoice_billing_vat_supplier_dic_required','VAT confirmation requires a usable frozen supplier DIČ');

select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(1),'role','authenticated')::text,true);
select throws_ok($$select pg_temp.confirm_vat(201,300,3025,false)$$,'22023','invoice_billing_vat_confirmation_required','VAT self-billing requires an explicit declaration');
select throws_ok($$select pg_temp.confirm_vat(201,300,2500)$$,'PT409','invoice_billing_conflict','client must confirm the gross payable amount');
select throws_ok($$select pg_temp.confirm_vat(201,300,3025,true,interval '1 second')$$,'PT409','invoice_billing_conflict','stale statement versions cannot issue a VAT invoice');
select throws_ok($$select pg_temp.confirm_vat(204,300)$$,'22023','invoice_billing_vat_domestic_required','foreign buyer cannot use Czech domestic VAT confirmation');
select throws_ok($$select pg_temp.confirm_vat(205,300)$$,'22023','invoice_billing_vat_taxable_supply_date_invalid','a future DUZP cannot issue a VAT invoice');

insert into vat_results values('consent',public.set_self_billing_consent(pg_temp.vat_id(310),true,null,true));
select throws_ok($$select pg_temp.confirm_vat(201,300)$$,'PT409','invoice_billing_vat_consent_conflict','standing non-VAT consent must be disabled before individual VAT issuance');
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(4),'role','authenticated')::text,true);
select pg_temp.approve(207);
insert into vat_fixtures(n,statement)
select 207,to_jsonb(s) from public.invoice_billing_sources x
join public.invoice_billing_statements s on s.id=x.statement_id where x.timelog_id=pg_temp.vat_id(207);
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(1),'role','authenticated')::text,true);
select public.set_self_billing_consent(pg_temp.vat_id(311),false,
  (select (result->>'updated_at')::timestamptz from vat_results where name='consent'),false);
select throws_ok($$select pg_temp.confirm_vat(207,300)$$,'PT409','invoice_billing_vat_job_conflict','a queued non-VAT issuance must settle before VAT issuance');

insert into vat_results values('vat',pg_temp.confirm_vat(201,300));
select is(pg_temp.confirm_vat(201,300),(select result from vat_results where name='vat'),'VAT confirmation replays for the exact request');
select throws_ok($$select pg_temp.confirm_vat(201,300,2500)$$,'22023','invoice_billing_request_conflict','reusing confirmation request with another amount fails');
select is((select result->'statement'->>'status' from vat_results where name='vat'),'issued','VAT confirmation issues the reserved statement');
select is((select (result->'statement'->>'total_amount')::numeric from vat_results where name='vat'),2500::numeric,'approved statement remains the tax base');
select is((select result->'statement'->'supplier_snapshot'->>'vatPayer' from vat_results where name='vat'),'false','statement preserves the existing preview snapshot shape');

insert into vat_results
select 'nonvat',public.confirm_invoice_billing(pg_temp.vat_id(320),(statement->>'id')::uuid,(statement->>'updated_at')::timestamptz,true)
from vat_fixtures where n=202;
reset role;

select is((select i.total_amount from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  3025::numeric,'invoice is payable at the gross VAT amount');
select is((select i.vat_snapshot-'items' from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  '{"rate":21,"base_amount":2500,"vat_amount":525}'::jsonb,'VAT invoice freezes rate, tax base, and rounded VAT amount');
select is((select i.vat_snapshot->'items' from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  '[{"job_number":"VAT-101","event_name":"VAT event 101","hours":10,"hourly_rate":250,"amount_hours":2500,"km":0,"km_rate":5.60,"amount_km":0,"amount_meals":0,"amount_receipts":0,"total_amount":2500}]'::jsonb,
  'VAT invoice freezes service description, extent, unit price, and untaxed amounts');
select throws_ok($$update public.invoices set supplier_snapshot=supplier_snapshot||'{"dic":"CZ99999999"}'::jsonb
  where id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')$$,
  '42501','invoice_billing_history_immutable','issued tax identity cannot be rewritten');
select is((select i.supplier_snapshot->>'dic' from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  'CZ12345678','invoice freezes normalized supplier DIČ');
select is((select i.supplier_snapshot->>'vatPayer' from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  'true','invoice records the supplier VAT declaration');
select is((select sum(i.total_amount) from public.invoice_items i where i.invoice_id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat')),
  2500::numeric,'invoice items remain tax-exclusive');
select is((select i.total_amount from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='nonvat')),
  2500::numeric,'non-VAT payable amount stays at the approved amount');
select is((select i.vat_snapshot from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='nonvat')),
  null::jsonb,'non-VAT invoice has no VAT snapshot');

update private.invoice_billing_jobs set available_at='infinity',locked_until='infinity'
where statement_id is distinct from (select (result->'statement'->>'id')::uuid from vat_results where name='vat');
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into vat_results values('claimed',public.claim_invoice_billing_jobs(1));
insert into vat_results
select 'render',public.process_invoice_billing_job((j->>'id')::uuid,(j->>'lease_token')::uuid)
from vat_results,jsonb_array_elements(result->'jobs') j where name='claimed';
select is((select result->>'status' from vat_results where name='render'),'render','VAT confirmation uses the existing durable PDF job');
select is((select (result->'invoice'->'vat_snapshot')-'items' from vat_results where name='render'),
  '{"rate":21,"base_amount":2500,"vat_amount":525}'::jsonb,'PDF job reads the issued VAT snapshot');
select is((select result->'invoice'->'vat_snapshot'->'items'->0->>'event_name' from vat_results where name='render'),
  'VAT event 101','PDF job reads the frozen service subject');
reset role;

select has_function('public','register_invoice_billing_document_vat',
  array['uuid','uuid','uuid','timestamp with time zone','text','text','bigint','text','date','date','numeric','date'],
  'service can register the original VAT document for the approved statement');
select ok(not has_function_privilege('authenticated',
  'public.register_invoice_billing_document_vat(uuid,uuid,uuid,timestamptz,text,text,bigint,text,date,date,numeric,date)','execute'),
  'browser callers cannot bypass the document upload service');
create function pg_temp.vat_document_path(p_statement uuid,p_request uuid) returns text language sql immutable as $$
  select 'billing-statements/'||p_statement||'/documents/'||p_request||'.pdf'
$$;
insert into storage.objects(bucket_id,name,metadata)
select 'invoice-pdfs',pg_temp.vat_document_path((statement->>'id')::uuid,pg_temp.vat_id(330)),
  '{"size":91,"mimetype":"application/pdf"}' from vat_fixtures where n=206;
grant select on vat_fixtures to service_role;
create function pg_temp.register_vat_document(p_gross numeric,p_date_adjustment integer default 0) returns jsonb language sql as $$
  select public.register_invoice_billing_document_vat(pg_temp.vat_id(330),pg_temp.vat_id(1),(statement->>'id')::uuid,
    (statement->>'updated_at')::timestamptz,pg_temp.vat_document_path((statement->>'id')::uuid,pg_temp.vat_id(330)),
    repeat('a',64),91::bigint,'VAT-ORIGINAL',(statement->>'preview_issue_date')::date,
    (statement->>'preview_due_date')::date,p_gross,(statement->>'preview_taxable_supply_date')::date+p_date_adjustment)
  from pg_temp.vat_fixtures where n=206
$$;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select throws_ok($$select pg_temp.register_vat_document(2500)$$,'22023','invoice_billing_document_invalid','VAT original confirmed for the base instead of gross is rejected');
select throws_ok($$select pg_temp.register_vat_document(3025,1)$$,'22023','invoice_billing_vat_taxable_supply_date_invalid','VAT original requires the approved date of supply');
insert into vat_results values('vat_document',pg_temp.register_vat_document(3025));
select is(pg_temp.register_vat_document(3025),(select result from vat_results where name='vat_document'),'exact VAT upload retries replay the saved document');
select is((select result->'statement'->>'status' from vat_results where name='vat_document'),'document_pending','VAT original goes through the normal review');
select is((select (result->'document'->>'total_amount')::numeric from vat_results where name='vat_document'),3025::numeric,'review receipt reports the confirmed original gross');
select ok((select not (result->'document' ? 'vat_snapshot') from vat_results where name='vat_document'),'review receipt preserves its existing document schema');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vat_id(5),'role','authenticated')::text,true);
insert into vat_results
select 'vat_document_review',public.review_invoice_billing_document(pg_temp.vat_id(331),(result->'statement'->>'id')::uuid,
  (result->'document'->>'id')::uuid,(result->'statement'->>'updated_at')::timestamptz,'accept','')
from vat_results where name='vat_document';
reset role;
select is((select jsonb_build_object('vat',i.vat_snapshot,'gross',i.total_amount,'path',i.pdf_path,'kind',i.billing_kind)
  from public.invoices i where i.id=(select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat_document_review')),
  (select jsonb_build_object('vat','{"rate":21,"base_amount":2500,"vat_amount":525}'::jsonb,'gross',3025,
    'path',result->'document'->>'storage_path','kind','uploaded') from vat_results where name='vat_document'),
  'accepted VAT original uses its unchanged uploaded PDF and records the VAT breakdown');
select is((select count(*) from private.invoice_billing_jobs where kind='pdf' and statement_id=
  (select (result->'statement'->>'id')::uuid from vat_results where name='vat_document')),0::bigint,
  'accepted original does not have a generated PDF job');
select is((select sum(i.total_amount) from public.invoice_items i where i.invoice_id=
  (select (result->'statement'->>'invoice_id')::uuid from vat_results where name='vat_document_review')),2500::numeric,
  'accepted VAT original records the approved tax-exclusive item total');

select * from finish();
rollback;
