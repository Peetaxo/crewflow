import { useCallback } from 'react';
import { useAuth } from '../../../app/providers/useAuth';
import { useAppContext } from '../../../context/useAppContext';
import type { Event, Timelog } from '../../../types';

export function useOpenMissingHours() {
  const { currentProfileId } = useAuth();
  const { role, setEditingTimelog } = useAppContext();

  return useCallback(({ event, date, report }: { event: Event; date: string; report?: Timelog }) => {
    if (role !== 'crew' || !currentProfileId || (report && report.contractorProfileId !== currentProfileId)) return;
    // The global editor resolves this temporary anchor against the latest assignment and reports.
    setEditingTimelog(report ?? {
      id: -1, eid: event.id, eventSupabaseId: event.supabaseId,
      contractorProfileId: currentProfileId, status: 'draft', km: 0, note: '', days: [],
    }, date);
  }, [currentProfileId, role, setEditingTimelog]);
}
