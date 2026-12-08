-- Only synthetic actors, events and reports. The inner subtransaction always rolls back.
do $test$
declare
  crew uuid := gen_random_uuid();
  coo uuid := gen_random_uuid();
  ch uuid := gen_random_uuid();
  other_ch uuid := gen_random_uuid();
  banned_ch uuid := gen_random_uuid();
  account uuid;
  crew_profile uuid;
  coo_profile uuid;
  ch_profile uuid;
  banned_profile uuid;
  coordinator uuid;
  test_event uuid;
  report_id uuid;
  request_id uuid;
  round_id uuid;
  review_id uuid;
  schedule jsonb;
  payload jsonb;
  result jsonb;
  link jsonb;
  fixture_no integer;
begin
  begin
    foreach account in array array[crew,coo,ch,other_ch,banned_ch] loop
      insert into auth.users(id,email,raw_user_meta_data)
      values(account, 'review-test-' || account || '@example.invalid', '{}');
    end loop;
    select id into strict crew_profile from public.profiles where user_id=crew;
    select id into strict coo_profile from public.profiles where user_id=coo;
    select id into strict ch_profile from public.profiles where user_id=ch;
    select id into strict banned_profile from public.profiles where user_id=banned_ch;
    delete from public.user_roles where user_id in (coo,ch,other_ch,banned_ch);
    insert into public.user_roles(user_id,role) values(coo,'coo'),(ch,'crewhead'),(other_ch,'crewhead'),(banned_ch,'crewhead');
    update auth.users set banned_until=now()+interval '1 day' where id=banned_ch;
    update private.notification_control set history_enabled=true, push_enabled=false where singleton;
    schedule := jsonb_build_array(jsonb_build_object('date',current_date,'time_from','08:00','time_to','15:00','day_type','provoz'));

    for fixture_no in 1..3 loop
      coordinator := case fixture_no when 1 then coo_profile when 2 then ch_profile else banned_profile end;
      test_event := gen_random_uuid();
      perform set_config('request.jwt.claims',jsonb_build_object('sub',coo,'role','authenticated')::text,true);
      insert into public.events(id,name,date_from,date_to,time_from,time_to,status,schedule_version,crew_needed,coordinator_profile_id,contact_profile_id)
      values(test_event,'Review test',current_date,current_date,'08:00','15:00','upcoming',2,1,coordinator,coo_profile);
      execute 'set local role authenticated';
      perform public.assign_event_crew(test_event,crew_profile,null,schedule);
      perform set_config('request.jwt.claims',jsonb_build_object('sub',crew,'role','authenticated')::text,true);
      select t.id, jsonb_build_array(jsonb_build_object(
        'id',t.id,'event_id',t.event_id,'expected_updated_at',t.updated_at,'expected_status',t.status,'km',0,'note','',
        'days',(select jsonb_agg(jsonb_build_object('id',d.id,'date',d.date,'time_from',d.time_from,'time_to',d.time_to,
          'day_type',d.day_type,'note','','meal',null,'meals','[]'::jsonb)) from public.timelog_days d where d.timelog_id=t.id)
      )) into strict report_id,payload from public.timelogs t where t.event_id=test_event and t.contractor_id=crew_profile;
      request_id := gen_random_uuid();
      round_id := gen_random_uuid();
      result := public.submit_shift_workflow_round_atomic(request_id,round_id,null,crew_profile,test_event,payload);
      if public.submit_shift_workflow_round_atomic(request_id,round_id,null,crew_profile,test_event,payload) is distinct from result then
        raise exception 'Replaying the submission changed the round';
      end if;
      execute 'reset role';

      select id into review_id from public.app_notifications
        where kind='timelog_review' and target->>'timelogId'=report_id::text and recipient_user_id=ch;
      if review_id is null then raise exception 'CrewHead missed the submitted report (fixture %)',fixture_no; end if;
      if (select count(*) from private.notification_push_jobs where notification_id=review_id)<>1 then
        raise exception 'Each recipient needs one delivery job after a submission retry';
      end if;
      if (select count(*) from public.app_notifications where kind='timelog_review' and target->>'timelogId'=report_id::text and recipient_user_id=ch)<>1 then
        raise exception 'Each recipient needs one bell entry after a submission retry';
      end if;
      if exists(select 1 from public.app_notifications where kind='timelog_review' and target->>'timelogId'=report_id::text and recipient_user_id in (crew,coo,banned_ch)) then
        raise exception 'Review was routed to someone who cannot do the CrewHead check';
      end if;
      if fixture_no=2 then
        if exists(select 1 from public.app_notifications where kind='timelog_review' and target->>'timelogId'=report_id::text and recipient_user_id<>ch) then
          raise exception 'Only the eligible CrewHead coordinator should be alerted';
        end if;
      elsif not exists(select 1 from public.app_notifications where kind='timelog_review' and target->>'timelogId'=report_id::text and recipient_user_id=other_ch) then
        raise exception 'Available CrewHeads should share the queue without a CrewHead coordinator';
      end if;

      perform set_config('request.jwt.claims',jsonb_build_object('sub',ch,'role','authenticated')::text,true);
      execute 'set local role authenticated';
      link := public.open_my_notification(review_id);
      if link->'target' is distinct from jsonb_build_object('tab','timelogs','timelogId',report_id)
        or link->>'read_at' is null or not exists(select 1 from public.timelogs t where t.id=report_id and t.status='pending_ch') then
        raise exception 'Recipient could not open the target report through the bell';
      end if;
      perform set_config('request.jwt.claims',jsonb_build_object('sub',crew,'role','authenticated')::text,true);
      begin
        perform public.open_my_notification(review_id);
        raise exception 'Crew opened another account notification';
      exception when insufficient_privilege then null;
      end;
      execute 'reset role';
    end loop;

    raise exception using errcode='Z0001',message='rollback_review_fixtures';
  exception when sqlstate 'Z0001' then null;
  end;
  if exists(select 1 from auth.users where id=crew) then raise exception 'Fixture rollback failed'; end if;
end
$test$;
