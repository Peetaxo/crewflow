import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event, Timelog } from '../types';
import MyShiftsView from './MyShiftsView';
import TimelogsView from './TimelogsView';

const data = vi.hoisted(() => ({ events: [] as Event[], timelogs: [] as Timelog[], mobile: true }));
vi.mock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'crew-1', profile: { firstName: 'Petr' } }) }));
vi.mock('../context/useAppContext', () => ({ useAppContext: () => {
  const [timelogFilter, setTimelogFilter] = useState('all');
  return { role: 'crew', darkMode: false, searchQuery: '', timelogFilter, setTimelogFilter,
    setCurrentTab: vi.fn(), setEditingTimelog: vi.fn(), setEventTab: vi.fn(), setSelectedEventId: vi.fn(), setSettingsSection: vi.fn() };
} }));
vi.mock('../hooks/use-mobile', () => ({ useIsMobile: () => data.mobile }));
vi.mock('../features/events/queries/useEventsQuery', () => ({ useEventsQuery: () => ({ data: data.events }) }));
vi.mock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: data.timelogs }) }));
vi.mock('../features/crew/services/crew.service', () => ({ getContractors: () => [], subscribeToCrewChanges: () => () => undefined }));
vi.mock('../features/projects/services/projects.service', () => ({ getProjects: () => [], subscribeToProjectChanges: () => () => undefined }));
vi.mock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors: [], events: data.events }) }));
vi.mock('../features/timelogs/hooks/useTimelogApprovalActions', () => ({ useTimelogApprovalActions: () => ({ dialog: null, execute: vi.fn(), isPending: false }) }));
vi.mock('../features/shift-workflows/useSharedApprovals', () => ({ useSharedApprovals: () => ({
  inboxFor: () => ({ count: 0, legacy: [], rounds: [] }),
  cards: () => null, groupsFor: () => ({ rounds: [] }), legacyOnly: (reports: Timelog[]) => reports, reviewSelection: () => false,
}) }));
vi.mock('recharts', async (importOriginal) => ({ ...await importOriginal<typeof import('recharts')>(), ResponsiveContainer: () => null }));

const report = (id: number, date: string, status: Timelog['status']): Timelog => ({
  id, eid: id, contractorProfileId: 'crew-1', status, days: [{ d: date, f: '09:00', t: '13:00', type: 'provoz' }], km: 0, note: '',
});

describe('Crew overview and reports consistency', () => {
  beforeEach(() => {
    data.timelogs = [
      report(1, '2026-06-10', 'pending_ch'), report(2, '2026-08-01', 'pending_ch'), report(3, '2026-08-15', 'pending_ch'),
      report(4, '2026-06-01', 'approved'), report(5, '2026-07-01', 'invoiced'),
      report(6, '2026-07-02', 'paid'), report(7, '2026-07-03', 'approved'), report(8, '2026-06-26', 'draft'),
      { ...report(9, '2026-09-01', 'pending_ch'), contractorProfileId: 'other-crew' },
    ];
    data.events = data.timelogs.map(t => ({ id: t.eid, name: `Akce ${t.id}`, job: `JOB${t.id}`, startDate: t.days[0].d,
      endDate: t.days[0].d, city: 'Praha', needed: 1, filled: 1, status: 'past', client: 'Klient' }));
  });
  afterEach(cleanup);

  it('defaults to the same all-period report scope as the overview on desktop', () => {
    data.mobile = false;
    const overview = render(<MyShiftsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Všechny moje výkazy' }));
    const summary = screen.getByRole('region', { name: 'Výkazy' });
    expect(within(summary).getByText('Všechna období · počty výkazů')).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: 'Ve zpracování3' })).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: 'Schválené, fakturované a zaplacené4' })).toBeInTheDocument();
    overview.unmount();

    render(<TimelogsView scope="mine" />);
    expect(screen.getByRole('button', { name: 'Všechna období', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Čeká na kontrolu 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schváleno 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fakturováno 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zaplaceno 1' })).toBeInTheDocument();
    expect(screen.queryByText('Akce 9')).not.toBeInTheDocument();
  });

  it('applies a month only when selected and restores all months on desktop', () => {
    data.mobile = false;
    render(<TimelogsView scope="mine" />);
    fireEvent.click(screen.getByRole('button', { name: 'Po měsících' }));
    expect(screen.getByText('srpen 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Čeká na kontrolu 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schváleno 0' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Předchozí měsíc výkazů' }));
    expect(screen.getByText('červenec 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schváleno 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Všechna období' }));
    expect(screen.getByRole('button', { name: 'Čeká na kontrolu 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schváleno 2' })).toBeInTheDocument();
  });

  it('opens the latest month of the current Crew member and browses earlier months', () => {
    data.mobile = true;
    render(<TimelogsView scope="mine" />);
    expect(screen.getByText('Srpen 2026')).toBeInTheDocument();
    expect(screen.getByText('2 výkazy')).toBeInTheDocument();
    expect(screen.getByText('Akce 2')).toBeInTheDocument();
    expect(screen.queryByText('Akce 9')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Všechna období' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Předchozí měsíc výkazů' }));
    expect(screen.getByText('Červenec 2026')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Stav výkazů' }), { target: { value: 'approved' } });
    expect(screen.getByText('1 výkaz')).toBeInTheDocument();
    expect(screen.getByText('Akce 7')).toBeInTheDocument();
    expect(screen.queryByText('Akce 5')).not.toBeInTheDocument();
  });

  it('shows approved, invoiced, and paid reports together in the explicitly labeled category', async () => {
    render(<MyShiftsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Všechny moje výkazy' }));
    const summary = within(screen.getByRole('region', { name: 'Výkazy' }));
    fireEvent.click(summary.getByRole('button', { name: 'Schválené, fakturované a zaplacené4' }));
    expect(await summary.findByText('Akce 4')).toBeInTheDocument();
    expect(summary.getByText('Akce 5')).toBeInTheDocument();
    expect(summary.getByText('Akce 6')).toBeInTheDocument();
    expect(summary.queryByText('Akce 8')).not.toBeInTheDocument();
  });

  it('uses the loaded report month when reports arrive after the first render', () => {
    data.mobile = false;
    const loaded = data.timelogs;
    data.timelogs = [];
    const view = render(<TimelogsView scope="mine" />);
    data.timelogs = loaded;
    view.rerender(<TimelogsView scope="mine" />);
    fireEvent.click(screen.getByRole('button', { name: 'Po měsících' }));
    expect(screen.getByText('srpen 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Čeká na kontrolu 2' })).toBeInTheDocument();
  });
});
