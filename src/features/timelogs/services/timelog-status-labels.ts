import type { Timelog, TimelogStatus } from '../../../types';

export interface TimelogStatusLabelOptions {
  isCrewOwner?: boolean;
}

export const getTimelogStatusLabel = (
  status: TimelogStatus,
  options: TimelogStatusLabelOptions = {},
): string => {
  switch (status) {
    case 'draft':
      return 'Koncept';
    case 'pending_crew_confirmation':
      return options.isCrewOwner ? 'Čeká na tvoje potvrzení' : 'Čeká na souhlas Crew';
    case 'pending_ch':
      return 'Čeká na kontrolu';
    case 'pending_coo':
      return 'Čeká na schválení';
    case 'approved':
    case 'invoiced':
      return 'Schváleno';
    case 'paid':
      return 'Zaplaceno';
    case 'rejected':
      return 'Vráceno k opravě';
  }
};

export function returnRoleAfterTransition(before: Pick<Timelog, 'status' | 'returnedByRole'>, next: TimelogStatus): Timelog['returnedByRole'] {
  if (next !== 'rejected') return null;
  if (before.status === 'rejected') return before.returnedByRole ?? null;
  if (before.status === 'pending_ch') return 'crewhead';
  if (before.status === 'pending_coo') return 'coo';
  return null;
}

export function getTimelogReturnReasonLabel(role: Timelog['returnedByRole']) {
  if (role === 'coo') return 'Důvod od COO';
  if (role === 'crewhead') return 'Důvod od CH';
  return 'Důvod vrácení';
}
