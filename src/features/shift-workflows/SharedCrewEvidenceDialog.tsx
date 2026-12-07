import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '../../components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import { appDataSource } from '../../lib/app-config';
import { ApprovalStepDialogContent } from '../timelogs/components/ApprovalStepDialogContent';
import { CrewCorrectionReview } from '../timelogs/components/CrewCorrectionReview';
import { CrewEvidenceShell } from '../timelogs/components/CrewEvidenceShell';
import { ManagerReportFields, type ManagerReportPage } from '../timelogs/components/ManagerReportFields';
import { SubmittedCrewReport } from '../timelogs/components/SubmittedCrewReport';
import { CrewReportReview } from '../timelogs/components/CrewReportReview';
import { ManagerReportSummary } from '../timelogs/components/ManagerReportSummary';
import { CrewReportNotice, TimelogCorrectionNotice } from '../timelogs/components/TimelogCorrectionNotice';
import { INCOMPLETE_TIMELOG_TRAVEL_MESSAGE, useTimelogTravelDraft } from '../timelogs/hooks/useTimelogTravelDraft';
import { getTimelogStatusLabel } from '../timelogs/services/timelog-status-labels';
import { getTimelogValidationError } from '../timelogs/services/timelog-validation';
import { serializeShiftReports } from './shift-workflows.batch-commands';
import { canonicalUuid } from './shift-workflows.contract';
import { ShiftEvidenceTotal } from './ShiftEvidenceTotal';
import { BillingMenuRow } from '../invoice-billing/BillingMenuRow';
import styles from '../invoice-billing/BillingPresentation.module.css';
import { ShiftInvoiceAttachment } from './ShiftInvoiceAttachment';
import type { SharedTimelogEditorProps } from './SharedTimelogEditor';
import { useShiftInvoiceDraft } from './useShiftInvoiceDraft';
import { useSelfBillingPreference } from '../invoice-billing/useSelfBillingPreference';
import { calculateMealAllowance, calculateTotalHours } from '../../utils';
import { timelogTravelAmount } from '../timelogs/services/timelog-travel';

export function SharedCrewEvidenceDialog({ data, session, actorProfileId, actorUserId, source = appDataSource,
  editorSessionKey, onClose, onBackToReports = onClose, onReload, fromMyReports, initialDate, reviewDraft }: SharedTimelogEditorProps) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { context } = state;
  const round = context.activeRound;
  const frozen = context.timelogs.filter(report => round?.timelogIds.includes(report.supabaseId!));
  const drafts = context.timelogs.filter(report =>
    !round?.timelogIds.includes(report.supabaseId!) && ['draft', 'rejected'].includes(report.status));
  const confirming = state.cohort === 'confirmation' && round?.status === 'pending_crew_confirmation';
  const editable = confirming ? frozen : drafts;
  const openedEventId = data.openedEventId ?? data.context.anchorEventId;
  const openedReport = data.context.timelogs.find(item => item.eventSupabaseId === openedEventId);
  const initialSummary = Boolean(openedReport && (['approved', 'invoiced', 'paid'].includes(openedReport.status)
    || fromMyReports && openedReport.status !== 'draft' && openedReport.status !== 'rejected'));
  const travelDraft = useTimelogTravelDraft();
  const [eventId, setEventId] = useState(openedEventId);
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [page, setPage] = useState<ManagerReportPage>('editor');
  const [reviewing, setReviewing] = useState(initialSummary || Boolean(reviewDraft && !context.workflowId && openedReport?.status === 'draft' && !getTimelogValidationError(openedReport)));
  const [returnToReview, setReturnToReview] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [affectedEvent, setAffectedEvent] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [submittedIds, setSubmittedIds] = useState<string[]>([]);
  const sending = useRef(false);
  const alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const event = data.events.find(item => item.supabaseId === eventId) ?? data.events[0];
  const report = context.timelogs.find(item => item.eventSupabaseId === event.supabaseId);
  const canEdit = Boolean(report && editable.includes(report));
  const locked = working || state.busy || state.canRetry || state.needsReload || confirmClose;
  const affectedId = round?.eventIds.length === 1 ? round.eventIds[0] : affectedEvent;
  const canViewFrozenRound = !canEdit && Boolean(report && frozen.includes(report)) && frozen.length > 1;
  const reviewingFrozenRound = reviewing && !canEdit && report && frozen.includes(report);
  const summaryReports = reviewingFrozenRound ? frozen : canEdit ? editable : report ? [report] : [];
  const headingEvent = reviewing && summaryReports.length === 1
    ? data.events.find(item => item.supabaseId === summaryReports[0].eventSupabaseId) ?? event : event;
  const rate = data.contractor.hasKnownRate === false ? undefined : data.contractor.rate;
  const invoiceOwner = source === 'supabase' && actorProfileId === context.contractorProfileId
    && canonicalUuid.safeParse(actorUserId).success && canonicalUuid.safeParse(actorProfileId).success
    ? JSON.stringify([editorSessionKey, actorUserId, actorProfileId]) : null;
  const invoiceKey = (round ? [...round.timelogIds] : drafts.map(item => item.supabaseId!)).sort().join(',');
  const invoice = useShiftInvoiceDraft(invoiceOwner, invoiceKey, round ? `${round.id}:${round.status}` : 'draft');
  const canEditInvoice = Boolean(invoiceOwner && (!round && drafts.length || confirming));
  const invoiceReports = round ? frozen : drafts;
  const sourceReports = invoiceReports.map(part => {
    const sourceEvent = data.events.find(item => item.supabaseId === part.eventSupabaseId);
    return { id: part.supabaseId!, eventName: sourceEvent?.name ?? event.name, jobNumber: sourceEvent?.job };
  });
  const earlyBase = rate === undefined || !invoiceReports.length || invoiceReports.some(part => !Number.isFinite(part.km))
    ? null : invoiceReports.reduce((total, part) => {
      const sourceEvent = data.events.find(item => item.supabaseId === part.eventSupabaseId);
      return total + Math.round(calculateTotalHours(part.days) * rate * 100) / 100 + timelogTravelAmount(part)
        + calculateMealAllowance(part.days, { enabled: Boolean(sourceEvent?.mealAllowanceEnabled) });
    }, 0);
  const preference = useSelfBillingPreference(invoiceOwner && canEditInvoice ? actorUserId : null, invoiceKey.split(','));
  useEffect(() => {
    if (!state.dirty || state.busy || state.error || working || confirmClose) return;
    const timer = setTimeout(() => { void session.save().catch(() => undefined); }, 800);
    return () => clearTimeout(timer);
  }, [session, state.context, state.dirty, state.busy, state.error, working, confirmClose]);
  const run = async (action: () => Promise<unknown>) => {
    if (working) return;
    setWorking(true);
    setError('');
    try { await action(); }
    catch (cause) {
      if (!session.getSnapshot().canRetry) sending.current = false;
      if (alive.current) setError(cause instanceof Error ? cause.message : 'Operaci se nepodařilo dokončit.');
    }
    finally { if (alive.current) setWorking(false); }
  };
  const selectEvent = (id: string, date?: string) => {
    setEventId(id);
    setSelectedDate(date);
    setPage('editor');
    setReviewing(false);
    setError('');
  };
  const validateTravel = () => {
    if (!travelDraft.incomplete) return true;
    selectEvent(travelDraft.incomplete.eventId, travelDraft.incomplete.date);
    setError(INCOMPLETE_TIMELOG_TRAVEL_MESSAGE);
    return false;
  };
  const validate = () => {
    if (!validateTravel()) return false;
    for (const part of editable) {
      try { serializeShiftReports([part], true); }
      catch (cause) {
        selectEvent(part.eventSupabaseId!, getTimelogValidationError(part)?.date ?? undefined);
        const name = data.events.find(item => item.supabaseId === part.eventSupabaseId)?.name;
        setError([name, cause instanceof Error ? cause.message : 'Doplňte údaje směny.'].filter(Boolean).join(' · '));
        return false;
      }
    }
    const missing = context.eventIds.find(id => !context.timelogs.some(item => item.eventSupabaseId === id));
    if (missing) {
      selectEvent(missing);
      setError('Výkaz jedné ze směn chybí. Před odesláním obnovte data.');
      return false;
    }
    return true;
  };
  const openReview = () => {
    setReturnToReview(false);
    if (!validate()) return;
    setError('');
    setReviewing(true);
    setPage('editor');
  };
  const submittedReports = submittedIds.length
    ? context.timelogs.filter(part => submittedIds.includes(part.supabaseId!))
    : report && (initialSummary || context.eventIds.length === 1) && ['pending_ch', 'pending_coo'].includes(report.status)
      ? (frozen.includes(report) ? frozen : [report]) : [];
  const back = () => {
    if (submittedReports.length) { if (!working && !state.busy) onBackToReports(); return; }
    if (confirmClose) { setConfirmClose(false); return; }
    if (disputing) { setDisputing(false); return; }
    if (page !== 'editor') { setPage('editor'); return; }
    if (returnToReview && !reviewing) { openReview(); return; }
    if (!confirming && reviewing && !initialSummary && !state.canRetry && !state.needsReload) { setReviewing(false); return; }
    if (working || state.busy || state.dirty || state.canRetry || invoice.draft || travelDraft.incomplete) setConfirmClose(true);
    else onClose();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !state.busy && !working && !confirmClose);
  const send = async () => {
    if (!validate()) return;
    const change = canEditInvoice ? invoice.prepare() : undefined;
    if (confirming && state.dirty) await session.save();
    sending.current = true;
    const result = confirming ? await session.transition('confirm', { invoice: change }) : await session.submit(change);
    if (alive.current) {
      sending.current = false;
      setSubmittedIds(result.round?.timelogIds ?? []);
      invoice.reset();
      setReviewing(false);
      setReturnToReview(false);
    }
  };
  const sendLabel = drafts.some(item => item.status === 'rejected') ? 'Odeslat znovu ke schválení' : 'Odeslat ke schválení';
  const status = state.busy ? 'Ukládání…' : state.canRetry ? 'Uložení není potvrzené' : state.dirty ? 'Neuložené změny' : undefined;
  const attachment = invoiceOwner && invoiceKey && <div className={styles.menu}>
    {canEditInvoice && (invoice.canChoose || invoice.loadError || invoice.attachment || preference.available) && <header className={styles.menuHeading}>
      <h3>Fakturace <small>· volitelně</small></h3>
    </header>}
    <ShiftInvoiceAttachment key={JSON.stringify([invoiceOwner, invoiceKey, round?.status])} sourceReports={sourceReports} baseAmount={earlyBase}
      invoice={invoice} editable={canEditInvoice} waiting={round?.status === 'pending_ch' || round?.status === 'pending_coo'}
      locked={locked} onChange={() => setError('')} />
    {canEditInvoice && preference.available && !invoice.attachment && !invoice.draft && <>
      <BillingMenuRow kind="self" aria-pressed={preference.selected} disabled={locked || preference.busy}
        onClick={() => { void preference.save(!preference.selected); }}>
        {preference.selected ? 'Vystavení za mě vybráno' : 'Vystavit fakturu za mě'}
      </BillingMenuRow>
      {preference.failed && <p role="status">Volbu fakturace se nepodařilo ověřit. Zkuste to znovu nebo ji vyberte po schválení.</p>}
      <p className="text-sm text-[var(--nodu-text-soft)]">Vystavení potvrdíte po schválení hodin.</p>
    </>}
  </div>;
  const switchCohort = (next: 'confirmation' | 'drafts') => {
    session.setCohort(next);
    setDisputing(false);
    setReturnToReview(false);
    selectEvent((next === 'confirmation' ? frozen : drafts)[0].eventSupabaseId!);
  };
  const saveDraftAndReturn = async () => {
    if (!validateTravel()) return;
    await session.save();
    const latest = session.getSnapshot();
    if (!alive.current || latest.refreshError || latest.dirty) return;
    if (invoice.draft) setConfirmClose(true);
    else onClose();
  };
  const secondary = canEdit && <>
    {!reviewing && <button type="button" disabled={locked} onClick={() => { void run(saveDraftAndReturn); }}>
      {editable.length === 1 ? 'Uložit výkaz' : 'Uložit rozpracované části'}
    </button>}
  </>;
  const dispute = async () => {
    sending.current = false;
    await session.transition('dispute', { note: reason, affectedEventId: affectedId });
    if (!alive.current) return;
    setDisputing(false);
    setReviewing(false);
    if (round?.workflowId === null && !session.getSnapshot().refreshError) onClose();
  };
  const primary = reviewing ? (canEdit ? () => { void run(send); } : undefined)
    : canViewFrozenRound ? () => setReviewing(true)
    : canEdit ? openReview : undefined;
  const message = (error !== INCOMPLETE_TIMELOG_TRAVEL_MESSAGE || travelDraft.incomplete ? error : undefined) || state.error?.message || state.refreshError?.message;
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (message) alertRef.current?.focus(); }, [message]);

  const feedback = <>
        {message && <p ref={alertRef} tabIndex={-1} role="alert" className="text-sm text-[var(--nodu-error-text)]">{message}</p>}
        {(state.needsReload || state.refreshError || !report) && <Button variant="outline" disabled={state.busy || working} onClick={() => {
          if (!(state.dirty || invoice.draft || travelDraft.incomplete) || window.confirm('Znovu načíst evidenci a zahodit neuložené změny?')) onReload();
        }}>Znovu načíst evidenci</Button>}
        {state.canRetry && <Button disabled={working || state.busy} onClick={() => { void run(async () => {
          const result = await session.retry();
          if (alive.current && result.round && result.round.status !== 'pending_crew_confirmation') {
            if (sending.current) setSubmittedIds(result.round.timelogIds);
            sending.current = false;
            invoice.reset(); setDisputing(false); setReviewing(false); setReturnToReview(false); }
        }); }}>Opakovat stejný požadavek</Button>}
  </>;
  return <Dialog.Root open onOpenChange={open => { if (!open) back(); }}><Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40 backdrop-blur-sm" />
    <Dialog.Content data-approval-report className="report-screen crew-evidence-screen" ref={swipe} aria-describedby={undefined}
      onOpenAutoFocus={e => e.preventDefault()}>
      {submittedReports.length ? <SubmittedCrewReport parts={submittedReports.map(part => ({
        report: part, event: data.events.find(item => item.supabaseId === part.eventSupabaseId)!, rate,
      }))} onClose={onBackToReports} busy={working || state.busy}>
        {state.refreshError && <p role="alert">{state.refreshError.message} <button type="button" onClick={onReload}>Znovu načíst evidenci</button></p>}
        {attachment}
      </SubmittedCrewReport> : confirming && frozen.length > 0 && canEdit ? <CrewCorrectionReview
        parts={frozen.map(part => ({ report: part, event: data.events.find(item => item.supabaseId === part.eventSupabaseId)! }))}
        contractor={data.contractor} busy={working || state.busy} locked={locked} onBack={back}
        disputing={disputing} onDisputing={setDisputing} reason={reason} onReason={setReason}
        onConfirm={() => { void run(send); }} onDispute={() => { void run(dispute); }} canDispute={Boolean(affectedId) && !state.dirty}
        affectedEventField={round.eventIds.length > 1 && <label className="correction-reason">Dotčená směna
          <select className="min-h-11 rounded-xl border border-[var(--nodu-border)] bg-transparent px-3" disabled={locked}
            value={affectedEvent} onChange={e => setAffectedEvent(e.target.value)}><option value="">Vyberte směnu</option>
            {data.events.filter(item => round.eventIds.includes(item.supabaseId!)).map(item => <option key={item.supabaseId} value={item.supabaseId}>{item.name}</option>)}
          </select></label>}>
        {feedback}
        {!disputing && attachment}
        {drafts.length > 0 && !disputing && <Button variant="outline" disabled={locked || state.dirty || Boolean(travelDraft.incomplete)}
          onClick={() => switchCohort('drafts')}>Upravit pozdější směny</Button>}
      </CrewCorrectionReview> : <CrewEvidenceShell event={headingEvent} reports={reviewing ? summaryReports : report ? [report] : []} page={page} reviewing={reviewing}
        backLabel={reviewing && initialSummary ? 'Zavřít výkaz' : reviewingFrozenRound ? 'Zpět na směnu' : returnToReview && !reviewing && page === 'editor' ? 'Zpět na souhrn výkazu' : undefined}
        scopeLabel={reviewing && summaryReports.length > 1 ? 'Společná evidence' : undefined}
        onBack={back} busy={working || (state.busy && state.busyKind !== 'save')}
        primaryLabel={reviewing ? sendLabel : canViewFrozenRound ? 'Souhrn aktuálního kola' : 'Zkontrolovat výkaz'}
        primaryDisabled={locked || reviewing && Boolean(round) && !confirming}
        onPrimary={primary}
        secondaryActions={!reviewing && secondary} status={status}>
        {feedback}
        {round?.note && <p className="whitespace-pre-wrap text-sm">{round.note}</p>}
        {!reviewing && round?.status === 'pending_crew_confirmation' && drafts.length > 0 && <div className="flex flex-wrap gap-2">
          <Button variant={confirming ? 'default' : 'outline'} disabled={locked || state.dirty || Boolean(travelDraft.incomplete)} onClick={() => switchCohort('confirmation')}>Upravit potvrzované kolo</Button>
          <Button variant={!confirming ? 'default' : 'outline'} disabled={locked || state.dirty || Boolean(travelDraft.incomplete)} onClick={() => switchCohort('drafts')}>Upravit pozdější směny</Button>
        </div>}
        {!reviewing && data.events.length > 1 && page === 'editor' && <label className="grid gap-1 text-sm">Směna
          <select className="min-h-11 rounded-xl border border-[var(--nodu-border)] bg-transparent px-3" value={event.supabaseId}
            disabled={locked} onChange={e => selectEvent(e.target.value)}>
            {data.events.map(item => <option key={item.supabaseId} value={item.supabaseId}>{[item.name, item.job !== item.name && item.job].filter(Boolean).join(' · ')}</option>)}
          </select>
        </label>}
        {reviewing ? <>
          {summaryReports.map(part => {
            const partEvent = data.events.find(item => item.supabaseId === part.eventSupabaseId)!;
            return <section aria-label={partEvent.name} key={part.supabaseId}>
              {summaryReports.length > 1 && <h3 className="mt-2 text-sm font-semibold">{[partEvent.name, partEvent.job !== partEvent.name && partEvent.job].filter(Boolean).join(' · ')}</h3>}
              <CrewReportNotice report={part} /><TimelogCorrectionNotice report={part} />
              {canEdit ? <CrewReportReview report={part} event={partEvent} rate={rate}
                disabled={working || !session.isEditable(part)}
                onChange={value => { session.edit(value); setError(''); }}
                onEditDay={date => { selectEvent(part.eventSupabaseId!, date); setReturnToReview(true); }} />
                : <ManagerReportSummary report={part} event={partEvent} rate={rate} showNote />}
            </section>;
          })}
          {summaryReports.length > 1 && <ShiftEvidenceTotal label={round && !confirming && !reviewingFrozenRound && drafts.length ? 'Rozpracováno mimo aktuální kolo' :
            round ? 'Celkem v aktuálním kole' : 'Celkem k odeslání'} data={data} reports={summaryReports} />}
          {((!round && canEdit) || confirming || reviewingFrozenRound) && attachment}
          {canEdit && editable.length > 1 && <p className="text-sm text-[var(--nodu-text-soft)]">Odesláním uzavřete uvedené výkazy pro všechny směny v tomto kole.</p>}
        </> : <section aria-label={event.name}>
          {report ? <>
            <CrewReportNotice report={report} /><TimelogCorrectionNotice report={report} />
            {!['draft', 'rejected', 'pending_crew_confirmation'].includes(report.status) &&
              <p className="text-sm font-semibold">{getTimelogStatusLabel(report.status, { isCrewOwner: true })}</p>}
            {round && drafts.includes(report) && <p className="text-sm text-[var(--nodu-text-soft)]">Mimo aktuální schvalování</p>}
            {canEdit ? <ManagerReportFields key={event.supabaseId} crew travelDraft={travelDraft} timelog={report} event={event} contractor={data.contractor}
              busy={working || confirmClose || !session.isEditable(report)} managerPage={page} onManagerPageChange={setPage}
              selectedDate={selectedDate} onSelectedDateChange={setSelectedDate} onChange={value => { session.edit(value); setError(''); }} />
              : <ManagerReportSummary report={report} event={event} rate={rate} showNote />}
            {!canEdit && round?.timelogIds.includes(report.supabaseId!) && attachment}
          </> : <p role="alert">Výkaz této směny se nepodařilo načíst. Před odesláním obnovte data.</p>}
        </section>}
        {reviewing && canEdit && round && !confirming && drafts.length > 0 && <p className="text-sm">Další směny můžete odeslat po dokončení aktuálního schvalování.</p>}
      </CrewEvidenceShell>}
      <Dialog.Root open={confirmClose} onOpenChange={setConfirmClose}>
        <ApprovalStepDialogContent onBack={() => setConfirmClose(false)} overlayClassName="z-[100]" className="z-[101]">
          <DialogHeader><DialogTitle>Zavřít evidenci?</DialogTitle><DialogDescription>
            {state.canRetry || state.busy || working ? 'Uložení ještě není potvrzené. Po opětovném otevření zkontrolujte stav.' : 'V evidenci jsou neuložené změny.'}
            {invoice.draft && ' Změna přílohy se ukládá při odeslání výkazu.'}
          </DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setConfirmClose(false)}>Pokračovat v úpravách</Button>
            <Button variant="outline" onClick={onClose}>{state.canRetry || state.busy || working ? 'Zavřít a ověřit později' : 'Zahodit neuložené změny'}</Button>
            {state.dirty && !invoice.draft && !travelDraft.incomplete && !state.canRetry && !state.needsReload && <Button disabled={working || state.busy} onClick={() => {
              void run(async () => { await session.save(); if (alive.current) onClose(); });
            }}>Uložit a zavřít</Button>}
            {message && <p role="alert">{message}</p>}
          </DialogFooter>
        </ApprovalStepDialogContent>
      </Dialog.Root>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
