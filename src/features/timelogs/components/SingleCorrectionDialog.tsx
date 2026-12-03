import { useState, type ReactNode } from 'react';
import { INCOMPLETE_TIMELOG_TRAVEL_MESSAGE, useTimelogTravelDraft } from '../hooks/useTimelogTravelDraft';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '../../../components/ui/button';
import { Textarea } from '../../../components/ui/textarea';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import type { Contractor, Event, Role, Timelog } from '../../../types';
import TimelogEvidenceSection from '../../shift-workflows/TimelogEvidenceSection';
import { isTravelOnlyCorrection } from '../services/timelog-change-summary';
import { assertTimelogComplete } from '../services/timelog-validation';
import type { ManagerReportPage } from './ManagerReportFields';
import { ManagerCorrectionShell } from './ManagerCorrectionShell';
import { CorrectionPreview } from './TimelogCorrectionNotice';

type Props = {
  original: Timelog;
  draft: Timelog;
  event: Event;
  contractor: Contractor;
  role: Role;
  actorProfileId?: string | null;
  busy: boolean;
  dirty: boolean;
  onChange: (value: Timelog) => void;
  onClose: () => void;
  onSubmit: () => void;
  feedback?: ReactNode;
};

export function SingleCorrectionDialog({ original, draft, event, contractor, role, actorProfileId, busy, dirty,
  onChange, onClose, onSubmit, feedback }: Props) {
  const travelDraft = useTimelogTravelDraft();
  const [selectedDate, setSelectedDate] = useState<string>();
  const [page, setPage] = useState<ManagerReportPage>('editor');
  const [reviewing, setReviewing] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [reasonEdited, setReasonEdited] = useState(false);
  const reason = reasonEdited ? draft.reviewNote ?? '' : '';
  const [validationError, setValidationError] = useState('');
  const review = () => {
    if (travelDraft.incomplete) {
      setValidationError(INCOMPLETE_TIMELOG_TRAVEL_MESSAGE);
      setSelectedDate(travelDraft.incomplete.date);
      setPage('editor');
      return;
    }
    try {
      assertTimelogComplete(draft);
      setValidationError('');
      setReviewing(true);
    } catch (error) {
      setPage('editor');
      setValidationError(error instanceof Error ? error.message : 'Doplňte časy ve výkazu.');
    }
  };
  const back = () => {
    if (busy || discard) return;
    if (reviewing) setReviewing(false);
    else if (page !== 'editor') setPage('editor');
    else if (dirty || travelDraft.incomplete) setDiscard(true);
    else onClose();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !busy && !discard);
  return <Dialog.Root open onOpenChange={open => { if (!open) back(); }}>
    <Dialog.Portal>
      <Dialog.Content ref={swipe} data-approval-report className="report-screen" aria-describedby={undefined}
        aria-description={contractor.name} onOpenAutoFocus={e => e.preventDefault()} onEscapeKeyDown={e => { e.preventDefault(); back(); }}
        onCloseAutoFocus={e => {
          const trigger = document.querySelector<HTMLButtonElement>('[data-approval-report] [data-report-edit]');
          if (trigger) { e.preventDefault(); trigger.focus({ preventScroll: true }); }
        }}>
        <ManagerCorrectionShell role={role} event={event} contractor={contractor} timelog={draft} page={page}
          reviewing={reviewing} revised={Boolean(original.crewDisputedAt)} travelOnly={reviewing && isTravelOnlyCorrection(original, draft)} busy={busy} onBack={back} onPrimary={reviewing ? onSubmit : review}
          primaryDisabled={reviewing && !reason.trim()}>
          {feedback}
          {validationError && (validationError !== INCOMPLETE_TIMELOG_TRAVEL_MESSAGE || travelDraft.incomplete) && <p role="alert" tabIndex={-1} className="rounded-xl bg-[var(--nodu-error-bg)] p-3 text-sm text-[var(--nodu-error-text)]"
            ref={node => node?.focus()}>{validationError}</p>}
          <div hidden={reviewing}>
            <TimelogEvidenceSection timelog={draft} originalReport={original} event={event} contractor={contractor} role={role}
              actorProfileId={actorProfileId} editorSessionKey={String(original.supabaseId ?? original.id)} busy={busy}
              readOnly={false} travelDraft={travelDraft} selectedDate={selectedDate} onSelectedDateChange={setSelectedDate} managerPage={page} onManagerPageChange={setPage} showReviewNoteEditor={false} onChange={value => { setValidationError(''); onChange(value); }} />
          </div>
          {reviewing && <CorrectionPreview before={original} after={draft} event={event} rate={contractor.hasKnownRate === false ? undefined : contractor.rate} />}
          {reviewing && <label className="correction-reason correction-manager-reason">
            <span>Důvod změn pro Crew<small>Povinné</small></span>
            <Textarea required aria-label="Poznámka pro Crew" value={reason} disabled={busy}
              onChange={e => { setReasonEdited(true); onChange({ ...draft, reviewNote: e.target.value }); }} />
          </label>}
          {reviewing && <p className="correction-next">Po potvrzení Crew se výkaz vrátí {role === 'coo' ? 'ke schválení COO' : 'ke kontrole CH'}.</p>}
        </ManagerCorrectionShell>
        <AlertDialog.Root open={discard} onOpenChange={setDiscard}>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="fixed inset-0 z-[94] bg-black/35" />
            <AlertDialog.Content className="correction-discard">
              <AlertDialog.Title>Zahodit neuložené změny?</AlertDialog.Title>
              <AlertDialog.Description>Vrátíte se k původnímu výkazu.</AlertDialog.Description>
              <div><AlertDialog.Cancel asChild><Button variant="outline">Pokračovat v úpravách</Button></AlertDialog.Cancel>
                <AlertDialog.Action asChild><Button onClick={onClose}>Zahodit změny</Button></AlertDialog.Action></div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
