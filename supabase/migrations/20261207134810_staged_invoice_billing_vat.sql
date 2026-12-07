-- Attach a VAT original before the hours are approved. Preserve the staged
-- PDF and reconcile its confirmed gross amount against the eventual approval.
begin;

alter table private.shift_invoice_uploads
  add column vat_taxable_supply_date date,
  add column vat_supplier_snapshot jsonb,
  add constraint shift_invoice_uploads_vat_fields check (
    (vat_taxable_supply_date is null)=(vat_supplier_snapshot is null)
  );

alter table private.shift_invoice_statement_files
  drop constraint shift_invoice_statement_files_reason_check,
  add constraint shift_invoice_statement_files_reason_check
    check (reason in ('amount_changed','customer_changed','scope_changed','document_unavailable','tax_details_changed'));

create function private.register_shift_invoice_upload(
  p_user_id uuid,p_timelog_ids uuid[],p_customer_id uuid,p_request_id uuid,p_storage_path text,p_sha256 text,
  p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,p_total_amount numeric,p_taxable_supply_date date
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_existing private.shift_invoice_uploads%rowtype;
  v_ids uuid[] := private.shift_invoice_sorted_ids(p_timelog_ids);
  v_profile uuid;
  v_customer jsonb;
  v_invoice_number text := btrim(p_invoice_number);
begin
  if p_user_id is null or p_request_id is null or p_customer_id is null or v_ids is null
    or p_storage_path is distinct from 'billing-statements/'||p_request_id||'/documents/'||p_request_id||'.pdf'
    or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' or p_byte_size is null or p_byte_size not between 1 and 5242880
    or v_invoice_number is null or char_length(v_invoice_number) not between 1 and 120
    or p_issue_date is null or p_due_date is null or not isfinite(p_issue_date) or not isfinite(p_due_date) or p_due_date<p_issue_date
    or (p_taxable_supply_date is not null and (not isfinite(p_taxable_supply_date)
      or p_taxable_supply_date>p_issue_date or p_issue_date>(transaction_timestamp() at time zone 'Europe/Prague')::date
      or p_total_amount<=0))
    or p_total_amount is null or p_total_amount not between 0 and 9999999999.99 or round(p_total_amount,2)<>p_total_amount then
    raise exception 'invoice_billing_document_invalid' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shift-invoice-staged:'||p_request_id,0));
  select * into v_existing from private.shift_invoice_uploads where id=p_request_id;
  if found then
    if (v_existing.user_id,v_existing.timelog_ids,v_existing.customer->>'clientId',v_existing.storage_path,v_existing.sha256,
        v_existing.byte_size,v_existing.invoice_number,v_existing.issue_date,v_existing.due_date,v_existing.total_amount,v_existing.vat_taxable_supply_date)
      is distinct from (p_user_id,v_ids,p_customer_id::text,p_storage_path,p_sha256,
        p_byte_size,v_invoice_number,p_issue_date,p_due_date,p_total_amount,p_taxable_supply_date) then
      raise exception 'invoice_billing_request_reuse' using errcode='22023';
    end if;
    return jsonb_build_object('attachment_id',p_request_id);
  end if;
  if exists(select 1 from public.invoice_billing_statements where id=p_request_id) then
    raise exception 'invoice_billing_request_reuse' using errcode='22023';
  end if;
  select id into v_profile from public.profiles where user_id=p_user_id;
  v_customer:=private.shift_invoice_customer(v_ids);
  if not coalesce(private.shift_invoice_scope_owned(p_user_id,v_profile,v_ids),false)
    or not private.shift_invoice_editable(v_profile,v_ids)
    or v_customer->>'clientId' is distinct from p_customer_id::text then
    raise exception 'shift_invoice_attachment_not_eligible' using errcode='42501';
  end if;
  if not private.shift_invoice_document_available(p_storage_path,p_byte_size) then
    raise exception 'invoice_billing_upload_unverified' using errcode='22023';
  end if;
  insert into private.shift_invoice_uploads(id,user_id,profile_id,timelog_ids,customer,storage_path,sha256,byte_size,invoice_number,issue_date,due_date,total_amount,
    vat_taxable_supply_date,vat_supplier_snapshot)
  values(p_request_id,p_user_id,v_profile,v_ids,v_customer,p_storage_path,p_sha256,p_byte_size,v_invoice_number,p_issue_date,p_due_date,p_total_amount,
    p_taxable_supply_date,case when p_taxable_supply_date is not null then private.invoice_billing_supplier(v_profile) end);
  return jsonb_build_object('attachment_id',p_request_id);
end $$;

create or replace function public.register_shift_invoice_upload(
  p_user_id uuid,p_timelog_ids uuid[],p_customer_id uuid,p_request_id uuid,p_storage_path text,p_sha256 text,
  p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,p_total_amount numeric
)
returns jsonb language sql security definer set search_path='' as $$
  select private.register_shift_invoice_upload(p_user_id,p_timelog_ids,p_customer_id,p_request_id,p_storage_path,p_sha256,
    p_byte_size,p_invoice_number,p_issue_date,p_due_date,p_total_amount,null::date)
$$;

create function public.register_shift_invoice_upload_vat(
  p_user_id uuid,p_timelog_ids uuid[],p_customer_id uuid,p_request_id uuid,p_storage_path text,p_sha256 text,
  p_byte_size bigint,p_invoice_number text,p_issue_date date,p_due_date date,p_total_amount numeric,p_taxable_supply_date date
)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_taxable_supply_date is null then
    raise exception 'invoice_billing_vat_taxable_supply_date_invalid' using errcode='22023';
  end if;
  return private.register_shift_invoice_upload(p_user_id,p_timelog_ids,p_customer_id,p_request_id,p_storage_path,p_sha256,
    p_byte_size,p_invoice_number,p_issue_date,p_due_date,p_total_amount,p_taxable_supply_date);
end $$;

revoke all on function private.register_shift_invoice_upload(uuid,uuid[],uuid,uuid,text,text,bigint,text,date,date,numeric,date),
  public.register_shift_invoice_upload_vat(uuid,uuid[],uuid,uuid,text,text,bigint,text,date,date,numeric,date)
from public,anon,authenticated,service_role;
grant execute on function public.register_shift_invoice_upload_vat(uuid,uuid[],uuid,uuid,text,text,bigint,text,date,date,numeric,date)
to service_role;

create or replace function private.shift_invoice_statement_reason(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case p_reason
    when 'amount_changed' then 'Částka přiložené faktury se liší od schváleného výkazu. Nahrajte opravené PDF.'
    when 'customer_changed' then 'Odběratel se od odeslání změnil. Zkontrolujte podklad a nahrajte opravené PDF.'
    when 'scope_changed' then 'Změnil se výběr směn. Zkontrolujte podklad a nahrajte odpovídající PDF.'
    when 'tax_details_changed' then 'Údaje k DPH nebo datum zdanitelného plnění na PDF neodpovídají schválenému podkladu.'
    else 'Přiložený doklad není k dispozici pro kontrolu. Zkontrolujte podklad a nahrajte PDF znovu.'
  end
$$;

create or replace function private.reconcile_shift_invoice_document(p_statement_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_statement public.invoice_billing_statements%rowtype;
  v_upload private.shift_invoice_uploads%rowtype;
  v_ids uuid[];
  v_attachments uuid[];
  v_reason text;
  v_document uuid;
  v_vat jsonb;
  v_supplier jsonb;
  v_customer jsonb;
  v_expected_gross numeric;
begin
  select * into strict v_statement from public.invoice_billing_statements where id=p_statement_id for update;
  if v_statement.status not in ('blocked','ready') or v_statement.superseded_by_statement_id is not null then return; end if;
  select array_agg(timelog_id order by timelog_id) into v_ids
  from public.invoice_billing_sources where statement_id=p_statement_id;
  v_attachments:=private.shift_invoice_statement_attachments(v_ids,v_statement.contractor_id,v_statement.contractor_user_id);

  for v_upload in
    select a.* from private.shift_invoice_uploads a where a.id=any(v_attachments)
      and a.user_id=v_statement.contractor_user_id and a.profile_id=v_statement.contractor_id
  loop
    v_reason:=null;
    v_vat:=null;
    if v_statement.status='ready' then
      v_reason:=case
        when cardinality(v_attachments)<>1 or v_upload.timelog_ids is distinct from v_ids
          or v_upload.id<>v_statement.id then 'scope_changed'
        when v_upload.customer->>'clientId' is distinct from v_statement.customer_snapshot->>'clientId'
          or (nullif(v_upload.customer->>'ico','') is not null
            and v_upload.customer->>'ico' is distinct from v_statement.customer_snapshot->>'ico') then 'customer_changed'
        when v_upload.vat_taxable_supply_date is not null
          and (v_upload.customer is distinct from v_statement.customer_snapshot
            or v_upload.vat_supplier_snapshot is distinct from v_statement.supplier_snapshot) then 'tax_details_changed'
        when v_upload.vat_taxable_supply_date is null
          and v_upload.total_amount is distinct from v_statement.total_amount then 'amount_changed'
        when not private.shift_invoice_document_available(v_upload.storage_path,v_upload.byte_size)
          or exists (select 1 from public.invoices where contractor_id=v_statement.contractor_id and invoice_number=v_upload.invoice_number)
          then 'document_unavailable'
      end;
      if v_reason is null and v_upload.vat_taxable_supply_date is not null then
        begin
          select a.supplier_snapshot,a.customer_snapshot,a.vat_snapshot
          into v_supplier,v_customer,v_vat
          from private.invoice_billing_vat_details(
            v_statement,v_upload.issue_date,v_upload.due_date,v_upload.vat_taxable_supply_date
          ) a;
          v_expected_gross := (v_vat->>'base_amount')::numeric+(v_vat->>'vat_amount')::numeric;
          if v_upload.total_amount is distinct from v_expected_gross then
            v_reason := 'amount_changed';
          end if;
        exception when invalid_parameter_value then
          -- Earlier paperwork can disagree with the approved report. Keep
          -- the submitted original for correction without rolling back hours.
          v_reason := 'tax_details_changed';
        end;
      end if;
    end if;
    -- An original already reviewed or returned uses the existing document history.
    if cardinality(v_attachments)=1 and v_reason is distinct from 'scope_changed'
      and exists (select 1 from public.invoice_billing_documents where request_id=v_upload.id) then
      continue;
    end if;
    insert into private.shift_invoice_statement_files(statement_id,attachment_id,reason)
    values(p_statement_id,v_upload.id,v_reason)
    on conflict(statement_id,attachment_id) do update set reason=excluded.reason;
    if v_statement.status='blocked' then continue; end if;
    if v_reason is not null then
      perform private.emit_notification(v_statement.contractor_id,'invoices','invoice_preliminary_document_mismatch',
        'Zkontrolujte přiloženou fakturu',private.shift_invoice_statement_reason(v_reason),
        jsonb_build_object('tab','my-invoices','billingStatementId',p_statement_id),
        'invoice:preliminary:'||p_statement_id||':'||v_reason);
      continue;
    end if;
    insert into public.invoice_billing_documents(
      statement_id,request_id,uploader_user_id,statement_updated_at,financial_version,identity_version,
      storage_path,sha256,byte_size,external_invoice_number,issue_date,due_date,total_amount
    ) values (
      p_statement_id,v_upload.id,v_upload.user_id,v_statement.updated_at,v_statement.financial_version,v_statement.identity_version,
      v_upload.storage_path,v_upload.sha256,v_upload.byte_size,v_upload.invoice_number,v_upload.issue_date,v_upload.due_date,v_upload.total_amount
    ) returning id into v_document;
    if v_vat is not null then
      insert into private.invoice_billing_document_vat(document_id,taxable_supply_date,vat_snapshot,supplier_snapshot,customer_snapshot)
      values(v_document,v_upload.vat_taxable_supply_date,v_vat,v_supplier,v_customer);
    end if;
    update public.invoice_billing_statements set status='document_pending',active_document_id=v_document,
      updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
    where id=p_statement_id;
  end loop;
end $$;

notify pgrst,'reload schema';

commit;
