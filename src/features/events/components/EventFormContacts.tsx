import type { Event, EventContactOption, Role } from '../../../types';

import { getFormApproverId } from '../services/event-form-state';

interface EventFormContactsProps {
  event: Event;
  isEdit: boolean;
  role?: Role;
  useManualContact: boolean;
  setManualContact: (manual: boolean) => void;
  contacts: EventContactOption[];
  loading: boolean;
  error: string;
  retry: () => void;
  patch: (patch: Partial<Event>) => void;
}

export function EventFormContacts({ event, isEdit, role, useManualContact, setManualContact, contacts, loading, error, retry, patch }: EventFormContactsProps) {
  const contactApprovesHours = event.contactApprovesHours ?? true;
  const approverId = getFormApproverId(event);
  const eligibleApprover = contacts.find((contact) => contact.profileId === approverId)?.canApproveHours;
  const hasContact = (profileId: string) => contacts.some((contact) => contact.profileId === profileId);
  const showContactPicker = isEdit || !useManualContact;
  const showContactDetails = isEdit || useManualContact || Boolean(event.contactProfileId);

  return <section className="event-form-section" aria-label="Kontakty na akci">
    {isEdit && <h3>Kontakt na akci</h3>}
    <label className="event-form-label">Koordinátor směny<select value={event.coordinatorProfileId ?? ''} disabled={loading} onChange={(e) => patch({ coordinatorProfileId: e.target.value || null })}>
      <option value="">{isEdit ? 'Tým COO' : 'Autor směny'}</option>
      {event.coordinatorProfileId && !hasContact(event.coordinatorProfileId) && <option value={event.coordinatorProfileId}>Uložený koordinátor</option>}
      {contacts.filter((contact) => (contact.canCoordinate ?? contact.canApproveHours) || contact.profileId === event.coordinatorProfileId).map((contact) => <option key={contact.profileId} value={contact.profileId}>{contact.name}</option>)}
    </select></label>
    <p className="event-form-hint">Koordinátor a kontaktní osoba s účtem dostávají upozornění na nové přihlášky.</p>
    {loading && <p role="status" className="event-form-hint">Načítám kontakty…</p>}
    {error && <div role="alert" className="event-form-error">{error} <button type="button" className="event-form-text-button" onClick={retry}>Zkusit znovu</button></div>}
    {!isEdit && <>
      <h3 className="event-form-contact-title" id="event-contact-mode-title">Kontakt na místě</h3>
      <div className="event-form-segments" role="group" aria-labelledby="event-contact-mode-title">
        <button type="button" aria-pressed={!useManualContact} onClick={() => setManualContact(false)}>Z účtu Nodu</button>
        <button type="button" aria-pressed={useManualContact} onClick={() => {
          setManualContact(true);
          if (event.contactProfileId) patch({ contactProfileId: null });
        }}>Zadat ručně</button>
      </div>
    </>}
    {showContactPicker && <label className="event-form-label">Vybrat kontakt<select value={event.contactProfileId ?? ''} disabled={loading} onChange={(e) => {
      const contact = contacts.find((item) => item.profileId === e.target.value);
      patch(contact ? { contactProfileId: contact.profileId, contactPerson: contact.name, contactPhone: contact.phone } : { contactProfileId: null });
    }}>
      <option value="">{isEdit ? 'Zadat kontakt ručně' : 'Vyberte kontakt'}</option>
      {event.contactProfileId && !hasContact(event.contactProfileId) && <option value={event.contactProfileId}>{event.contactPerson || 'Uložený kontakt'}</option>}
      {contacts.map((contact) => <option key={contact.profileId} value={contact.profileId}>{contact.name}</option>)}
    </select></label>}
    {showContactDetails && <div className="event-form-grid event-form-contact-details">
      <label className="event-form-label">Kontaktní osoba<input required value={event.contactPerson ?? ''} autoComplete="name" onChange={(e) => { setManualContact(true); patch({ contactPerson: e.target.value, contactProfileId: null }); }} /></label>
      <label className="event-form-label">Telefon<input type="tel" value={event.contactPhone ?? ''} autoComplete="tel" onChange={(e) => patch({ contactPhone: e.target.value })} /></label>
    </div>}
    <label className="event-form-toggle"><input type="checkbox" checked={contactApprovesHours} onChange={(e) => patch({ contactApprovesHours: e.target.checked })} />Schvaluje také hodiny</label>
    {!contactApprovesHours && <label className="event-form-label">Schvalovatel hodin<select disabled={loading} value={event.timelogApproverProfileId ?? ''} onChange={(e) => patch({ timelogApproverProfileId: e.target.value || null })}>
      <option value="">Vyberte schvalovatele</option>
      {event.timelogApproverProfileId && !hasContact(event.timelogApproverProfileId) && <option value={event.timelogApproverProfileId}>Uložený schvalovatel</option>}
      {contacts.map((contact) => <option key={contact.profileId} value={contact.profileId}>{contact.name}</option>)}
    </select></label>}
    {!loading && !error && !eligibleApprover && <p className="event-form-hint">Schvalování bude dostupné po připojení účtu COO.</p>}
    {role === 'crewhead' && <label className="event-form-toggle"><input type="checkbox" disabled={!eligibleApprover && !event.allowApproverTimelogEdits} checked={Boolean(event.allowApproverTimelogEdits)} onChange={(e) => patch({ allowApproverTimelogEdits: e.target.checked })} />Povolit tomuto COO úpravy výkazů</label>}
  </section>;
}
