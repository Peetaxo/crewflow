import { useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import type { Contractor, Event, Timelog } from '../../../types';
import { canSubmitTimelog } from '../services/timelog-permissions';
import { getTimelogValidationError } from '../services/timelog-validation';
import { CrewEvidenceShell } from './CrewEvidenceShell';
import { ManagerReportFields, type ManagerReportPage } from './ManagerReportFields';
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
  onChange: (next: Timelog) => void;
  onSave: () => void;
  onSubmit: () => Promise<boolean>;
  onDispute: (reason: string) => void;
}

export function SingleCrewEvidenceDialog({ draft, event, contractor, busy, status, readOnly, fromMyReports, initialDate, feedback,
  onClose, onChange, onSave, onSubmit, onDispute }: Props) {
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
  const review = () => {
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
  const back = () => {
    if (busy) return;
    if (disputing) setDisputing(false);
    else if (reviewing && !initialSummary) setReviewing(false);
    else if (reviewing) onClose();
    else if (page !== 'editor') setPage('editor');
    else if (editingFromSummary) review();
    else onClose();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !busy);

  const submit = async () => {
    if (initialSummary && proposal && getTimelogValidationError(draft)) { review(); return; }
    if (!await onSubmit()) setReviewing(false);
  };
  const primary = disputing ? () => onDispute(reason) : reviewing ? submit : review;
  const primaryLabel = disputing ? 'Odeslat nesouhlas'
    : reviewing && proposal ? 'Potvrdit a odeslat'
    : reviewing && draft.status === 'rejected' ? 'Odeslat znovu ke schválení' : undefined;
  return <Dialog.Root open onOpenChange={open => { if (!open) back(); }}>
    <Dialog.Portal>
      <Dialog.Content ref={swipe} data-approval-report className="report-screen" aria-describedby={undefined}
        onOpenAutoFocus={e => e.preventDefault()} onEscapeKeyDown={e => { e.preventDefault(); back(); }}>
        <CrewEvidenceShell event={event} reports={[draft]} page={page} reviewing={reviewing}
          backLabel={disputing ? 'Zpět na úpravy' : initialSummary && reviewing ? 'Zavřít výkaz' : editingFromSummary && page === 'editor' ? 'Zpět na souhrn výkazu' : undefined}
          onBack={back} busy={busy} onPrimary={!readOnly && canSubmitTimelog(draft, 'crew') ? primary : undefined}
          primaryLabel={primaryLabel} primaryDisabled={disputing && !reason.trim()} status={status}
          secondaryActions={!readOnly && (!reviewing || initialSummary && proposal) && <>
            {!disputing && !reviewing && <button type="button" disabled={busy} onClick={onSave}>Uložit výkaz</button>}
            {proposal && <button type="button" disabled={busy} onClick={() => setDisputing(!disputing)}>
              {disputing ? 'Zrušit nesouhlas' : 'Nesouhlasím se změnou'}
            </button>}
          </>}>
          {feedback}
          {validation && <p role="alert" tabIndex={-1} ref={node => node?.focus()} className="rounded-xl bg-[var(--nodu-error-bg)] p-3 text-sm text-[var(--nodu-error-text)]">{validation}</p>}
          <CrewReportNotice report={draft} />
          <TimelogCorrectionNotice report={draft} />
          {disputing ? <label className="correction-reason">Důvod nesouhlasu
            <textarea autoFocus disabled={busy} value={reason} onChange={e => setReason(e.target.value)} />
          </label> : reviewing || readOnly ? <>
            <ManagerReportSummary report={draft} event={event} rate={contractor.hasKnownRate === false ? undefined : contractor.rate}
              showNote onEditDay={readOnly || busy ? undefined : next => { setEditingFromSummary(true); editDay(next); }} />
            {reviewing && !readOnly && <p className="correction-next">Ke schválení odesíláte veškerou svou práci na této akci.</p>}
          </> : <ManagerReportFields crew timelog={draft} event={event} contractor={contractor} busy={busy}
            managerPage={page} onManagerPageChange={setPage} selectedDate={date} onSelectedDateChange={setDate}
            onChange={next => { setValidation(''); onChange(next); }} />}
        </CrewEvidenceShell>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
