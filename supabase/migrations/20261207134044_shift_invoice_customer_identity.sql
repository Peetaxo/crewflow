-- Return the current buyer for PDF comparison, under the same owner check as
-- the existing attachment lookup.
create or replace function public.get_shift_invoice_attachment(p_timelog_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_profile uuid := public.current_profile_id();
  v_customer jsonb;
  v_attachment jsonb;
begin
  if not coalesce(private.shift_invoice_scope_owned(v_actor,v_profile,p_timelog_ids),false) then
    raise exception 'shift_invoice_attachment_not_eligible' using errcode='42501';
  end if;
  v_customer:=private.shift_invoice_customer(p_timelog_ids);
  select jsonb_build_object('id',a.id,'invoice_number',a.invoice_number,'issue_date',a.issue_date,'due_date',a.due_date,
    'total_amount',a.total_amount,'storage_path',a.storage_path)
  into v_attachment
  from private.shift_invoice_round_files f join private.shift_invoice_uploads a on a.id=f.attachment_id
  where f.round_id=private.shift_invoice_last_round(v_actor,v_profile,p_timelog_ids);
  return jsonb_build_object(
    'eligible',v_customer->>'clientId' is not null and private.shift_invoice_editable(v_profile,p_timelog_ids),
    'customer_id',v_customer->>'clientId','customer_name',v_customer->>'name',
    'customer_identity',v_customer,'attachment',v_attachment
  );
end $$;

notify pgrst,'reload schema';
