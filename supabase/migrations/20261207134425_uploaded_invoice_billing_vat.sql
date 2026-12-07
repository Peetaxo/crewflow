-- Preserve the uploaded file and its existing public receipt. Tax metadata
-- sits alongside the immutable document and is consumed only on acceptance.
begin;

create table private.invoice_billing_document_vat (
  document_id uuid primary key references public.invoice_billing_documents(id) on delete restrict,
  taxable_supply_date date not null,
  vat_snapshot jsonb not null,
  supplier_snapshot jsonb not null,
  customer_snapshot jsonb not null
);
alter table private.invoice_billing_document_vat enable row level security;
revoke all on private.invoice_billing_document_vat from public,anon,authenticated,service_role;

create trigger invoice_billing_document_vat_immutable
before update or delete on private.invoice_billing_document_vat
for each row execute function private.invoice_billing_immutable();

create or replace function private.invoice_billing_uploaded_values(
  s public.invoice_billing_statements, d public.invoice_billing_documents
)
returns table (total_amount numeric, tax_date date, supplier_snapshot jsonb, customer_snapshot jsonb, vat_snapshot jsonb)
language plpgsql set search_path='' as $$
declare
  v_tax private.invoice_billing_document_vat%rowtype;
begin
  if d.financial_version<>s.financial_version or d.identity_version<>s.identity_version then
    raise exception 'invoice_billing_document_conflict' using errcode='PT409';
  end if;
  select * into v_tax from private.invoice_billing_document_vat where document_id=d.id;
  if found then
    total_amount := (v_tax.vat_snapshot->>'base_amount')::numeric+(v_tax.vat_snapshot->>'vat_amount')::numeric;
    if d.total_amount is distinct from total_amount or s.total_amount is distinct from (v_tax.vat_snapshot->>'base_amount')::numeric
      or v_tax.taxable_supply_date is distinct from s.preview_taxable_supply_date then
      raise exception 'invoice_billing_document_conflict' using errcode='PT409';
    end if;
    tax_date := v_tax.taxable_supply_date;
    supplier_snapshot := v_tax.supplier_snapshot;
    customer_snapshot := v_tax.customer_snapshot;
    vat_snapshot := v_tax.vat_snapshot;
  else
    if d.total_amount<>s.total_amount then
      raise exception 'invoice_billing_document_conflict' using errcode='PT409';
    end if;
    tax_date := s.preview_taxable_supply_date;
    supplier_snapshot := s.supplier_snapshot;
    customer_snapshot := s.customer_snapshot;
  end if;
  return next;
end $$;

create function private.register_invoice_billing_document(p_request_id uuid,p_uploader_user_id uuid,p_statement_id uuid,p_expected_updated_at timestamptz,p_storage_path text,p_sha256 text,p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,p_total_amount numeric,p_taxable_supply_date date,p_is_vat boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_payload jsonb;v_result jsonb;s public.invoice_billing_statements%rowtype;v_document uuid;
 v_kind text := case when p_is_vat then 'upload_vat' else 'upload' end;
 v_supplier jsonb; v_customer jsonb; v_vat jsonb; v_total numeric;
begin
 if p_uploader_user_id is null or not public.has_role(p_uploader_user_id,'crew') or (select count(*) from public.profiles where user_id=p_uploader_user_id)<>1 then raise exception 'invoice_billing_unauthorized' using errcode='42501'; end if;
 if not exists(select 1 from public.invoice_billing_statements owned_statement join public.profiles p on p.id=owned_statement.contractor_id
  where owned_statement.id=p_statement_id and owned_statement.contractor_user_id=p_uploader_user_id and p.user_id=p_uploader_user_id) then raise exception 'invoice_billing_unauthorized' using errcode='42501'; end if;
 v_payload:=jsonb_build_object('statement_id',p_statement_id,'expected_updated_at',p_expected_updated_at,'path',p_storage_path,'sha256',p_sha256,'byte_size',p_byte_size,'invoice_number',p_invoice_number,'issue_date',p_issue_date,'due_date',p_due_date,'total_amount',p_total_amount);
 if p_is_vat then
  v_payload := v_payload || jsonb_build_object('taxable_supply_date',p_taxable_supply_date);
 end if;
 v_result:=private.invoice_billing_replay(p_request_id,p_uploader_user_id,v_kind,v_payload);if v_result is not null then return v_result; end if;
 select * into s from public.invoice_billing_statements where id=p_statement_id for update;
 if s.superseded_by_statement_id is not null then raise exception 'invoice_billing_statement_superseded' using errcode='22023'; end if;
 if s.updated_at is distinct from p_expected_updated_at then raise exception 'invoice_billing_conflict' using errcode='PT409'; end if;
 if s.status not in('ready','document_returned') then raise exception 'invoice_billing_not_ready' using errcode='22023'; end if;
 perform private.invoice_billing_lock_statement_sources(s.id);
 if not private.invoice_billing_identity_matches(s.id) then raise exception 'invoice_billing_identity_refresh_required' using errcode='PT409'; end if;
 perform id from public.profiles where id=s.contractor_id and user_id=p_uploader_user_id for update;
 if not found then raise exception 'invoice_billing_unauthorized' using errcode='42501'; end if;
 v_total := s.total_amount;
 if p_is_vat then
  select a.supplier_snapshot,a.customer_snapshot,a.vat_snapshot
  into v_supplier,v_customer,v_vat
  from private.invoice_billing_vat_details(s,p_issue_date,p_due_date,p_taxable_supply_date) a;
  v_total := (v_vat->>'base_amount')::numeric+(v_vat->>'vat_amount')::numeric;
 end if;
 if p_storage_path is distinct from 'billing-statements/'||s.id||'/documents/'||p_request_id||'.pdf'
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' or p_byte_size is null or p_byte_size<=0 or p_byte_size>5242880
  or btrim(coalesce(p_invoice_number,''))='' or p_issue_date is null or p_due_date is null or p_due_date<p_issue_date
  or p_total_amount is distinct from v_total then raise exception 'invoice_billing_document_invalid' using errcode='22023'; end if;
 if not exists(select 1 from storage.objects where bucket_id='invoice-pdfs' and name=p_storage_path
  and coalesce((metadata->>'size')::bigint,0)=p_byte_size and metadata->>'mimetype'='application/pdf') then raise exception 'invoice_billing_upload_unverified' using errcode='22023'; end if;
 if exists(select 1 from public.invoices where contractor_id=s.contractor_id and invoice_number=btrim(p_invoice_number)) then raise exception 'invoice_billing_supplier_number_duplicate' using errcode='23505'; end if;
 insert into public.invoice_billing_documents(statement_id,request_id,uploader_user_id,statement_updated_at,financial_version,identity_version,storage_path,sha256,byte_size,external_invoice_number,issue_date,due_date,total_amount)
 values(s.id,p_request_id,p_uploader_user_id,p_expected_updated_at,s.financial_version,s.identity_version,p_storage_path,p_sha256,p_byte_size,btrim(p_invoice_number),p_issue_date,p_due_date,p_total_amount) returning id into v_document;
 if p_is_vat then
  insert into private.invoice_billing_document_vat(document_id,taxable_supply_date,vat_snapshot,supplier_snapshot,customer_snapshot)
  values(v_document,p_taxable_supply_date,v_vat,v_supplier,v_customer);
 end if;
 update public.invoice_billing_statements set status='document_pending',active_document_id=v_document,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=s.id;
 v_result:=jsonb_build_object('statement',private.invoice_billing_result(s.id),'document',(select to_jsonb(d) from public.invoice_billing_documents d where id=v_document));
 insert into private.invoice_billing_requests values(p_request_id,p_uploader_user_id,v_kind,v_payload,v_result,clock_timestamp());return v_result;
end $$;

-- Retain the old signature, request identity, and storage receipt for
-- non-VAT documents and retries made before this migration.
create or replace function private.register_invoice_billing_document(
  p_request_id uuid,p_uploader_user_id uuid,p_statement_id uuid,p_expected_updated_at timestamptz,
  p_storage_path text,p_sha256 text,p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,
  p_total_amount numeric
)
returns jsonb language sql set search_path='' as $$
  select private.register_invoice_billing_document(
    p_request_id,p_uploader_user_id,p_statement_id,p_expected_updated_at,
    p_storage_path,p_sha256,p_byte_size,p_invoice_number,p_issue_date,p_due_date,p_total_amount,null::date,false
  )
$$;

create function public.register_invoice_billing_document_vat(
  p_request_id uuid,p_uploader_user_id uuid,p_statement_id uuid,p_expected_updated_at timestamptz,
  p_storage_path text,p_sha256 text,p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,
  p_total_amount numeric,p_taxable_supply_date date
)
returns jsonb language sql set search_path='' as $$
  select private.register_invoice_billing_document(
    p_request_id,p_uploader_user_id,p_statement_id,p_expected_updated_at,
    p_storage_path,p_sha256,p_byte_size,p_invoice_number,p_issue_date,p_due_date,p_total_amount,p_taxable_supply_date,true
  )
$$;

revoke all on function private.register_invoice_billing_document(uuid,uuid,uuid,timestamptz,text,text,bigint,text,date,date,numeric,date,boolean),
  public.register_invoice_billing_document_vat(uuid,uuid,uuid,timestamptz,text,text,bigint,text,date,date,numeric,date)
from public,anon,authenticated,service_role;

grant execute on function private.register_invoice_billing_document(uuid,uuid,uuid,timestamptz,text,text,bigint,text,date,date,numeric,date,boolean),
  public.register_invoice_billing_document_vat(uuid,uuid,uuid,timestamptz,text,text,bigint,text,date,date,numeric,date)
to service_role;

notify pgrst,'reload schema';

commit;
