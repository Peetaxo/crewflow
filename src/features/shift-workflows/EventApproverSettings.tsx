import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/button';
import type { Event, EventContactOption } from '../../types';
import { getEventContactOptions, saveEvent } from '../events/services/events.service';
import { getFormApproverId } from '../events/services/event-form-state';

interface Props {
  events: Event[];
  actorProfileId: string;
  contractorProfileId: string;
  busy: boolean;
  onSave: (save: () => Promise<unknown>) => void;
}

export function EventApproverSettings({ events, actorProfileId, contractorProfileId, busy, onSave }: Props) {
  const [contacts, setContacts] = useState<EventContactOption[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [eventId, setEventId] = useState(events.length === 1 ? events[0].supabaseId : '');
  const [profileId, setProfileId] = useState('');
  useEffect(() => {
    let current = true;
    void getEventContactOptions().then(rows => { if (current) setContacts(rows); })
      .catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, [attempt]);

  const event = events.find(item => item.supabaseId === eventId);
  const candidates = contacts?.filter(person => person.canApproveHours &&
    person.profileId !== actorProfileId && person.profileId !== contractorProfileId);
  const canSave = event && candidates?.some(person => person.profileId === profileId);
  const save = () => {
    if (!canSave || busy) return;
    const isContact = event.contactProfileId === profileId;
    onSave(() => saveEvent({ ...event, contactApprovesHours: isContact,
      timelogApproverProfileId: isContact ? event.timelogApproverProfileId : profileId,
      allowApproverTimelogEdits: getFormApproverId(event) === profileId && event.allowApproverTimelogEdits }));
  };
  return <section aria-label="Nastavení schvalovatele akce" className="space-y-2 py-2 text-sm">
    {loadError || candidates?.length === 0 ? <>
      <p>{loadError ? 'Seznam schvalovatelů se nepodařilo načíst.' :
        'Pro tento výkaz není dostupný samostatný účet COO. Požádejte správce, aby odpovědné osobě nastavil účet s rolí COO.'}</p>
      <Button variant="outline" onClick={() => {
        setContacts(null); setLoadError(false); setProfileId(''); setAttempt(value => value + 1);
      }}>Obnovit seznam schvalovatelů</Button>
    </> : !candidates ? <p role="status">Načítám schvalovatele…</p> : <>
      {events.length === 1 ? <p>Schvalovatel pro akci <strong>{events[0].name}</strong></p> :
        <label className="block">Akce
          <select className="block w-full rounded-lg border p-2" value={eventId} disabled={busy}
            onChange={e => { setEventId(e.target.value); setProfileId(''); }}>
            <option value="">Vyberte akci</option>
            {events.map(item => <option key={item.supabaseId} value={item.supabaseId}>{item.name}</option>)}
          </select>
        </label>}
      <label className="block">Schvalovatel hodin
        <select className="block w-full rounded-lg border p-2" value={profileId} disabled={busy || !event}
          onChange={e => setProfileId(e.target.value)}>
          <option value="">Vyberte schvalovatele</option>
          {candidates.map(person => <option key={person.profileId} value={person.profileId}>{person.name}</option>)}
        </select>
      </label>
      <Button variant="outline" disabled={!canSave || busy} onClick={save}>Uložit schvalovatele akce</Button>
    </>}
  </section>;
}
