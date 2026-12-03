import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event, Role, Timelog } from '../../types';
import TimelogEditModal from './TimelogEditModal';

const state = vi.hoisted(() => ({
  mobile: false, role: 'crew' as Role, timelog: null as Timelog | null,
  event: { id: 1, job: 'JOB-1', name: 'Konference', startDate: '2026-07-13', endDate: '2026-07-13', mealAllowanceEnabled: true } as Event,
  save: vi.fn(async (report: Timelog) => report), close: vi.fn(), navigate: vi.fn(),
}));
vi.mock('../../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'actor' }) }));
vi.mock('../../features/shift-workflows/SharedTimelogEntry', () => ({ default: ({ legacy }: { legacy: React.ReactNode }) => <>{legacy}</> }));
vi.mock('../../hooks/use-mobile', () => ({ useIsMobile: () => state.mobile }));
vi.mock('../../context/useAppContext', () => ({
  useAppContext: () => ({ editingTimelog: state.timelog, setEditingTimelog: state.close, role: state.role, setCurrentTab: state.navigate }),
}));
vi.mock('../../features/timelogs/services/timelogs.service', () => ({
  getTimelogDependencies: () => ({
    contractors: [{ profileId: 'worker', name: 'Petr Heitzer', rate: 300 }], events: [state.event],
  }),
  saveTimelog: state.save,
}));

describe('individual evidence from the global editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.mobile = false;
    state.role = 'crew';
    state.timelog = { id: 1, eid: 1, contractorProfileId: 'worker', days: [{ d: '2026-07-13', f: '08:00', t: '17:00', type: 'instal' }], km: 0, note: '', status: 'draft' };
  });

  it.each([false, true])('opens the same full-screen Crew flow on mobile=%s', async mobile => {
    state.mobile = mobile;
    render(<TimelogEditModal />);
    expect(screen.getByRole('dialog', { name: 'Evidence hodin' })).toHaveClass('report-screen');
    expect(screen.queryByRole('button', { name: 'Vybrat den' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Další den' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    expect(screen.getByRole('dialog', { name: 'Souhrn výkazu' })).toHaveTextContent('08:00–18:00');
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke schválení' }));
    await waitFor(() => expect(state.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending_ch' })));
    expect(await screen.findByText('Výkaz odeslán ke kontrole')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Odeslat ke schválení' })).toBeNull();
    fireEvent.click(screen.getByText('Zpět na výkazy', { selector: 'button' }));
    expect(state.close).toHaveBeenLastCalledWith(null);
    expect(state.navigate).toHaveBeenCalledWith('my-timelogs');
  });

  it.each([false, true])('keeps manager correction on mobile=%s', mobile => {
    state.mobile = mobile;
    state.role = 'crewhead';
    state.timelog!.status = 'pending_ch';
    render(<TimelogEditModal />);
    expect(screen.getByRole('dialog', { name: 'Upravit výkaz' })).toHaveTextContent('Petr Heitzer');
    expect(screen.getByRole('button', { name: 'Zkontrolovat úpravy' })).toBeVisible();
  });
});
