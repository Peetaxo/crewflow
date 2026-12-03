-- Each report is unique to its driver and event. Apply the company threshold
-- to the whole report, and price the personal and historical mileage separately.
create function private.invoice_billing_daily_travel(p_travel jsonb)
returns table(km numeric, amount numeric)
language sql immutable set search_path='' as $$
 select company_km+personal_km,
   case when company_km>=100 then company_km else 0 end+7*personal_km
 from (
  select
   coalesce(sum((entry->>'km')::numeric) filter (where entry->>'vehicle'='company'),0) company_km,
   coalesce(sum((entry->>'km')::numeric) filter (where entry->>'vehicle'='personal'),0) personal_km
  from jsonb_array_elements(coalesce(p_travel,'[]'::jsonb)) entry
 ) distances
$$;
revoke all on function private.invoice_billing_daily_travel(jsonb) from public,anon,authenticated,service_role;

-- Keep the financial payload readable by existing strict clients. Billing
-- consumes the exact amount, and km_rate is the effective rate for mixed trips.
create or replace function private.invoice_billing_preview(p_ids uuid[]) returns jsonb language plpgsql set search_path='' as $$
declare v_reports jsonb;
begin
 select jsonb_agg(jsonb_build_object(
  'timelog_id',t.id,'report_updated_at',t.updated_at,'status',t.status,'contractor_id',t.contractor_id,'contractor_user_id',p.user_id,
  'event_id',e.id,'event_name',e.name,'event_updated_at',e.updated_at,'job_number',e.job_number,'project_id',e.project_id,
  'date_from',e.date_from,'date_to',e.date_to,'meal_allowance_enabled',e.meal_allowance_enabled,
  'hourly_rate',p.hourly_rate,
  'km_rate',case when daily.km>0 and t.billing_km is not null then round(travel.amount/travel.km,8) else 5.60 end,
  'meal_rate',250,'km',travel.km,'hours',d.hours,
  'amount_hours',round(d.hours*coalesce(p.hourly_rate,0),2),'amount_km',travel.amount,
  'amount_meals',d.meals,'amount_receipts',0,'total_amount',round(d.hours*coalesce(p.hourly_rate,0),2)+travel.amount+d.meals,
  'days',d.days,'supplier_snapshot',private.invoice_billing_supplier(p.id),
  'customer_snapshot',jsonb_build_object('clientId',c.id,'name',coalesce(c.name,''),'ico',coalesce(c.ico,''),'dic',nullif(c.dic,''),
   'street',coalesce(c.street,''),'zip',coalesce(c.zip,''),'city',coalesce(c.city,''),'country',coalesce(nullif(c.country,''),'CZ'))
 ) order by t.id) into v_reports
 from (select original.*,case when original.km::text in('NaN','Infinity','-Infinity') or original.km<0 then null else original.km end billing_km from public.timelogs original)t
 join (select id,user_id,case when hourly_rate::text in('NaN','Infinity','-Infinity') or hourly_rate<=0 then null else hourly_rate end hourly_rate from public.profiles)p on p.id=t.contractor_id join public.events e on e.id=t.event_id
 left join public.projects pr on pr.id=e.project_id left join public.clients c on c.id=pr.client_id
 cross join lateral private.invoice_billing_daily_travel(t.travel) daily
 cross join lateral (
  select t.billing_km+daily.km km,round(coalesce(t.billing_km,0)*5.60,2)+daily.amount amount
 ) travel
 cross join lateral (
  select coalesce(sum(x.hours),0) hours,coalesce(sum(x.amount_meals),0) meals,
   coalesce(jsonb_agg(jsonb_build_object('id',x.id,'date',x.date,'time_from',x.time_from,'time_to',x.time_to,'day_type',x.day_type,
    'note',x.note,'meals',x.selected_meals,'hours',x.hours,'amount_meals',x.amount_meals) order by x.date,x.id),'[]'::jsonb) days
  from (
   select b.*,case when e.meal_allowance_enabled=false or cardinality(b.selected_meals)=0 or b.hours<6 then 0
    when b.hours>=12 and cardinality(b.selected_meals)>=2 then 500 when b.hours>=10 and b.hours<12 then 350 else 250 end amount_meals
   from (
    select td.*,mod((split_part(td.time_to,':',1)::integer*60+split_part(td.time_to,':',2)::integer)
     -(split_part(td.time_from,':',1)::integer*60+split_part(td.time_from,':',2)::integer)+1440,1440)::numeric/60 hours,
     array(select distinct meal from unnest(coalesce(td.meals,array[]::text[])||array[td.meal]) meal where meal in('obed','vecere') order by meal) selected_meals
    from public.timelog_days td where td.timelog_id=t.id
   ) b
  ) x
 ) d where t.id=any(p_ids);
 return jsonb_build_object('currency','CZK','reports',coalesce(v_reports,'[]'::jsonb),'total_amount',
  coalesce((select sum((r->>'total_amount')::numeric) from jsonb_array_elements(v_reports)r),0));
end $$;

create or replace function private.repair_invoice_billing_distance(p_request_id uuid,p_statement_id uuid,p_contractor_id uuid,p_expected_updated_at timestamptz,p_sources jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_profile uuid;v_payload jsonb;v_result jsonb;s public.invoice_billing_statements%rowtype;v_ids uuid[];v_expected uuid[];v_reports jsonb;v_preview jsonb;v_reason text;v_source record;v_km numeric;v_changed integer:=0;
begin
 v_profile:=private.invoice_billing_actor('coo');
 v_payload:=jsonb_build_object('statement_id',p_statement_id,'contractor_id',p_contractor_id,'expected_updated_at',p_expected_updated_at,'sources',p_sources);
 if not exists(select 1 from public.invoice_billing_statements where id=p_statement_id and contractor_id=p_contractor_id) then raise exception 'invoice_billing_unauthorized' using errcode='42501'; end if;
 v_result:=private.invoice_billing_replay(p_request_id,auth.uid(),'distance_repair',v_payload);if v_result is not null then return v_result; end if;
 if p_sources is null or jsonb_typeof(p_sources)<>'array' or jsonb_array_length(p_sources)=0 then raise exception 'invoice_billing_source_invalid' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_sources)x where jsonb_typeof(x)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(x)k) is distinct from array['expected_updated_at','km','timelog_id']::text[] or jsonb_typeof(x->'km')<>'number') then raise exception 'invoice_billing_distance_invalid' using errcode='22023'; end if;
 begin
  select array_agg((x->>'timelog_id')::uuid order by (x->>'timelog_id')::uuid) into v_ids from jsonb_array_elements(p_sources)x;
  if exists(select 1 from jsonb_array_elements(p_sources)x where (x->>'expected_updated_at')::timestamptz is null or not isfinite((x->>'expected_updated_at')::timestamptz)
   or (x->>'km')::numeric<0 or (x->>'km')::numeric>99999999.99 or round((x->>'km')::numeric,2)<>(x->>'km')::numeric) then raise exception 'invoice_billing_distance_invalid' using errcode='22023'; end if;
 exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then raise exception 'invoice_billing_source_invalid' using errcode='22023'; end;
 select * into strict s from public.invoice_billing_statements where id=p_statement_id for update;
 if s.superseded_by_statement_id is not null then raise exception 'invoice_billing_statement_superseded' using errcode='22023'; end if;
 if s.updated_at is distinct from p_expected_updated_at then raise exception 'invoice_billing_conflict' using errcode='PT409'; end if;
 if s.financial_verified or s.invoice_id is not null or s.status<>'blocked' or s.superseded_by_statement_id is not null then raise exception 'invoice_billing_distance_not_repairable' using errcode='22023'; end if;
 select array_agg(timelog_id order by timelog_id) into v_expected from public.invoice_billing_sources where statement_id=s.id;
 if v_ids is distinct from v_expected then raise exception 'invoice_billing_complete_statement_required' using errcode='22023'; end if;
 perform private.invoice_billing_lock_statement_sources(s.id);
 if not exists(select 1 from public.profiles p where p.id=s.contractor_id and p.user_id=s.contractor_user_id)
  or exists(select 1 from public.timelogs t join public.invoice_billing_sources x on x.timelog_id=t.id join jsonb_array_elements(p_sources)r on (r->>'timelog_id')::uuid=t.id
   where x.statement_id=s.id and (t.status<>'approved' or t.contractor_id<>p_contractor_id or t.event_id<>x.event_id or t.updated_at is distinct from x.report_updated_at or t.updated_at is distinct from (r->>'expected_updated_at')::timestamptz))
  or exists(select 1 from public.invoice_timelogs where timelog_id=any(v_ids)) then raise exception 'invoice_billing_source_conflict' using errcode='PT409'; end if;
 if exists(select 1 from public.invoice_billing_sources x join public.shift_workflow_rounds r on r.id=x.round_id where x.statement_id=s.id and
  (r.status<>'approved' or exists(select 1 from public.shift_workflow_round_items i where i.round_id=r.id and not i.timelog_id=any(v_ids)))) then raise exception 'invoice_billing_complete_round_required' using errcode='22023'; end if;
 for v_source in
  select t.*,r->>'km' proposed,(f->>'km')::numeric captured_km
  from public.timelogs t
  join jsonb_array_elements(p_sources)r on (r->>'timelog_id')::uuid=t.id
  join jsonb_array_elements(s.financial_snapshot->'reports')f on (f->>'timelog_id')::uuid=t.id
  order by t.id
 loop
  v_km:=v_source.proposed::numeric;
  if v_source.km is not null and v_source.km::text not in('NaN','Infinity','-Infinity') and v_source.km>=0 then
   if v_km is distinct from v_source.captured_km then raise exception 'invoice_billing_verified_distance_immutable' using errcode='22023'; end if;
  else
   insert into private.invoice_billing_repair_permits(transaction_id,timelog_id,statement_id,actor_id,actor_profile_id,report_updated_at,new_km)
    values(pg_current_xact_id(),v_source.id,s.id,auth.uid(),v_profile,v_source.updated_at,v_km);
   update public.timelogs set km=v_km where id=v_source.id;
   v_changed:=v_changed+1;
  end if;
 end loop;
 if v_changed=0 then raise exception 'invoice_billing_distance_not_repairable' using errcode='22023'; end if;
 delete from private.invoice_billing_repair_permits where transaction_id=pg_current_xact_id();
 -- The saved travel subtotal already includes the daily trips. Add only the
 -- repaired legacy distance and its charge; keep every valid report verbatim.
 select jsonb_agg(case when r->>'km' is not null then r else r||jsonb_build_object(
   'km',travel.km,'report_updated_at',t.updated_at,'status',t.status,
   'km_rate',case when daily.km>0 then round(travel.amount/travel.km,8) else (r->>'km_rate')::numeric end,
   'amount_km',travel.amount,'total_amount',(r->>'amount_hours')::numeric+travel.amount+(r->>'amount_meals')::numeric+(r->>'amount_receipts')::numeric
  ) end order by t.id)
  into v_reports
  from jsonb_array_elements(s.financial_snapshot->'reports')r
  join public.timelogs t on t.id=(r->>'timelog_id')::uuid
  cross join lateral private.invoice_billing_daily_travel(t.travel) daily
  cross join lateral (
   select t.km+daily.km km,(r->>'amount_km')::numeric+round(t.km*(r->>'km_rate')::numeric,2) amount
  ) travel;
 v_preview:=jsonb_build_object('currency',s.currency,'reports',v_reports,'total_amount',(select sum((r->>'total_amount')::numeric) from jsonb_array_elements(v_reports)r));
 v_reason:=private.invoice_billing_reason(v_preview);
 update public.invoice_billing_statements set financial_snapshot=v_preview,total_amount=(v_preview->>'total_amount')::numeric,financial_version=financial_version+1,
  financial_verified=v_reason is distinct from 'financial_data_incomplete',status=case when v_reason is null then 'ready' else 'blocked' end,blocked_reason=v_reason,
  updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=s.id;
 update public.invoice_billing_sources x set report_updated_at=t.updated_at,source_snapshot=x.source_snapshot||r
  from public.timelogs t join jsonb_array_elements(v_reports)r on (r->>'timelog_id')::uuid=t.id where x.statement_id=s.id and x.timelog_id=t.id;
 perform private.invoice_billing_record_version(s.id,'invalid_distance_repair');
 v_result:=jsonb_build_object('statement',private.invoice_billing_result(s.id));
 insert into private.invoice_billing_requests values(p_request_id,auth.uid(),'distance_repair',v_payload,v_result,clock_timestamp());return v_result;
end $$;
