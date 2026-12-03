import { useState, type ReactNode } from 'react';
import { INCOMPLETE_TIMELOG_TRAVEL_MESSAGE, useTimelogTravelDraft } from '../hooks/useTimelogTravelDraft';
import * as Dialog from '@radix-ui/react-dialog';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import type { Contractor, Event, Timelog } from '../../../types';
import { canSubmitTimelog } from '../services/timelog-permissions';
import { getTimelogValidationError } from '../services/timelog-validation';
import { CrewCorrectionReview } from './CrewCorrectionReview';
import { CrewEvidenceShell } from './CrewEvidenceShell';
import { ManagerReportFields, type ManagerReportPage } from './ManagerReportFields';
import { SubmittedCrewReport } from './SubmittedCrewReport';
import { CrewReportReview } from './CrewReportReview';
import { ManagerReportSummary } from './ManagerReportSummary';
import { CrewReportNotice, TimelogCorrectionNotice } from './TimelogCorrectionNotice';

interface Props {
  draft: Timelog;
  event: Event;
  contractor: Contractor;
  busy: boolean;
  status?: ReactNode;
  readOnly: boolean;
  fromMyReports?: boolean;
  initialDate?: string;
  feedback?: ReactNode;
  onClose: () => void;
  onBackToReports?: () => void;
  onChange: (next: Timelog) => void;
  onSave: () => void;
  onSubmit: () => Promise<boolean>;
  onDispute: (reason: string) => void;
}

export function SingleCrewEvidenceDialog({ draft, event, contractor, busy, status, readOnly, fromMyReports, initialDate, feedback,
  onClose, onBackToReports = onClose, onChange, onSave, onSubmit, onDispute }: Props) {
  const travelDraft = useTimelogTravelDraft();
  const [page, setPage] = useState<ManagerReportPage>('editor');
  const [date, setDate] = useState(initialDate);
  const proposal = draft.status === 'pending_crew_confirmation';
  const initialSummary = Boolean(fromMyReports && (readOnly || proposal));
  const [reviewing, setReviewing] = useState(initialSummary);
  const [editingFromSummary, setEditingFromSummary] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const [validation, setValidation] = useState('');

  const editDay = (next: string) => {
    setDate(next);
    setReviewing(false);
    setPage('editor');
  };
  const validateTravel = () => {
    if (!travelDraft.incomplete) return true;
    setValidation(INCOMPLETE_TIMELOG_TRAVEL_MESSAGE);
    editDay(travelDraft.incomplete.date);
    return false;
  };
  const review = () => {
    if (!validateTravel()) return;
    const error = getTimelogValidationError(draft);
    if (error) {
      setValidation(error.message);
      if (error.date) editDay(error.date);
      else setPage('editor');
      return;
    }
    setValidation('');
    setPage('editor');
    setReviewing(true);
    setEditingFromSummary(false);
  };
  const submitted = readOnly && ['pending_ch', 'pending_coo'].includes(draft.status);
  const back = () => {
    if (busy) return;
    if (submitted) { onBackToReports(); return; }
    if (disputing) setDisputing(false);
    else if (proposal) onClose();
    else if (reviewing && !initialSummary) setReviewing(false);
    else if (reviewing) onClose();
    else if (page !== 'editor') setPage('editor');
    else if (editingFromSummary) review();
    else if (!travelDraft.incomplete || window.confirm('Zahodit rozepsanou jízdu?')) onClose();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !busy);

  const submit = async () => { if (!await onSubmit()) setReviewing(false); };
  const primary = reviewing ? submit : review;
  const primaryLabel = reviewing && draft.status === 'rejected' ? 'Odeslat znovu ke schválení' : undefined;
  return <Dialog.Root open onOpenChange={open => { if (!open) back(); }}>
    <Dialog.Portal>
      <Dialog.Content ref={swipe} data-approval-report className="report-screen crew-evidence-screen" aria-describedby={undefined}
        onOpenAutoFocus={e => e.preventDefault()} onEscapeKeyDown={e => { e.preventDefault(); back(); }}>
        {proposal ? <CrewCorrectionReview parts={[{ report: draft, event }]} contractor={contractor} disputing={disputing}
          onDisputing={setDisputing} reason={reason} onReason={setReason} busy={busy} onBack={back}
          onDispute={() => onDispute(reason.trim())} onConfirm={readOnly ? undefined : submit}>{feedback}</CrewCorrectionReview>
          : submitted ? <SubmittedCrewReport parts={[{ report: draft, event, rate: contractor.hasKnownRate === false ? undefined : contractor.rate }]}
          onClose={onBackToReports} busy={busy}>{feedback}</SubmittedCrewReport> : <CrewEvidenceShell event={event} reports={[draft]} page={page} reviewing={reviewing}
          backLabel={initialSummary && reviewing ? 'Zavřít výkaz' : editingFromSummary && page === 'editor' ? 'Zpět na souhrn výkazu' : undefined}
          onBack={back} busy={busy} onPrimary={!readOnly && canSubmitTimelog(draft, 'crew') ? primary : undefined}
          primaryLabel={primaryLabel} status={status}
          secondaryActions={!readOnly && !reviewing && <button type="button" disabled={busy} onClick={() => { if (validateTravel()) onSave(); }}>Uložit výkaz</button>}>
          {feedback}
          {validation && (validation !== INCOMPLETE_TIMELOG_TRAVEL_MESSAGE || travelDraft.incomplete) && <p role="alert" tabIndex={-1} ref={node => node?.focus()} className="rounded-xl bg-[var(--nodu-error-bg)] p-3 text-sm text-[var(--nodu-error-text)]">{validation}</p>}
          <CrewReportNotice report={draft} />
          <TimelogCorrectionNotice report={draft} />
          {reviewing || readOnly ? <>
            {readOnly ? <ManagerReportSummary report={draft} event={event} rate={contractor.hasKnownRate === false ? undefined : contractor.rate} showNote />
              : <CrewReportReview report={draft} event={event} rate={contractor.hasKnownRate === false ? undefined : contractor.rate}
                disabled={busy} onChange={onChange} onEditDay={next => { setEditingFromSummary(true); editDay(next); }} />}
            {reviewing && !readOnly && <p className="correction-next">Ke schválení odesíláte veškerou svou práci na této akci.</p>}
          </> : <ManagerReportFields crew travelDraft={travelDraft} timelog={draft} event={event} contractor={contractor} busy={busy}
            managerPage={page} onManagerPageChange={setPage} selectedDate={date} onSelectedDateChange={setDate}
            onChange={next => { setValidation(''); onChange(next); }} />}
        </CrewEvidenceShell>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
