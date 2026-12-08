import { sameTimelogTravel } from '../timelogs/services/timelog-travel';
import { appDataSource } from '../../lib/app-config';
import { BillingApprovalPreview } from '../invoice-billing/BillingApprovalPreview';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import type { Role } from '../../types';
import { EventApproverSettings } from './EventApproverSettings';
import { ShiftWorkflowError } from './shift-workflows.contract';
import { SharedCrewEvidenceDialog } from './SharedCrewEvidenceDialog';
import { ShiftEvidenceTotal } from './ShiftEvidenceTotal';
import { correctionDayChanges, isTravelOnlyCorrection } from '../timelogs/services/timelog-change-summary';
import { INCOMPLETE_TIMELOG_TRAVEL_MESSAGE, useTimelogTravelDraft } from '../timelogs/hooks/useTimelogTravelDraft';
import { canEditTimelog } from '../timelogs/services/timelog-permissions';
import { getActiveTimelogApproval } from '../timelogs/services/timelog-approval-state';
import type { ShiftBatchResult } from './shift-workflows.batch-contract';
import { ReturnReportForm } from '../timelogs/components/ReturnReportForm';
import { ReviewActions, ReviewNav } from '../timelogs/components/TimelogReviewDialog';
import { ManagerCorrectionShell } from '../timelogs/components/ManagerCorrectionShell';
import type { ManagerReportPage } from '../timelogs/components/ManagerReportFields';
import { SharedReportOverview } from './SharedReportOverview';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { ApprovalStepDialogContent } from '../timelogs/components/ApprovalStepDialogContent';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import { CorrectionPreview } from '../timelogs/components/TimelogCorrectionNotice';
import TimelogEvidenceSection from './TimelogEvidenceSection';
import type { ShiftEvidenceData } from './shift-evidence-loader';
import type { ShiftEvidenceSession } from './shift-evidence-session';
import { serializeShiftReports } from './shift-workflows.batch-commands';

export interface SharedTimelogEditorProps {
  source?: 'local' | 'supabase'; data: ShiftEvidenceData; role: Role; session: ShiftEvidenceSession; editorSessionKey: string;
  actorProfileId: string | null; actorUserId: string | null;
  onClose: () => void; onReload: () => void; onBackToReports?: () => void;
  fromMyReports?: boolean;
  initialDate?: string;
  reviewDraft?: boolean;
}
export default function SharedTimelogEditor(props: SharedTimelogEditorProps) {
  return props.role === 'crew' ? <SharedCrewEvidenceDialog {...props} /> : <SharedManagerEvidenceDialog {...props} />;
}

function SharedManagerEvidenceDialog({ data, role, session, editorSessionKey, actorProfileId, actorUserId, onClose, onReload, source = appDataSource }: SharedTimelogEditorProps) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [editingRoundId, setEditingRoundId] = useState<string | null>(null);
  const [reviewStep, setReviewStep] = useState<'return' | 'billing' | null>(null);
  const stepTrigger = useRef<HTMLButtonElement>(null);
  const travelDraft = useTimelogTravelDraft();
  const [selectedCorrectionDate, setSelectedCorrectionDate] = useState<string>();
  const [selectedCorrectionEvent, setSelectedCorrectionEvent] = useState('');
  const [managerPage, setManagerPage] = useState<ManagerReportPage>('editor');
  const [reviewingChanges, setReviewingChanges] = useState(false);
  const [reason, setReason] = useState('');
  const [affectedEvent, setAffectedEvent] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const round = state.context.activeRound;
  const frozen = state.context.timelogs.filter((t) => round?.timelogIds.includes(t.supabaseId!));
  const disputed = frozen.some(report => Boolean(report.crewDisputedAt));
  const canCooDecide = role === 'coo' && round?.status === 'pending_coo' && frozen.length === round.timelogIds.length && frozen.every((t) => {
    const approval = getActiveTimelogApproval(t);
    return approval?.status === 'pending' && approval.approverProfileId === actorProfileId && approval.approverUserId === actorUserId;
  });
  const canChDecide = role === 'crewhead' && round?.status === 'pending_ch';
  const canCorrect = Boolean(round && (canChDecide || canCooDecide) && frozen.length === round.timelogIds.length
    && frozen.every(report => canEditTimelog(report, role, actorProfileId, data.events.find(event => event.supabaseId === report.eventSupabaseId))));
  const correctionEvents = data.events.filter(event => frozen.some(report => report.eventSupabaseId === event.supabaseId));
  const correctionEvent = correctionEvents.find(event => event.supabaseId === selectedCorrectionEvent) ?? correctionEvents[0];
  const correctionReport = frozen.find(report => report.eventSupabaseId === correctionEvent?.supabaseId);
  const editingRound = canCorrect && editingRoundId === round?.id && !!correctionReport && !!correctionEvent;
  const changedReports = frozen.filter(report => {
    const original = session.originalReport(report);
    if (original !== report) return true;
    const baseline = original.crewDisputedAt && original.crewConfirmationSnapshot?.before;
    return baseline && (baseline.km !== report.km || !sameTimelogTravel(baseline.travel, report.travel) || baseline.note !== report.note || correctionDayChanges(baseline, report).length > 0);
  });
  const singleChange = reviewingChanges && changedReports.length === 1 ? changedReports[0] : undefined;
  const reviewEvent = singleChange && correctionEvents.find(event => event.supabaseId === singleChange.eventSupabaseId);
  const managerReview = !editingRound;
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editingRound) reviewHeading.current?.focus({ preventScroll: true });
    wasEditing.current = editingRound;
  }, [editingRound]);
  const decisionStage = canChDecide || role === 'coo' && round?.status === 'pending_coo';
  const openStep = managerReview && decisionStage ? reviewStep : null;
  const locked = actionBusy || state.busy || state.canRetry || state.needsReload;
  const run = async (action: () => Promise<unknown>) => {
    if (actionBusy) return;
    setActionBusy(true); setActionError(null);
    try { await action(); } catch (error) { if (alive.current) setActionError(error instanceof Error ? error.message : 'Operaci se nepodařilo dokončit.'); }
    finally { if (alive.current) setActionBusy(false); }
  };
  const requestClose = () => {
    if (editingRound) {
      if (state.busy || actionBusy) return;
      if (state.canRetry || state.needsReload) setConfirmClose(true);
      else if (reviewingChanges) setReviewingChanges(false);
      else if (managerPage !== 'editor') setManagerPage('editor');
      else if (state.dirty || reason.trim() || travelDraft.incomplete) setConfirmClose(true);
      else setEditingRoundId(null);
      return;
    }
    if (state.busy || actionBusy || state.dirty || state.canRetry) setConfirmClose(true);
    else onClose();
  };
  const swipeRef = useApprovalBackSwipe<HTMLDivElement>(requestClose, !state.busy && !actionBusy && !openStep && !confirmClose);
  const requestReload = () => {
    if ((state.dirty || travelDraft.incomplete) && !window.confirm('Znovu načíst evidenci a zahodit neuložené změny?')) return;
    onReload();
  };
  const singleReport = round?.workflowId === null && round.timelogIds.length === 1;
  const onlyAffectedEvent = round?.eventIds.length === 1;
  const affectedEventId = onlyAffectedEvent ? round.eventIds[0] : affectedEvent;
  const annotationsReady = reason.trim().length > 0 && Boolean(affectedEventId);
  const finishReview = async (decision: () => Promise<ShiftBatchResult>) => {
    const result = await decision();
    if (!alive.current || session.getSnapshot().refreshError) return;
    if (singleReport && result.round?.status !== 'pending_coo' && result.round?.status !== 'approved') onClose();
  };
  const affectedEventField = !onlyAffectedEvent && <label className="block text-sm">Dotčená směna
    <select className="mt-1 block w-full rounded-xl border border-[var(--nodu-border)] bg-transparent p-2" value={affectedEvent}
      disabled={locked} onChange={event => setAffectedEvent(event.target.value)}>
      <option value="">Vyberte směnu</option>{data.events.filter(event => round?.eventIds.includes(event.supabaseId!)).map(event => <option key={event.supabaseId} value={event.supabaseId}>{event.name}</option>)}
    </select></label>;
  const reasonFields = <div className="space-y-3">
    <label className="correction-reason correction-manager-reason"><span>Důvod změn pro Crew<small>Povinné</small></span><Textarea required aria-label="Důvod úpravy pro crew" value={reason} onChange={(e) => setReason(e.target.value)} disabled={locked} /></label>
    {reviewingChanges && affectedEventField}
  </div>;
  const visibleActionError = actionError !== INCOMPLETE_TIMELOG_TRAVEL_MESSAGE || travelDraft.incomplete ? actionError : null;
  const approverSettings = canChDecide && managerReview && !openStep && source === 'supabase'
    && state.error instanceof ShiftWorkflowError && state.error.kind === 'approver';
  const settingsSaveFailed = approverSettings && actionError && actionError !== state.error?.message;
  const feedback = <>
    {(visibleActionError || state.error) && <p role="alert" className="text-sm text-red-700">{visibleActionError ?? state.error?.message}</p>}
    {approverSettings && actorProfileId &&
      <EventApproverSettings events={correctionEvents} actorProfileId={actorProfileId} contractorProfileId={round.contractorProfileId}
        busy={state.busy || actionBusy} onSave={save => { void run(async () => { await save(); if (alive.current) onReload(); }); }} />}
    {state.refreshError && <p role="alert" className="text-sm">{state.refreshError.message}</p>}
    {state.canRetry && <Button disabled={state.busy || actionBusy} onClick={() => { void run(() => finishReview(session.retry)); }}>Opakovat stejný požadavek</Button>}
    {(state.needsReload || state.refreshError || settingsSaveFailed) && <Button variant="outline" disabled={state.busy || actionBusy} onClick={requestReload}>Znovu načíst evidenci</Button>}
    {confirmClose && !editingRound && <div role="alert" className="space-y-3 rounded-2xl border border-[var(--nodu-border)] p-4">
      <p>{state.canRetry || state.busy || actionBusy ? 'Uložení ještě není potvrzené. Po opětovném otevření zkontrolujte stav.' : 'V evidenci jsou neuložené změny.'}</p>
      <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setConfirmClose(false)}>Pokračovat v úpravách</Button>
        <Button variant="outline" onClick={onClose}>{state.canRetry || state.busy || actionBusy ? 'Zavřít a ověřit později' : 'Zahodit neuložené změny'}</Button>
      </div>
    </div>}
  </>;
  const blocked = locked || confirmClose || state.dirty;
  const approveLabel = role === 'crewhead'
    ? (singleReport ? 'Schválit a poslat COO' : 'Předat celé kolo ke schválení')
    : (singleReport ? 'Schválit výkaz' : 'Schválit celé kolo');
  const returnLabel = singleReport ? 'Vrátit k opravě' : 'Vrátit celé kolo';
  const editAction = canCorrect && {
    label: 'Upravit výkaz', opensEditor: true, disabled: blocked || correctionEvents.length !== round.timelogIds.length, run: () => {
      setSelectedCorrectionEvent(state.context.anchorEventId);
      setSelectedCorrectionDate(undefined);
      travelDraft.reset();
      setManagerPage('editor');
      setReviewingChanges(false);
      setReason('');
      setAffectedEvent('');
      setActionError(null);
      setEditingRoundId(round.id);
    },
  };
  const closeStep = () => {
    if (state.busy || actionBusy || state.canRetry) setConfirmClose(true);
    else setReviewStep(null);
  };
  return <Dialog.Root open onOpenChange={(open) => { if (!open) requestClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40 backdrop-blur-sm" />
      <Dialog.Content data-approval-report ref={swipeRef} className="report-screen"
        aria-describedby={undefined} aria-description={data.contractor.name}>
        {managerReview ? <>
          <ReviewNav titleRef={reviewHeading} role={role} busy={state.busy || actionBusy} onBack={requestClose} />
          <div className="report-scroll"><div className={disputed ? 'report-body report-review-body report-disputed-body' : 'report-body report-review-body'}>
            <SharedReportOverview data={data} reports={state.context.timelogs} round={round} role={role} canCooDecide={canCooDecide} canChDecide={canChDecide} />
            {round && round.timelogIds.length > 1 && <ShiftEvidenceTotal label="Celkem v aktuálním kole" reports={frozen} data={data} />}
            {!openStep && feedback}
          </div></div>
          {decisionStage && <ReviewActions
            approve={disputed ? editAction : { label: approveLabel,
              disabled: blocked || (!canChDecide && !canCooDecide), run: event => {
                if (canCooDecide && source === 'supabase') {
                  stepTrigger.current = event.currentTarget;
                  setReviewStep('billing');
                }
                else void run(() => finishReview(() => session.transition(canChDecide ? 'handoff' : 'approve')));
              } }}
            edit={!disputed && editAction}
            sendBack={{ label: returnLabel, disabled: blocked || (!canChDecide && !canCooDecide), run: event => {
              stepTrigger.current = event.currentTarget;
              setReason('');
              setAffectedEvent('');
              setReviewStep('return');
            } }} />}
          {!decisionStage && <ReviewActions approve={{ label: 'Zpět na výkazy', run: requestClose, disabled: state.busy || actionBusy }} />}
          <Dialog.Root open={Boolean(openStep)} onOpenChange={open => { if (!open) closeStep(); }}>
            <ApprovalStepDialogContent onBack={closeStep} busy={state.busy || actionBusy || confirmClose}
              overlayClassName={openStep === 'return' ? 'z-[100] report-return-overlay' : 'z-[100]'}
              className={openStep === 'return' ? 'z-[101] report-return-dialog' : 'z-[101] max-h-[85dvh] overflow-y-auto'}
              onCloseAutoFocus={event => {
                if (stepTrigger.current?.isConnected) {
                  event.preventDefault();
                  stepTrigger.current.focus({ preventScroll: true });
                }
              }}>
              {openStep === 'billing' && <DialogHeader><DialogTitle>Schválení výkazu</DialogTitle>
                <DialogDescription>Zkontrolujte částku před schválením.</DialogDescription></DialogHeader>}
              {openStep === 'return' && <ReturnReportForm
                title={singleReport ? 'Vrátit výkaz k opravě' : returnLabel} description="Doplň, co je potřeba opravit v evidenci hodin."
                label="Důvod vrácení" value={reason} onChange={setReason} extra={affectedEventField}
                onCancel={closeStep} busy={locked} disabled={blocked || !annotationsReady || (!canChDecide && !canCooDecide)}
                confirmLabel={singleReport ? 'Vrátit výkaz' : returnLabel}
                onSubmit={() => { void run(async () => {
                  await finishReview(() => session.transition('return', { note: reason.trim(), affectedEventId }));
                  if (alive.current && !session.getSnapshot().refreshError) setReviewStep(null);
                }); }} />}
              {openStep === 'billing' && canCooDecide && <BillingApprovalPreview timelogIds={frozen.map(t => t.supabaseId!)}
                onApprove={quote => finishReview(() => session.transition('approve', { billingQuoteId: quote.id }))} retryApproval={() => finishReview(session.retry)}
                onCancel={closeStep} onStale={requestReload} />}
              {feedback}
            </ApprovalStepDialogContent>
          </Dialog.Root>
        </> : editingRound ? <>
          <ManagerCorrectionShell role={role} event={reviewEvent || correctionEvent} contractor={data.contractor} timelog={singleChange ?? correctionReport}
            reviewScope={reviewingChanges && changedReports.length > 1 ? { label: 'Společná evidence', reports: changedReports } : undefined}
            reviewing={reviewingChanges} revised={disputed}
            travelOnly={reviewingChanges && changedReports.length > 0 && changedReports.every(report => isTravelOnlyCorrection(session.originalReport(report), report))}
            page={managerPage} busy={actionBusy || state.busy}
            primaryDisabled={locked || confirmClose || (!state.dirty && !travelDraft.incomplete) || (reviewingChanges && !annotationsReady)}
            onBack={requestClose} onPrimary={() => {
              if (reviewingChanges) {
                void run(() => finishReview(() => session.transition('correct', { note: reason, affectedEventId })));
              } else {
                if (travelDraft.incomplete) {
                  setSelectedCorrectionEvent(travelDraft.incomplete.eventId);
                  setSelectedCorrectionDate(travelDraft.incomplete.date);
                  setManagerPage('editor');
                  setActionError(INCOMPLETE_TIMELOG_TRAVEL_MESSAGE);
                  return;
                }
                for (const report of frozen) {
                  try { serializeShiftReports([report]); }
                  catch (error) {
                    setSelectedCorrectionEvent(report.eventSupabaseId!);
                    setManagerPage('editor');
                    setActionError(error instanceof Error ? error.message : 'Zkontrolujte údaje směny.');
                    return;
                  }
                }
                setManagerPage('editor');
                setReviewingChanges(true);
              }
            }}>
            {!reviewingChanges && managerPage === 'editor' && correctionEvents.length > 1 && <label className="block text-sm font-medium">
              Upravovaná směna
              <select className="mt-1 block w-full rounded-xl border border-[var(--nodu-border)] bg-transparent p-2" value={correctionEvent.supabaseId}
                disabled={locked || confirmClose} onChange={e => { setSelectedCorrectionEvent(e.target.value); setSelectedCorrectionDate(undefined); }}>
                {correctionEvents.map(event => <option key={event.supabaseId} value={event.supabaseId}>{event.name}</option>)}
              </select>
            </label>}
            <section aria-label={correctionEvent.name} hidden={reviewingChanges}>
              <TimelogEvidenceSection timelog={correctionReport} originalReport={session.originalReport(correctionReport)}
                event={correctionEvent} contractor={data.contractor} role={role} actorProfileId={actorProfileId}
                editorSessionKey={editorSessionKey} busy={locked || confirmClose || !session.isEditable(correctionReport)} showReviewNoteEditor={false}
                managerPage={managerPage} onManagerPageChange={setManagerPage} travelDraft={travelDraft}
                selectedDate={selectedCorrectionDate} onSelectedDateChange={setSelectedCorrectionDate} onChange={value => {
                  session.edit(value);
                  setActionError(null);
                }} />
            </section>
            {reviewingChanges && <>
              {changedReports.map(report => <section key={report.supabaseId}>
                {frozen.length > 1 && <h3 className="font-semibold">{correctionEvents.find(event => event.supabaseId === report.eventSupabaseId)?.name}</h3>}
                <CorrectionPreview before={session.originalReport(report)} after={report} event={correctionEvents.find(event => event.supabaseId === report.eventSupabaseId)}
                  rate={data.contractor.hasKnownRate === false ? undefined : data.contractor.rate} />
              </section>)}
            </>}
            {reviewingChanges && <>{reasonFields}<p className="correction-next">Po potvrzení Crew se výkaz vrátí {role === 'coo' ? 'ke schválení COO' : 'ke kontrole CH'}.</p></>}
            {feedback}
          </ManagerCorrectionShell>
          <Dialog.Root open={confirmClose} onOpenChange={setConfirmClose}>
            <ApprovalStepDialogContent onBack={() => setConfirmClose(false)} overlayClassName="z-[100]" className="z-[101]">
              <DialogHeader><DialogTitle>{state.canRetry || state.needsReload ? 'Zavřít evidenci?' : 'Zahodit úpravy?'}</DialogTitle>
                <DialogDescription>{state.canRetry ? 'Výsledek uložení ještě není potvrzený.' : state.needsReload
                  ? 'Pro další úpravy je potřeba znovu načíst evidenci.' : 'Vrátíte se na detail výkazu s původními údaji.'}</DialogDescription></DialogHeader>
              <DialogFooter><Button variant="outline" onClick={() => setConfirmClose(false)}>Pokračovat v úpravách</Button>
                {state.canRetry || state.needsReload ? <Button onClick={onClose}>Zavřít a ověřit později</Button>
                  : <Button onClick={() => {
                    session.discardCorrections();
                    travelDraft.reset();
                    setConfirmClose(false);
                    setEditingRoundId(null);
                    setActionError(null);
                  }}>Zahodit neuložené změny</Button>}
              </DialogFooter>
            </ApprovalStepDialogContent>
          </Dialog.Root>
        </> : null}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
