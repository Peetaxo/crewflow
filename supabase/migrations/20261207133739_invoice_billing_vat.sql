-- VAT applies to the issued invoice. Approved statements and line items
-- continue to hold the agreed amount before tax.
begin;

alter table public.invoices add column vat_snapshot jsonb;
alter table public.invoices add constraint invoices_vat_snapshot_valid check (
  case
    when vat_snapshot is null then true
    when jsonb_typeof(vat_snapshot->'rate')='number'
      and jsonb_typeof(vat_snapshot->'base_amount')='number'
      and jsonb_typeof(vat_snapshot->'vat_amount')='number' then
      currency='CZK'
      and coalesce(supplier_snapshot->'vatPayer'='true'::jsonb,false)
      and (billing_kind<>'self_billing' or jsonb_typeof(vat_snapshot->'items') is not distinct from 'array')
      and (vat_snapshot->>'rate')::numeric=21
      and (vat_snapshot->>'base_amount')::numeric>0
      and round((vat_snapshot->>'base_amount')::numeric,2)=(vat_snapshot->>'base_amount')::numeric
      and round((vat_snapshot->>'base_amount')::numeric * 0.21,2)=(vat_snapshot->>'vat_amount')::numeric
      and total_amount is not distinct from (vat_snapshot->>'base_amount')::numeric+(vat_snapshot->>'vat_amount')::numeric
    else false
  end
);

create trigger invoice_vat_snapshot_immutable
before update on public.invoices for each row
when (
  (old.vat_snapshot is not null or new.vat_snapshot is not null)
  and (new.vat_snapshot,new.supplier_snapshot,new.customer_snapshot,new.currency,new.total_amount,
    new.invoice_number,new.issue_date,new.taxable_supply_date,new.due_date)
  is distinct from (old.vat_snapshot,old.supplier_snapshot,old.customer_snapshot,old.currency,old.total_amount,
    old.invoice_number,old.issue_date,old.taxable_supply_date,old.due_date)
)
execute function private.invoice_billing_immutable();

-- Calculate the ordinary Czech VAT treatment using the locked statement and
-- party snapshots. Callers hold the statement and its dependency locks.
create function private.invoice_billing_vat_details(
  s public.invoice_billing_statements, p_issue_date date, p_due_date date, p_taxable_supply_date date
)
returns table (supplier_snapshot jsonb, customer_snapshot jsonb, vat_snapshot jsonb)
language plpgsql set search_path='' as $$
declare
  v_supplier jsonb := s.supplier_snapshot;
  v_customer jsonb := s.customer_snapshot;
  v_base numeric;
  v_vat_amount numeric;
  v_supplier_country text;
  v_customer_country text;
  v_supplier_dic text;
  v_customer_dic text;
  v_czech_countries constant text[] := array['cz','česko','česká republika','cesko','ceska republika','czech republic','czechia'];
begin
  -- Blank country values are defaulted in legacy previews. Require explicit
  -- domestic country values on both locked parties for a tax document.
  select lower(btrim(billing_country)) into v_supplier_country from public.profiles where id=s.contractor_id;
  select lower(btrim(country)) into v_customer_country from public.clients where id=(v_customer->>'clientId')::uuid;
  if not coalesce(v_supplier_country=any(v_czech_countries) and v_customer_country=any(v_czech_countries),false) then
   raise exception 'invoice_billing_vat_domestic_required' using errcode='22023';
  end if;
  v_supplier_dic := upper(regexp_replace(coalesce(v_supplier->>'dic',''),'[[:space:]]','','g'));
  if v_supplier_dic !~ '^CZ[0-9]{8,10}$' then
   raise exception 'invoice_billing_vat_supplier_dic_required' using errcode='22023';
  end if;
  v_customer_dic := nullif(upper(regexp_replace(coalesce(v_customer->>'dic',''),'[[:space:]]','','g')),'');
  if v_customer_dic is not null and v_customer_dic !~ '^CZ[0-9]{8,10}$' then
   raise exception 'invoice_billing_vat_customer_dic_invalid' using errcode='22023';
  end if;
  if p_taxable_supply_date is null or not isfinite(p_taxable_supply_date)
   or p_taxable_supply_date is distinct from s.preview_taxable_supply_date
   or p_issue_date is null or not isfinite(p_issue_date)
   or p_issue_date>(transaction_timestamp() at time zone 'Europe/Prague')::date
   or p_taxable_supply_date>p_issue_date or p_due_date is null
   or not isfinite(p_due_date) or p_due_date<p_issue_date then
   raise exception 'invoice_billing_vat_taxable_supply_date_invalid' using errcode='22023';
  end if;

  select sum((r->>'total_amount')::numeric) into v_base
  from jsonb_array_elements(s.financial_snapshot->'reports') r;
  if s.total_amount::text in ('NaN','Infinity','-Infinity') or s.total_amount<=0 or v_base is distinct from s.total_amount then
   raise exception 'invoice_billing_vat_base_invalid' using errcode='22023';
  end if;
  v_vat_amount := round(s.total_amount * 0.21,2);
  vat_snapshot := jsonb_build_object('rate',21,'base_amount',s.total_amount,'vat_amount',v_vat_amount);
  supplier_snapshot := v_supplier || jsonb_build_object('vatPayer',true,'dic',v_supplier_dic);
  customer_snapshot := v_customer || jsonb_build_object('dic',v_customer_dic);
  return next;
end $$;

create function private.invoice_billing_uploaded_values(
  s public.invoice_billing_statements, d public.invoice_billing_documents
)
returns table (total_amount numeric, tax_date date, supplier_snapshot jsonb, customer_snapshot jsonb, vat_snapshot jsonb)
language plpgsql set search_path='' as $$
begin
  if d.financial_version<>s.financial_version or d.identity_version<>s.identity_version or d.total_amount<>s.total_amount then
    raise exception 'invoice_billing_document_conflict' using errcode='PT409';
  end if;
  tax_date := s.preview_taxable_supply_date;
  supplier_snapshot := s.supplier_snapshot;
  customer_snapshot := s.customer_snapshot;
  return next;
end $$;

create function private.invoice_billing_issue(p_statement uuid,p_document uuid,p_vat_expected_total numeric) returns uuid language plpgsql set search_path='' as $$
declare s public.invoice_billing_statements%rowtype; d public.invoice_billing_documents%rowtype;
 v_ids uuid[];v_frozen_ids uuid[];v_invoice uuid:=gen_random_uuid();v_number text;v_sequence integer;v_year integer;v_date date;v_due date;v_path text;
 v_supplier jsonb; v_customer jsonb; v_vat jsonb; v_vat_items jsonb; v_issue_total numeric; v_tax_date date;
begin
 select * into strict s from public.invoice_billing_statements where id=p_statement for update;
 if s.superseded_by_statement_id is not null then raise exception 'invoice_billing_statement_superseded' using errcode='22023'; end if;
 if s.invoice_id is not null then return s.invoice_id; end if;
 if s.status not in('ready','document_returned','document_pending') or s.blocked_reason is not null then raise exception 'invoice_billing_not_ready' using errcode='22023'; end if;
 if (p_document is null and s.status='document_pending') or (p_document is not null and (s.status<>'document_pending' or s.active_document_id is distinct from p_document)) then
  raise exception 'invoice_billing_document_conflict' using errcode='PT409'; end if;
 select array_agg(timelog_id order by timelog_id) into v_ids from public.invoice_billing_sources where statement_id=s.id;
 -- Financial reports and current reservations must describe the same nonempty,
 -- unique, correctly bound set. Validate before identity reads or number allocation.
 if jsonb_typeof(s.financial_snapshot->'reports') is distinct from 'array' then raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end if;
 if not s.financial_verified or jsonb_array_length(s.financial_snapshot->'reports')=0 or coalesce(cardinality(v_ids),0)=0
  or exists(select 1 from jsonb_array_elements(s.financial_snapshot->'reports')r where jsonb_typeof(r) is distinct from 'object'
   or jsonb_typeof(r->'timelog_id') is distinct from 'string') then raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end if;
 begin
  select array_agg((r->>'timelog_id')::uuid order by (r->>'timelog_id')::uuid) into v_frozen_ids from jsonb_array_elements(s.financial_snapshot->'reports')r;
  if v_frozen_ids is distinct from v_ids or cardinality(v_frozen_ids)<>(select count(distinct id) from unnest(v_frozen_ids)id)
   or exists(select 1 from jsonb_array_elements(s.financial_snapshot->'reports')r join public.invoice_billing_sources x on x.timelog_id=(r->>'timelog_id')::uuid
    where x.statement_id=s.id and ((r->>'contractor_id')::uuid is distinct from s.contractor_id or (r->>'contractor_user_id')::uuid is distinct from s.contractor_user_id
     or (r->>'event_id')::uuid is distinct from x.event_id or (r->>'report_updated_at')::timestamptz is distinct from x.report_updated_at)) then
   raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end if;
 exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end;
 perform private.invoice_billing_lock_statement_sources(s.id);
 if not private.invoice_billing_identity_matches(s.id) then raise exception 'invoice_billing_identity_refresh_required' using errcode='PT409'; end if;
 if p_document is null and not private.invoice_billing_preview_is_current(s.id) then raise exception 'invoice_billing_preview_expired' using errcode='PT409'; end if;
 if not exists(select 1 from public.profiles where id=s.contractor_id and user_id=s.contractor_user_id)
  or exists(select 1 from public.timelogs t join public.invoice_billing_sources x on x.timelog_id=t.id where x.statement_id=s.id
   and (t.status<>'approved' or t.contractor_id<>s.contractor_id or t.event_id<>x.event_id or t.updated_at is distinct from x.report_updated_at))
  or exists(select 1 from public.invoice_timelogs where timelog_id=any(v_ids)) then raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end if;
 v_supplier := s.supplier_snapshot;
 v_customer := s.customer_snapshot;
 v_tax_date := s.preview_taxable_supply_date;
 if p_vat_expected_total is not null then
  -- Same statement/source/profile locks as approval and the issue worker. The
  -- worker takes its job before the statement, so only read the job here.
  if s.contractor_user_id is distinct from auth.uid() or not public.has_role(auth.uid(),'crew') then
   raise exception 'invoice_billing_unauthorized' using errcode='42501';
  end if;
  if exists (select 1 from public.invoice_billing_consents c where c.contractor_id=s.contractor_id and c.enabled) then
   raise exception 'invoice_billing_vat_consent_conflict' using errcode='PT409';
  end if;
  if exists (select 1 from private.invoice_billing_jobs j where j.statement_id=s.id and j.kind='issue' and j.status in('queued','running')) then
   raise exception 'invoice_billing_vat_job_conflict' using errcode='PT409';
  end if;

  select a.supplier_snapshot,a.customer_snapshot,a.vat_snapshot
  into v_supplier,v_customer,v_vat
  from private.invoice_billing_vat_details(s,s.preview_issue_date,s.preview_due_date,s.preview_taxable_supply_date) a;
  v_issue_total := (v_vat->>'base_amount')::numeric + (v_vat->>'vat_amount')::numeric;
  if v_issue_total is distinct from p_vat_expected_total then
   raise exception 'invoice_billing_conflict' using errcode='PT409';
  end if;

  select jsonb_agg(jsonb_build_object(
    'job_number',r->'job_number','event_name',r->'event_name','hours',r->'hours','hourly_rate',r->'hourly_rate',
    'amount_hours',r->'amount_hours','km',r->'km','km_rate',r->'km_rate','amount_km',r->'amount_km',
    'amount_meals',r->'amount_meals','amount_receipts',r->'amount_receipts','total_amount',r->'total_amount'
  ) order by r->>'timelog_id') into v_vat_items
  from jsonb_array_elements(s.financial_snapshot->'reports') r;
  v_vat := v_vat || jsonb_build_object('items',v_vat_items);
 end if;
 if p_document is not null then
  select * into strict d from public.invoice_billing_documents where id=p_document and statement_id=s.id;
  v_number:=d.external_invoice_number;v_date:=d.issue_date;v_due:=d.due_date;v_path:=d.storage_path;
  select a.total_amount,a.tax_date,a.supplier_snapshot,a.customer_snapshot,a.vat_snapshot
  into v_issue_total,v_tax_date,v_supplier,v_customer,v_vat
  from private.invoice_billing_uploaded_values(s,d) a;
 else
  v_date:=s.preview_issue_date;v_due:=s.preview_due_date;
  v_year:=extract(year from v_date)::integer;
  for v_allocation_attempt in 1..32 loop
   insert into public.invoice_number_sequences(invoice_year,supplier_profile_id,last_number) values(v_year,s.contractor_id,1)
   on conflict(invoice_year,supplier_profile_id) do update set last_number=public.invoice_number_sequences.last_number+1,updated_at=clock_timestamp()
   returning last_number into v_sequence;
   v_number:='SF-'||v_year||'-'||upper(substr(replace(s.contractor_id::text,'-',''),1,8))||'-'||lpad(v_sequence::text,greatest(4,length(v_sequence::text)),'0');
   exit when not exists(select 1 from public.invoices where contractor_id=s.contractor_id and invoice_number=v_number);
   if v_allocation_attempt=32 then raise exception 'invoice_billing_number_allocation_conflict' using errcode='PT409'; end if;
  end loop;
 end if;
 if exists(select 1 from public.invoices where contractor_id=s.contractor_id and invoice_number=v_number) then raise exception 'invoice_billing_supplier_number_duplicate' using errcode='23505'; end if;
 insert into public.invoices(id,status,sent_at,contractor_id,event_id,timelog_id,job_number,total_hours,amount_hours,amount_km,amount_meals,amount_receipts,total_amount,
  invoice_number,issue_date,taxable_supply_date,due_date,currency,supplier_snapshot,customer_snapshot,pdf_path,pdf_generated_at,billing_kind,billing_statement_id,billing_document_id,vat_snapshot)
 select v_invoice,'sent'::public.invoice_status,clock_timestamp(),s.contractor_id,case when cardinality(v_ids)=1 then (r->>'event_id')::uuid end,case when cardinality(v_ids)=1 then v_ids[1] end,
  string_agg(distinct r->>'job_number',', '),sum((r->>'hours')::numeric),sum((r->>'amount_hours')::numeric),sum((r->>'amount_km')::numeric),sum((r->>'amount_meals')::numeric),0,
  coalesce(v_issue_total,sum((r->>'total_amount')::numeric)),v_number,v_date,v_tax_date,v_due,s.currency,v_supplier,v_customer,v_path,
  case when p_document is not null then clock_timestamp() end,case when p_document is null then 'self_billing' else 'uploaded' end,s.id,p_document,v_vat
 from jsonb_array_elements(s.financial_snapshot->'reports')r group by case when cardinality(v_ids)=1 then (r->>'event_id')::uuid end;
 insert into public.invoice_items(invoice_id,event_id,job_number,hours,amount_hours,km,amount_km,amount_meals,amount_receipts,total_amount)
 select v_invoice,(r->>'event_id')::uuid,r->>'job_number',(r->>'hours')::numeric,(r->>'amount_hours')::numeric,(r->>'km')::numeric,(r->>'amount_km')::numeric,(r->>'amount_meals')::numeric,0,(r->>'total_amount')::numeric
 from jsonb_array_elements(s.financial_snapshot->'reports')r;
 insert into public.invoice_timelogs(invoice_id,timelog_id) select v_invoice,id from unnest(v_ids)id;
 insert into private.invoice_billing_write_permits(transaction_id,timelog_id,invoice_id,actor_id) select pg_current_xact_id(),id,v_invoice,auth.uid() from unnest(v_ids)id;
 update public.timelogs set status='invoiced' where id=any(v_ids);
 delete from private.invoice_billing_write_permits where transaction_id=pg_current_xact_id();
 update public.invoice_billing_statements set status='issued',invoice_id=v_invoice,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=s.id;
 if p_document is null then insert into private.invoice_billing_jobs(kind,statement_id,invoice_id) values('pdf',s.id,v_invoice) on conflict(statement_id,kind) do nothing; end if;
 return v_invoice;
end $$;
-- Preserve the existing issue entry point for standing consent, explicit
-- non-VAT confirmations, and acceptance of externally supplied documents.
create or replace function private.invoice_billing_issue(p_statement uuid,p_document uuid default null)
returns uuid language sql set search_path='' as $$
  select private.invoice_billing_issue(p_statement,p_document,null::numeric)
$$;

create function private.confirm_invoice_billing_vat(
  p_request_id uuid,
  p_statement_id uuid,
  p_expected_updated_at timestamptz,
  p_expected_total_amount numeric,
  p_confirmed boolean
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_profile uuid;
  v_actor uuid := auth.uid();
  v_payload jsonb;
  v_result jsonb;
  s public.invoice_billing_statements%rowtype;
begin
  v_profile := private.invoice_billing_actor('crew');
  if not exists (
    select 1 from public.invoice_billing_statements
    where id=p_statement_id and contractor_id=v_profile and contractor_user_id=v_actor
  ) then
    raise exception 'invoice_billing_unauthorized' using errcode='42501';
  end if;

  v_payload := jsonb_build_object('statement_id',p_statement_id,'expected_updated_at',p_expected_updated_at,
    'expected_total_amount',p_expected_total_amount,'confirmed',p_confirmed);
  v_result := private.invoice_billing_replay(p_request_id,v_actor,'confirm_vat',v_payload);
  if v_result is not null then return v_result; end if;
  if p_confirmed is distinct from true then
    raise exception 'invoice_billing_vat_confirmation_required' using errcode='22023';
  end if;

  select * into strict s from public.invoice_billing_statements where id=p_statement_id for update;
  if s.superseded_by_statement_id is not null then
    raise exception 'invoice_billing_statement_superseded' using errcode='22023';
  end if;
  if s.updated_at is distinct from p_expected_updated_at or p_expected_total_amount is null then
    raise exception 'invoice_billing_conflict' using errcode='PT409';
  end if;
  if s.status not in('ready','document_returned') then
    raise exception 'invoice_billing_not_ready' using errcode='22023';
  end if;

  perform private.invoice_billing_issue(s.id,null,p_expected_total_amount);
  v_result := jsonb_build_object('statement',private.invoice_billing_result(s.id));
  insert into private.invoice_billing_requests values(p_request_id,v_actor,'confirm_vat',v_payload,v_result,clock_timestamp());
  return v_result;
end $$;

create function public.confirm_invoice_billing_vat(
  p_request_id uuid,
  p_statement_id uuid,
  p_expected_updated_at timestamptz,
  p_expected_total_amount numeric,
  p_confirmed boolean
)
returns jsonb language sql set search_path='' as $$
  select private.confirm_invoice_billing_vat(p_request_id,p_statement_id,p_expected_updated_at,p_expected_total_amount,p_confirmed)
$$;

revoke all on function private.invoice_billing_issue(uuid,uuid,numeric),
  private.invoice_billing_vat_details(public.invoice_billing_statements,date,date,date),
  private.invoice_billing_uploaded_values(public.invoice_billing_statements,public.invoice_billing_documents),
  private.confirm_invoice_billing_vat(uuid,uuid,timestamptz,numeric,boolean),
  public.confirm_invoice_billing_vat(uuid,uuid,timestamptz,numeric,boolean)
from public,anon,authenticated,service_role;

grant execute on function private.confirm_invoice_billing_vat(uuid,uuid,timestamptz,numeric,boolean),
  public.confirm_invoice_billing_vat(uuid,uuid,timestamptz,numeric,boolean)
to authenticated;

notify pgrst,'reload schema';

commit;
