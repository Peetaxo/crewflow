create or replace function private.notify_timelog_change() returns trigger language plpgsql security definer set search_path='' as $$
declare e public.events; who uuid; title text; kind text;
begin
 if tg_op='UPDATE' and new.status=old.status then return new; end if;
 select * into e from public.events where id=new.event_id;
 if new.status in ('rejected','pending_crew_confirmation','approved') then
  kind:=case new.status when 'rejected' then 'timelog_returned' when 'pending_crew_confirmation' then 'hours_confirmation' else 'timelog_approved' end;
  title:=case new.status when 'rejected' then 'Výkaz vrácen k opravě: ' when 'pending_crew_confirmation' then 'Potvrďte upravené hodiny: ' else 'Výkaz byl schválen: ' end;
  perform private.emit_notification(new.contractor_id,'timelogs',kind,title||e.name,coalesce(nullif(new.review_note,''),'Otevřete výkaz a zkontrolujte jeho aktuální stav.'),
   jsonb_build_object('tab','my-timelogs','timelogId',new.id),'timelog:'||private.notification_event_group(e.id)||':'||new.contractor_id||':'||new.status||':'||pg_current_xact_id(),private.notification_event_group(e.id));
 elsif tg_op='UPDATE' and new.status='pending_coo' and old.status='pending_crew_confirmation' then
  select a.approver_profile_id into who from public.timelog_approvals a where a.timelog_id=new.id and a.status='pending' and a.superseded_at is null;
  if who is not null then
   perform private.emit_notification(who,'timelogs','timelog_approval',
    case when new.crew_disputed_at is not null then 'Crew nesouhlasí s úpravou: ' else 'Crew potvrdila úpravu: ' end||e.name,
    'Otevřete výkaz a zkontrolujte odpověď crew.',jsonb_build_object('tab','timelogs','timelogId',new.id),
    'correction:'||new.id||':'||pg_current_xact_id(),private.notification_event_group(e.id));
  end if;
 elsif new.status='pending_ch' then
  -- The review action belongs to CrewHead. A COO coordinator receives the later handoff.
  for who in
   with reviewers as (
    select p.id from public.profiles p
    join public.user_roles r on r.user_id=p.user_id and r.role='crewhead'
    join auth.users u on u.id=p.user_id
    where u.deleted_at is null and (u.banned_until is null or u.banned_until<=statement_timestamp())
     and not exists(select 1 from public.profiles other where other.user_id=p.user_id and other.id<>p.id)
   )
   select id from reviewers where id=e.coordinator_profile_id
    or not exists(select 1 from reviewers coordinator where coordinator.id=e.coordinator_profile_id)
  loop
   perform private.emit_notification(who,'timelogs','timelog_review','Výkaz ke kontrole: '||e.name,'Nový výkaz čeká na kontrolu.',
    jsonb_build_object('tab','timelogs','timelogId',new.id),'review:'||private.notification_event_group(e.id)||':'||new.contractor_id||':'||pg_current_xact_id(),private.notification_event_group(e.id));
  end loop;
 end if;
 return new;
end $$;
