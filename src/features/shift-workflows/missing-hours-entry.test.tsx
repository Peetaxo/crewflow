import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { getLocalAppState, updateLocalAppState } from '../../lib/app-data';
import type { Contractor, Event, Timelog } from '../../types';
import { useOpenMissingHours } from '../timelogs/hooks/useOpenMissingHours';
import { readLocalShiftWorkflows } from './shift-workflows.local';
import SharedTimelogEntry from './SharedTimelogEntry';

const actor = vi.hoisted(() => ({ role: 'crew' as const, source: 'local' as const,
  profileId: '00000000-0000-4000-8000-000000000003', userId: '00000000-0000-4000-8000-000000000004' }));
const event = { id: 33, job: 'NOV', name: 'Jedna akce', startDate: '2026-10-28', endDate: '2026-10-29', scheduleVersion: 2 } as Event;
const date = event.endDate;
let editor: { editingTimelog: Timelog | null; editingTimelogDate?: string; setEditingTimelog: (report: Timelog | null, date?: string) => void };

vi.mock('../../lib/app-config', async importOriginal => ({
  ...await importOriginal<typeof import('../../lib/app-config')>(), appDataSource: 'local', isLocalDataEnabled: true,
}));
vi.mock('../../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: actor.profileId }) }));
vi.mock('../../context/useAppContext', () => ({ useAppContext: () => ({ ...editor, role: actor.role, currentTab: 'my-shifts' }) }));
vi.mock('./useShiftWorkflows', () => ({ useShiftWorkflows: () => ({
  scope: actor, ready: true, scopeKey: actor.profileId, reload: async () => readLocalShiftWorkflows(actor),
}) }));

function Overview() {
  const [target, setTarget] = useState<{ report: Timelog | null; date?: string }>({ report: null });
  editor = { editingTimelog: target.report, editingTimelogDate: target.date,
    setEditingTimelog: (report, date) => setTarget({ report, date }) };
  const open = useOpenMissingHours();
  return <><button onClick={() => open({ event, date })}>Doplnit hodiny</button><SharedTimelogEntry legacy={<p>Starší výkaz</p>} /></>;
}

it('records and submits an assigned event with no report through the local store and real approval workflow', async () => {
  const previous = getLocalAppState();
  updateLocalAppState(state => ({ ...state, events: [event], contractors: [
    { profileId: actor.profileId, userId: actor.userId, name: 'Člen crew', rate: 200 } as Contractor,
  ], timelogs: [], eventCrewAssignments: [{ eventId: event.id, contractorProfileId: actor.profileId, name: 'Člen crew' }] }));
  try {
    render(<Overview />);
    fireEvent.click(screen.getByRole('button', { name: 'Doplnit hodiny' }));
    expect(await screen.findByLabelText('Od')).toHaveValue('');
    expect(getLocalAppState().timelogs).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '09:00' } });
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '14:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    expect(await screen.findByRole('dialog', { name: 'Souhrn výkazu' })).toHaveTextContent('09:00–14:00');
    expect(getLocalAppState().timelogs).toMatchObject([{ status: 'draft', days: [{ d: date, f: '09:00', t: '14:00' }] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke schválení' }));
    await waitFor(() => expect(getLocalAppState().timelogs).toMatchObject([{ status: 'pending_ch' }]));
    expect(readLocalShiftWorkflows(actor).rounds).toHaveLength(1);
  } finally {
    updateLocalAppState(() => previous);
  }
});
