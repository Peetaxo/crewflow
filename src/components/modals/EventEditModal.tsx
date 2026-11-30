import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { ArrowRight, Check, ChevronDown, ChevronLeft, X } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { cs } from 'date-fns/locale';
import { toast } from 'sonner';
import type { Event, EventContactOption, Role } from '../../types';
import { applyEventDraft, getEventById, getEventContactOptions, getEventFormOptions, normalizeEventSchedules, saveEvent } from '../../features/events/services/events.service';
import { createEventFormPlan, eventFormSteps, getEventFormDates, getFormApproverId, serializeEventFormPlan, validateEventStep, type EventFormPlan, type EventFormStep } from '../../features/events/services/event-form-state';
import EventAddressField from '../../features/events/components/EventAddressField';
import { EventFormContacts } from '../../features/events/components/EventFormContacts';
import EventDayPlanner from '../../features/events/components/EventDayPlanner';
import EventLocationPickerModal from '../../features/events/components/EventLocationPickerModal';
import EventMapPreview from '../../features/events/components/EventMapPreview';
import '../../features/events/components/event-edit-form.css';

interface EventEditModalProps {
  editingEvent: Event | null;
  onClose: () => void;
  onChange: (event: Event | null) => void;
  mode?: 'create' | 'edit';
  role?: Role;
}

interface DraftCache {
  identity: string | null;
  step: EventFormStep;
  selectedPlanDate: string;
  useManualContact: boolean;
  plan: EventFormPlan;
  multipleDays: boolean;
  cachedEndDate: string;
  dirty: boolean;
  advancedOpen: boolean;
}

const createDraftCache = (event: Event | null, identity: string | null): DraftCache => {
  const schedules: NonNullable<Event['phaseSchedules']> = event ? { ...normalizeEventSchedules(event) } : {};
  if (event && event.scheduleVersion !== 2) {
    const materializedDates = new Set(Object.values(schedules).flatMap((slots) => slots.flatMap((slot) => slot.dates)));
    const preparationDates = Object.keys(event.dayTypes ?? {}).filter((date) => event.dayTypes?.[date] === 'pripravy' && !materializedDates.has(date));
    if (preparationDates.length) schedules.pripravy = [...(schedules.pripravy ?? []), {
      id: crypto.randomUUID(), dates: preparationDates,
      from: event.phaseTimes?.pripravy?.from ?? event.startTime ?? '',
      to: event.phaseTimes?.pripravy?.to ?? event.endTime ?? '',
    }];
  }
  return {
    identity,
    step: 'term',
    selectedPlanDate: event?.startDate ?? '',
    useManualContact: Boolean(!event?.contactProfileId && event?.contactPerson),
    plan: event ? createEventFormPlan({ ...event, phaseSchedules: schedules }) : {},
    multipleDays: Boolean(event?.endDate && event.endDate !== event.startDate),
    cachedEndDate: event?.endDate ?? '',
    dirty: false,
    advancedOpen: Boolean(event?.showDayTypes),
  };
};

const restoreFocus = (preferred: HTMLElement | null, fallback: HTMLElement | null) => {
  const target = preferred?.isConnected && !preferred.matches(':disabled') ? preferred : fallback;
  if (!target?.isConnected || target === document.body) return;
  if (!target.matches('button, a[href], input, select, textarea, [tabindex]')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
};

const stepTitles: Record<EventFormStep, string> = { term: 'Zakázka a termín', plan: 'Plán směn', location: 'Místo a pokyny', contacts: 'Kontakty a schvalování' };
const stepActions: Record<EventFormStep, string> = { term: 'Pokračovat na plán směn', plan: 'Pokračovat na místo a pokyny', location: 'Pokračovat na kontakty', contacts: 'Vytvořit akci' };

const EventEditModal = ({ editingEvent, onClose, onChange, mode, role }: EventEditModalProps) => {
  const draftIdentity = editingEvent ? editingEvent.supabaseId ?? `local:${editingEvent.id}` : null;
  const [cacheState, setCache] = useState(() => createDraftCache(editingEvent, draftIdentity));
  // A suspended render must not replace the committed draft cache or request identity.
  const cache = cacheState.identity === draftIdentity ? cacheState : createDraftCache(editingEvent, draftIdentity);
  const [isProjectMenuOpen, setIsProjectMenuOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isAddressResolving, setIsAddressResolving] = useState(false);
  const [isLocationPickerOpen, setIsLocationPickerOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<'discard' | 'trim' | null>(null);
  const [error, setError] = useState('');
  const [contacts, setContacts] = useState<EventContactOption[]>([]);
  const [contactsLoading, setContactsLoading] = useState(true);
  const [contactsError, setContactsError] = useState('');
  const [contactsRetry, setContactsRetry] = useState(0);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const previousStepRef = useRef(cache.step);
  const bodyRef = useRef<HTMLFieldSetElement | null>(null);
  const stepTitleRef = useRef<HTMLHeadingElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const focusScopeMarkerRef = useRef<HTMLSpanElement | null>(null);
  const formOpenerRef = useRef<HTMLElement | null>(null);
  const formFallbackRef = useRef<HTMLElement | null>(null);
  const mapButtonRef = useRef<HTMLButtonElement | null>(null);
  const mapPickerOpenerRef = useRef<HTMLButtonElement | null>(null);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmationOpenerRef = useRef<HTMLElement | null>(null);
  const saveInFlightRef = useRef(false);
  const activeSaveRequestRef = useRef<symbol | null>(null);
  const mountedRef = useRef(false);
  const currentDraftIdentityRef = useRef<string | null>(draftIdentity);
  const portalContainer = document.querySelector<HTMLElement>('.nodu-app-shell') ?? undefined;
  const { projects, clients } = useMemo(() => getEventFormOptions(), []);
  const clientOptions = useMemo(() => editingEvent?.client && !clients.some((client) => client.name === editingEvent.client)
    ? [...clients, { id: -1, name: editingEvent.client }] : clients, [clients, editingEvent?.client]);
  const filteredProjects = useMemo(() => {
    const query = editingEvent?.job.trim().toLowerCase() ?? '';
    return query ? projects.filter((project) => `${project.id} ${project.name} ${project.client}`.toLowerCase().includes(query)) : projects;
  }, [editingEvent?.job, projects]);

  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useLayoutEffect(() => { if (cacheState !== cache) setCache(cache); }, [cache, cacheState]);
  useLayoutEffect(() => {
    currentDraftIdentityRef.current = draftIdentity;
    activeSaveRequestRef.current = null;
    saveInFlightRef.current = false;
    setIsSaving(false); setIsAddressResolving(false); setIsLocationPickerOpen(false);
    setIsProjectMenuOpen(false); setConfirmation(null); setError('');
  }, [draftIdentity]);
  useLayoutEffect(() => {
    if (cache.step === previousStepRef.current) return;
    previousStepRef.current = cache.step;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    stepTitleRef.current?.focus({ preventScroll: true });
  }, [cache.step]);
  useEffect(() => {
    if (!draftIdentity) return;
    let active = true;
    setContactsLoading(true); setContactsError(''); setContacts([]);
    void getEventContactOptions().then((options) => { if (active) setContacts(options); })
      .catch((cause) => { if (active) setContactsError(cause instanceof Error ? cause.message : 'Kontakty se nepodařilo načíst.'); })
      .finally(() => { if (active) setContactsLoading(false); });
    return () => { active = false; };
  }, [draftIdentity, contactsRetry]);
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => { if (!projectMenuRef.current?.contains(event.target as Node)) setIsProjectMenuOpen(false); };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  if (!editingEvent) return null;
  const isEdit = mode ? mode === 'edit' : Boolean(getEventById(editingEvent.supabaseId ?? editingEvent.id));
  const dates = getEventFormDates(editingEvent.startDate, editingEvent.endDate);
  const activeDates = new Set(dates);
  const trimmedDates = Object.keys(cache.plan).filter((date) => !activeDates.has(date) && (cache.plan[date].free || cache.plan[date].phases.length)).sort();
  const contactApprovesHours = editingEvent.contactApprovesHours ?? true;
  const stepIndex = eventFormSteps.indexOf(cache.step);
  const selectedPlanDate = activeDates.has(cache.selectedPlanDate) ? cache.selectedPlanDate : dates[0];
  const showStep = (step: EventFormStep) => isEdit || cache.step === step;
  const hasMapCoordinates = typeof editingEvent.locationLat === 'number' && Number.isFinite(editingEvent.locationLat)
    && Math.abs(editingEvent.locationLat) <= 90 && typeof editingEvent.locationLng === 'number'
    && Number.isFinite(editingEvent.locationLng) && Math.abs(editingEvent.locationLng) <= 180;
  const patchEvent = (patch: Partial<Event>) => {
    if (saveInFlightRef.current) return;
    setCache((current) => ({ ...current, dirty: true })); setError('');
    const updated = { ...editingEvent, ...patch };
    if (getFormApproverId(updated) !== getFormApproverId(editingEvent) && updated.allowApproverTimelogEdits) {
      updated.allowApproverTimelogEdits = false;
    }
    onChange(applyEventDraft(updated));
  };
  const requestClose = (opener?: HTMLElement) => {
    if (saveInFlightRef.current) return;
    if (cache.dirty) {
      confirmationOpenerRef.current = opener ?? titleRef.current;
      setConfirmation('discard');
    } else onClose();
  };
  const selectProject = (projectId: string) => {
    const project = projects.find((item) => item.id === projectId);
    if (!project) return;
    patchEvent({ job: project.id, name: editingEvent.name.trim() ? editingEvent.name : project.name, client: project.client || editingEvent.client });
    setIsProjectMenuOpen(false);
  };
  const openLocationPicker = (opener: HTMLButtonElement | null) => {
    if (saveInFlightRef.current) return;
    mapPickerOpenerRef.current = opener;
    setIsLocationPickerOpen(true);
  };
  const goToStep = (step: EventFormStep) => {
    setIsProjectMenuOpen(false);
    setError('');
    setCache((current) => ({ ...current, step }));
  };
  const checkStep = (step: EventFormStep) => {
    try {
      validateEventStep(step, editingEvent, cache.plan);
      if (step === 'contacts' && !isEdit && !cache.useManualContact && !editingEvent.contactProfileId) {
        throw new Error('Vyberte nebo doplňte kontaktní osobu.');
      }
      return true;
    } catch (cause) {
      if (!isEdit) setCache((current) => ({ ...current, step }));
      setError(cause instanceof Error ? cause.message : 'Zkontrolujte údaje akce.');
      return false;
    }
  };
  const handleSave = async (confirmedTrim = false) => {
    if (saveInFlightRef.current || isAddressResolving) return;
    const nextEvent = { ...editingEvent, scheduleVersion: 2 as const, contactApprovesHours, ...serializeEventFormPlan(editingEvent, cache.plan) };
    if (!eventFormSteps.every(checkStep)) return;
    if (!confirmedTrim && trimmedDates.length) {
      confirmationOpenerRef.current = saveButtonRef.current;
      setConfirmation('trim');
      return;
    }
    setConfirmation(null);
    const requestIdentity = draftIdentity;
    const requestToken = Symbol('event-save-request');
    saveInFlightRef.current = true; activeSaveRequestRef.current = requestToken; setIsSaving(true); setError('');
    const isCurrentRequest = () => mountedRef.current && currentDraftIdentityRef.current === requestIdentity && activeSaveRequestRef.current === requestToken;
    try {
      await saveEvent(nextEvent);
      if (isCurrentRequest()) onClose();
    } catch (cause) {
      if (isCurrentRequest()) { const message = cause instanceof Error ? cause.message : 'Nepodařilo se uložit akci.'; setError(message); toast.error(message); }
    } finally {
      if (isCurrentRequest()) { activeSaveRequestRef.current = null; saveInFlightRef.current = false; setIsSaving(false); }
    }
  };

  const submitStep = () => {
    if (saveInFlightRef.current || isAddressResolving) return;
    if (isEdit || cache.step === 'contacts') { void handleSave(); return; }
    if (checkStep(cache.step)) goToStep(eventFormSteps[stepIndex + 1]);
  };
  const planner = <div className="event-form-section">
    <label className="event-form-toggle"><input type="checkbox" checked={Boolean(editingEvent.showDayTypes)} onChange={(e) => patchEvent({ showDayTypes: e.target.checked })} />Rozdělit akci na fáze</label>
    {editingEvent.showDayTypes && <>
      {!isEdit && <label className="event-form-label">Den plánu<select value={selectedPlanDate ?? ''} onChange={(e) => setCache({ ...cache, selectedPlanDate: e.target.value })}>
        {dates.map((date, index) => <option key={date} value={date}>{format(parseISO(date), 'EEEE d. MMMM', { locale: cs })} · {index + 1} ze {dates.length}</option>)}
      </select></label>}
      <EventDayPlanner dates={isEdit ? dates : selectedPlanDate ? [selectedPlanDate] : []} plan={cache.plan} onChange={(plan) => { setCache({ ...cache, plan, dirty: true }); setError(''); }} />
    </>}
    <label className="event-form-toggle"><input id="allowCrewTimeProposal" type="checkbox" checked={Boolean(editingEvent.allowCrewTimeProposal)} onChange={(e) => patchEvent({ allowCrewTimeProposal: e.target.checked })} />Povolit Crew navrhnout čas příchodu a odchodu</label>
    <label className="event-form-toggle"><input type="checkbox" checked={Boolean(editingEvent.mealAllowanceEnabled)} onChange={(e) => patchEvent({ mealAllowanceEnabled: e.target.checked })} />Povolit stravné ve výkazech</label>
  </div>;

  return <><span ref={focusScopeMarkerRef} hidden /><Dialog.Root open onOpenChange={(open) => { if (!open) requestClose(); }}>
    <Dialog.Portal container={portalContainer}>
      <Dialog.Overlay className="event-form-overlay" />
      <Dialog.Content className={isEdit ? "event-form-dialog" : "event-form-dialog event-form-wizard"} aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const activeElement = document.activeElement;
          formOpenerRef.current = activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null;
          formFallbackRef.current = focusScopeMarkerRef.current?.parentElement?.querySelector<HTMLElement>('h1, h2') ?? null;
          titleRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // A replacement draft owns focus if it opened before this dialog finished closing.
          if (!document.querySelector('.event-form-dialog')) restoreFocus(formOpenerRef.current, formFallbackRef.current);
        }}
        onEscapeKeyDown={(event) => { event.preventDefault(); requestClose(); }}
        onInteractOutside={(event) => event.preventDefault()}>
        <header className="event-form-header">
          {!isEdit && <button type="button" disabled={isSaving} className="event-form-icon-button" aria-label="Zpět" onClick={(event) => stepIndex ? goToStep(eventFormSteps[stepIndex - 1]) : requestClose(event.currentTarget)}><ChevronLeft size={20} /></button>}
          <Dialog.Title ref={titleRef} tabIndex={-1}>{isEdit ? 'Upravit akci' : 'Nová akce'}</Dialog.Title>
          <button type="button" disabled={isSaving} className="event-form-icon-button" aria-label="Zavřít formulář" onClick={(event) => requestClose(event.currentTarget)}><X size={22} /></button>
          {!isEdit && role && <span className="event-form-role">{role === 'crewhead' ? 'CH' : role.toUpperCase()}</span>}
        </header>
        <form className="event-form-layout" onSubmit={(event) => { event.preventDefault(); submitStep(); }} noValidate>
          <fieldset ref={bodyRef} disabled={isSaving} aria-busy={isSaving} className="event-form-body">
            {!isEdit && <div className="event-form-step-heading">
              <div className="event-form-progress" aria-hidden="true">{eventFormSteps.map((step, index) => <span key={step} data-complete={index <= stepIndex} />)}</div>
              <p>Krok {stepIndex + 1} / {eventFormSteps.length}</p>
              <h3 ref={stepTitleRef} tabIndex={-1}>{stepTitles[cache.step]}</h3>
            </div>}
            {showStep('term') && <><section className="event-form-section" aria-label="Základní údaje">
              <label className="event-form-label">Název akce<input required value={editingEvent.name} onChange={(e) => patchEvent({ name: e.target.value })} /></label>
              <div className="event-form-grid event-form-project-client">
                <div ref={projectMenuRef} className="event-form-project">
                  <label className="event-form-label" htmlFor="event-job">Job Number</label>
                  <div className="event-form-inline">
                    <input id="event-job" required value={editingEvent.job} placeholder="Např. NEX300" onChange={(e) => { patchEvent({ job: e.target.value.toUpperCase() }); setIsProjectMenuOpen(true); }} onFocus={() => setIsProjectMenuOpen(true)} />
                    <button type="button" className="event-form-icon-button" aria-label="Rozbalit projekty" aria-expanded={isProjectMenuOpen} onClick={() => setIsProjectMenuOpen(!isProjectMenuOpen)}><ChevronDown size={20} /></button>
                  </div>
                  {!isEdit && <p className="event-form-hint">Vyberte projekt nebo zadejte nový kód pro založení projektu.</p>}
                  {isProjectMenuOpen && <div className="event-form-project-options">
                    {filteredProjects.length ? filteredProjects.map((project) => <button key={project.id} type="button" onClick={() => selectProject(project.id)}><strong>{project.id}</strong><span>{project.name} · {project.client}</span></button>) : <p>Akce vytvoří nový projekt automaticky.</p>}
                  </div>}
                </div>
                <label className="event-form-label">Klient / Firma<select required value={editingEvent.client} onChange={(e) => patchEvent({ client: e.target.value })}>
                  <option value="">Vyberte klienta</option>{clientOptions.map((client) => <option key={client.id} value={client.name}>{client.name}</option>)}
                </select></label>
              </div>
            </section>
            <section className="event-form-section" aria-labelledby="event-term-title">
              <div className="event-form-section-heading"><h3 id="event-term-title" className={isEdit ? undefined : "sr-only"}>Termín akce</h3>
                <label className="event-form-toggle"><input type="checkbox" checked={cache.multipleDays} onChange={(e) => {
                  const multipleDays = e.target.checked;
                  setCache({ ...cache, dirty: true, multipleDays, cachedEndDate: multipleDays ? cache.cachedEndDate : editingEvent.endDate });
                  patchEvent({ endDate: multipleDays ? cache.cachedEndDate || editingEvent.startDate : editingEvent.startDate });
                }} />Více dní</label>
              </div>
              {cache.multipleDays ? <div className="event-form-grid event-form-term-grid">
                <div className="event-form-term"><h4>Začátek akce</h4>
                  <label className="event-form-label">Datum začátku<input required type="date" value={editingEvent.startDate} onChange={(e) => patchEvent({ startDate: e.target.value })} /></label>
                  <label className="event-form-label">Začátek<input required type="time" value={editingEvent.startTime ?? ''} onChange={(e) => patchEvent({ startTime: e.target.value })} /></label>
                </div>
                <div className="event-form-term"><h4>Konec akce</h4>
                  <label className="event-form-label">Datum konce<input required type="date" value={editingEvent.endDate} onChange={(e) => { setCache({ ...cache, cachedEndDate: e.target.value }); patchEvent({ endDate: e.target.value }); }} /></label>
                  <label className="event-form-label">Konec<input required type="time" value={editingEvent.endTime ?? ''} onChange={(e) => patchEvent({ endTime: e.target.value })} /></label>
                </div>
              </div> : <>
                <label className="event-form-label">Datum akce<input required type="date" value={editingEvent.startDate} onChange={(e) => patchEvent({ startDate: e.target.value, endDate: e.target.value })} /></label>
                <div className="event-form-grid event-form-clocks">
                  <label className="event-form-label">Začátek<input required type="time" value={editingEvent.startTime ?? ''} onChange={(e) => patchEvent({ startTime: e.target.value })} /></label>
                  <label className="event-form-label">Konec<input required type="time" value={editingEvent.endTime ?? ''} onChange={(e) => patchEvent({ endTime: e.target.value })} /></label>
                </div>
              </>}
            </section>
            </>}
            {showStep('plan') && <section className="event-form-section" aria-label="Plán směn">
              <label className="event-form-label">Potřebný počet Crew<input required type="number" min="0" step="1" value={Number.isNaN(editingEvent.needed) ? '' : editingEvent.needed} onChange={(e) => patchEvent({ needed: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
              {isEdit ? <details className="event-form-advanced" open={cache.advancedOpen} onToggle={(e) => {
                const advancedOpen = e.currentTarget.open;
                setCache((current) => current.advancedOpen === advancedOpen ? current : { ...current, advancedOpen });
              }}><summary>Pokročilé nastavení</summary>{planner}</details> : planner}
            </section>}
            {showStep('location') && <section className="event-form-section" aria-label="Místo akce">
              <EventAddressField key={draftIdentity} value={editingEvent} mapButtonRef={mapButtonRef} onResolvingChange={setIsAddressResolving} onPickMap={() => openLocationPicker(mapButtonRef.current)} onChange={(selection) => patchEvent({ ...selection, city: selection.address })} />
              {hasMapCoordinates && <EventMapPreview address={editingEvent.address || editingEvent.city} locationLat={editingEvent.locationLat} locationLng={editingEvent.locationLng} onEdit={openLocationPicker} />}
              <label className="event-form-label">Místo srazu<input value={editingEvent.meetingLocation ?? ''} onChange={(e) => patchEvent({ meetingLocation: e.target.value })} /></label>
              <label className="event-form-label">Popis akce<textarea rows={3} value={editingEvent.description ?? ''} onChange={(e) => patchEvent({ description: e.target.value })} /></label>
            </section>}
            {showStep('contacts') && <EventFormContacts event={editingEvent} isEdit={isEdit} role={role} useManualContact={cache.useManualContact}
              setManualContact={(useManualContact) => setCache((current) => ({ ...current, useManualContact }))}
              contacts={contacts} loading={contactsLoading} error={contactsError} retry={() => setContactsRetry((retry) => retry + 1)} patch={patchEvent} />}
          </fieldset>
          <footer className="event-form-footer">
            {error && <p role="alert" className="event-form-error">{error}</p>}
            <div className="event-form-footer-actions">
              {isEdit && <button type="button" className="event-form-secondary" disabled={isSaving} onClick={(event) => requestClose(event.currentTarget)}>Zrušit</button>}
              <button ref={saveButtonRef} type="submit" className="event-form-primary" disabled={isSaving || isAddressResolving}>{!isEdit && (cache.step === 'contacts' ? <Check size={16} aria-hidden /> : <ArrowRight size={16} aria-hidden />)}{isSaving ? 'Ukládám…' : isEdit ? 'Uložit akci' : stepActions[cache.step]}</button>
            </div>
          </footer>
        </form>
        {isLocationPickerOpen && <EventLocationPickerModal address={editingEvent.address || editingEvent.city} initialLocationLat={editingEvent.locationLat} initialLocationLng={editingEvent.locationLng} onCancel={() => setIsLocationPickerOpen(false)} onConfirm={(coordinates) => { patchEvent(coordinates); setIsLocationPickerOpen(false); }} onCloseAutoFocus={() => restoreFocus(mapPickerOpenerRef.current, mapButtonRef.current ?? titleRef.current)} />}
        <AlertDialog.Root open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
          <AlertDialog.Portal container={portalContainer}>
            <AlertDialog.Overlay className="event-form-confirm-overlay" />
            <AlertDialog.Content className="event-form-confirm" onCloseAutoFocus={(event) => {
              event.preventDefault();
              restoreFocus(confirmationOpenerRef.current, titleRef.current);
            }}>
              <AlertDialog.Title>{confirmation === 'discard' ? 'Zahodit změny?' : 'Uložit zkrácený termín?'}</AlertDialog.Title>
              <AlertDialog.Description>{confirmation === 'discard' ? 'Rozpracované změny se neuloží.' : `Plán pro tyto dny se odstraní: ${trimmedDates.map((date) => format(parseISO(date), 'd. M. yyyy')).join(', ')}.`}</AlertDialog.Description>
              <div className="event-form-confirm-actions">
                <AlertDialog.Cancel className="event-form-secondary">Pokračovat v úpravách</AlertDialog.Cancel>
                <AlertDialog.Action className="event-form-primary" onClick={() => { if (confirmation === 'discard') onClose(); else void handleSave(true); }}>{confirmation === 'discard' ? 'Zahodit změny' : 'Uložit bez těchto dnů'}</AlertDialog.Action>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root></>;
};

export default EventEditModal;
