import * as Dialog from '@radix-ui/react-dialog';
import { INCOMPLETE_TIMELOG_TRAVEL_MESSAGE, useTimelogTravelDraft } from '../hooks/useTimelogTravelDraft';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Contractor, Event, Timelog } from '../../../types';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import { createTimelog } from '../services/timelogs.service';
import { resolveTimelogDayDefaults } from '../services/timelog-day-ui';
import { getTimelogValidationError } from '../services/timelog-validation';
import { CrewEvidenceShell } from './CrewEvidenceShell';
import { ManagerReportFields, type ManagerReportPage } from './ManagerReportFields';

interface Props {
  opened: Timelog;
  event: Event;
  contractor: Contractor;
  date: string;
  onClose: () => void;
  onReload: () => void;
  onReview: (report: Timelog) => void;
}

/** An assigned, unlinked event can predate automatic report creation. */
export function NewCrewEvidenceDialog({ opened, event, contractor, date, onClose, onReload, onReview }: Props) {
  const [draft, setDraft] = useState<Timelog>(() => ({
    ...opened, days: [{ ...resolveTimelogDayDefaults(date, event), f: '', t: '' }],
  }));
  const travelDraft = useTimelogTravelDraft();
  const [selectedDate, setSelectedDate] = useState(date);
  const [page, setPage] = useState<ManagerReportPage>('editor');
  const [error, setError] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const alive = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const canDiscard = () => !(dirty || travelDraft.incomplete) || window.confirm('Zahodit neuložené změny ve výkazu?');
  const back = () => {
    if (saving.current) return;
    if (page !== 'editor') setPage('editor');
    else if (canDiscard()) onClose();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !busy);
  const save = async (review: boolean) => {
    if (saving.current) return;
    if (travelDraft.incomplete) {
      setError(INCOMPLETE_TIMELOG_TRAVEL_MESSAGE);
      setSelectedDate(travelDraft.incomplete.date);
      setPage('editor');
      return;
    }
    if (review) {
      const validation = getTimelogValidationError(draft);
      if (validation) {
        setError(validation.message);
        setSelectedDate(validation.date ?? date);
        setPage('editor');
        return;
      }
    }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const { id: _temporaryId, ...newReport } = draft;
      const saved = await createTimelog(newReport, { requireMissingAssignmentReport: true });
      if (alive.current) {
        if (review) onReview(saved);
        else onClose();
      }
    } catch (cause) {
      if (alive.current) {
        setError(cause instanceof Error ? cause.message : 'Výkaz se nepodařilo uložit.');
        setSaveFailed(true);
      }
    } finally {
      saving.current = false;
      if (alive.current) setBusy(false);
    }
  };

  return <Dialog.Root open onOpenChange={open => { if (!open) back(); }}><Dialog.Portal>
    <Dialog.Content data-approval-report className="report-screen crew-evidence-screen" ref={swipe} aria-describedby={undefined}
      onOpenAutoFocus={event => event.preventDefault()} onEscapeKeyDown={event => { event.preventDefault(); back(); }}>
      <CrewEvidenceShell event={event} reports={[draft]} page={page} reviewing={false} onBack={back} busy={busy}
        onPrimary={() => { void save(true); }} secondaryActions={
          <button type="button" disabled={busy} onClick={() => { void save(false); }}>Uložit výkaz</button>
        }>
        {error && (error !== INCOMPLETE_TIMELOG_TRAVEL_MESSAGE || travelDraft.incomplete) && <p role="alert">{error}</p>}
        {saveFailed && <button type="button" disabled={busy} onClick={() => { if (canDiscard()) onReload(); }}>Znovu načíst evidenci</button>}
        <ManagerReportFields crew travelDraft={travelDraft} event={event} contractor={contractor} timelog={draft} busy={busy} managerPage={page}
          onManagerPageChange={setPage} selectedDate={selectedDate} onSelectedDateChange={setSelectedDate}
          onChange={next => { setError(''); setDraft(next); setDirty(true); }} />
      </CrewEvidenceShell>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
