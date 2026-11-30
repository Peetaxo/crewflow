vi.mock('../../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'test-actor' }) }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event, Role, Timelog } from '../../types';
import MobileTimelogEditModal from './MobileTimelogEditModal';
import { assertTimelogComplete } from '../../features/timelogs/services/timelog-validation';
import { toast } from 'sonner';

const testState = vi.hoisted(() => ({
  editingTimelog: null as Timelog | (Omit<Timelog, 'eid'> & { eid: string }) | null,
  cloneDependencies: false,
  role: 'crew' as Role,
}));

const testMocks = vi.hoisted(() => ({
  setEditingTimelog: vi.fn(),
  setCurrentTab: vi.fn(),
  setSelectedContractorProfileId: vi.fn(),
  saveTimelog: vi.fn().mockResolvedValue(undefined),
  reloadTimelogForEditor: vi.fn(),
}));

const testData = vi.hoisted(() => ({
  extraEvents: [] as Event[],
  event: {
    id: 1,
    name: 'TEST',
    job: 'JOB-1',
    startDate: '2026-07-13',
    endDate: '2026-07-15',
    startTime: '08:00',
    endTime: '17:00',
    city: 'Praha',
    needed: 2,
    filled: 1,
    status: 'upcoming',
    client: 'NEXTLEVEL',
    mealAllowanceEnabled: true,
    showDayTypes: true,
    dayTypes: {
      '2026-07-13': 'instal',
      '2026-07-14': 'provoz',
      '2026-07-15': 'deinstal',
    },
    phaseTimes: {
      pripravy: { from: '06:00', to: '08:00' },
      instal: { from: '08:00', to: '17:00' },
      provoz: { from: '09:00', to: '18:00' },
      deinstal: { from: '10:00', to: '15:00' },
    },
  } as Event,
}));

vi.mock('../../context/useAppContext', () => ({
  useAppContext: () => ({
    editingTimelog: testState.editingTimelog,
    setEditingTimelog: testMocks.setEditingTimelog,
    setCurrentTab: testMocks.setCurrentTab,
    setSelectedContractorProfileId: testMocks.setSelectedContractorProfileId,
    role: testState.role,
  }),
}));

vi.mock('../../features/timelogs/services/timelogs.service', () => ({
  getTimelogDependencies: () => {
    const event = testState.cloneDependencies
      ? JSON.parse(JSON.stringify(testData.event)) as Event
      : testData.event;

    return {
      contractors: [
        {
          id: 1,
          profileId: 'profile-1',
          name: 'Petr Heitzer',
          ii: 'PH',
          bg: '#E0E7FF',
          fg: '#4338CA',
          rate: 300,
        },
      ],
      events: [...testData.extraEvents, event],
    };
  },
  saveTimelog: testMocks.saveTimelog,
  reloadTimelogForEditor: testMocks.reloadTimelogForEditor,
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
  },
}));

const selectTime = (label: 'Od' | 'Do', time: string) => {
  const [hour, minute] = time.split(':');
  const timeField = screen.getByRole('group', { name: label });
  fireEvent.click(within(timeField).getByRole('button', { name: new RegExp(`Otevřít výběr času ${label}`) }));

  const timeWheel = screen.getByRole('group', { name: `Výběr času ${label}` });
  fireEvent.click(within(timeWheel).getByRole('button', { name: `${label} hodina ${hour}` }));
  fireEvent.click(within(timeWheel).getByRole('button', { name: `${label} minuta ${minute}` }));
};

const syncEditingTimelogUpdates = () => {
  testMocks.setEditingTimelog.mockImplementation((nextTimelog: Timelog | null) => {
    testState.editingTimelog = nextTimelog;
  });
};

describe('MobileTimelogEditModal', () => {
  it('keeps the original reviewed version and typed draft when the same report is refreshed in the background', async () => {
    vi.useFakeTimers();
    testState.editingTimelog = { ...testState.editingTimelog!, supabaseId: 'report-1', updatedAt: 'v1' };
    const view = render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'My unsaved draft' } });

    testState.editingTimelog = { ...testState.editingTimelog!, note: 'Another writer', updatedAt: 'v2' };
    view.rerender(<MobileTimelogEditModal />);
    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('My unsaved draft');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({ note: 'My unsaved draft', updatedAt: 'v1' }));
  });

  it('preserves typed content after a conflict until the user explicitly reloads the current version', async () => {
    vi.useFakeTimers();
    syncEditingTimelogUpdates();
    testState.editingTimelog = { ...testState.editingTimelog!, supabaseId: 'report-1', updatedAt: 'v1' };
    const current = { ...testState.editingTimelog, note: 'Another writer', km: 18, updatedAt: 'v2' };
    testMocks.saveTimelog.mockRejectedValueOnce(new Error('Výkaz se mezitím změnil.'));
    testMocks.reloadTimelogForEditor
      .mockRejectedValueOnce(new Error('Výkaz se během načítání změnil. Načtěte aktuální verzi znovu.'))
      .mockResolvedValueOnce(current);
    render(<MobileTimelogEditModal />);

    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'My unsaved draft' } });
    fireEvent.change(screen.getByLabelText('Cestovné celkem (km)'), { target: { value: '42' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByLabelText('Cestovné celkem (km)')).toHaveValue(42);
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se mezitím změnil.');
    expect(testMocks.reloadTimelogForEditor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Načíst aktuální verzi' }));
    await act(async () => { await Promise.resolve(); });

    expect(testMocks.reloadTimelogForEditor).toHaveBeenCalledWith(expect.objectContaining({ note: 'My unsaved draft', km: 42, updatedAt: 'v1' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se během načítání změnil.');
    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByLabelText('Cestovné celkem (km)')).toHaveValue(42);
    expect(testState.editingTimelog).toMatchObject({ note: 'My unsaved draft', km: 42, updatedAt: 'v1' });
    fireEvent.click(screen.getByRole('button', { name: 'Načíst aktuální verzi' }));
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('Another writer');
    expect(screen.getByLabelText('Cestovné celkem (km)')).toHaveValue(18);
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(current);
  });

  it('makes reload available after a submit conflict while keeping the reviewed draft', async () => {
    vi.useFakeTimers();
    testMocks.saveTimelog.mockRejectedValueOnce(new Error('Výkaz se mezitím změnil.'));
    render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'My unsaved draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke kontrole' }));
    const confirmation = screen.getByRole('dialog', { name: 'Odeslat výkaz ke kontrole?' });
    await act(async () => {
      fireEvent.click(within(confirmation).getByRole('button', { name: 'Odeslat ke kontrole' }));
      await Promise.resolve();
    });

    expect(screen.queryByRole('dialog', { name: 'Odeslat výkaz ke kontrole?' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se mezitím změnil.');
    expect(screen.getByRole('button', { name: 'Načíst aktuální verzi' })).toBeVisible();
  });

  it('retires edits and pending callbacks when the same report becomes read-only externally', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    const view = render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'Pending draft' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    testState.editingTimelog = { ...testState.editingTimelog!, status: 'pending_ch' };
    view.rerender(<MobileTimelogEditModal />);
    expect(screen.queryByRole('textbox')).toBeNull();
    testMocks.setEditingTimelog.mockClear();
    await act(async () => { resolveSave(sent); await Promise.resolve(); });
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalled();
  });

  it('retires queued autosave as soon as the editor is closed', async () => {
    vi.useFakeTimers();
    render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'Not submitted' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(null);
  });

  it('does not reopen a closed editor when an in-flight autosave resolves', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'In flight' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít' }));
    await act(async () => { resolveSave(sent); await Promise.resolve(); });
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(null);
  });

  it('retains newer unsaved edits when an older autosave responds and uses them in final save', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'First' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'Latest' } });
    fireEvent.change(screen.getByLabelText('Cestovné celkem (km)'), { target: { value: '42' } });
    await act(async () => { resolveSave({ ...sent, updatedAt: '2026-09-23T12:00:00Z' }); await Promise.resolve(); });
    expect(testMocks.setEditingTimelog).not.toHaveBeenLastCalledWith(expect.objectContaining({ note: 'First' }));
    expect(screen.getByLabelText('Poznámka k výkazu')).toHaveValue('Latest');
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await act(async () => { await Promise.resolve(); });
    expect(testMocks.saveTimelog).toHaveBeenLastCalledWith(expect.objectContaining({ note: 'Latest', km: 42, updatedAt: '2026-09-23T12:00:00Z' }));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    testState.cloneDependencies = false;
    testState.role = 'crew';
    testData.extraEvents = [];
    testData.event.id = 1;
    testData.event.mealAllowanceEnabled = true;
    testData.event.supabaseId = undefined;
    testData.event.scheduleVersion = undefined;
    testData.event.freeDays = undefined;
    testMocks.saveTimelog.mockResolvedValue(undefined);
    testState.editingTimelog = {
      id: 1,
      eid: 1,
      contractorProfileId: 'profile-1',
      days: [
        { d: '2026-07-13', f: '08:00', t: '17:00', type: 'instal' },
        { d: '2026-07-14', f: '09:00', t: '18:00', type: 'provoz' },
      ],
      km: 0,
      note: '',
      status: 'draft',
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([['', ''], ['8:00', '']])('preserves partial actuals %s/%s through opening, programmatic scroll, save and reopen', async (f, t) => {
    testData.event.scheduleVersion = 2;
    testState.editingTimelog!.days = [{ id: 'actual-1', d: '2026-07-13', f, t, type: 'instal' }];
    const view = render(<MobileTimelogEditModal />);
    expect(within(screen.getByRole('group', { name: 'Do' })).getByText('--:--')).toBeInTheDocument();
    if (f) expect(within(screen.getByRole('group', { name: 'Od' })).getByText('08:00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Do/ }));
    const column = document.querySelector('[data-time-part="hour"]')!;
    fireEvent.scroll(column);
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalled());
    const saved = testMocks.saveTimelog.mock.calls.at(-1)![0] as Timelog;
    expect(saved.days).toEqual([{ id: 'actual-1', d: '2026-07-13', f, t, type: 'instal' }]);
    view.unmount();
    testState.editingTimelog = saved;
    render(<MobileTimelogEditModal />);
    expect(within(screen.getByRole('group', { name: 'Do' })).getByText('--:--')).toBeInTheDocument();
  });

  it('ignores programmatic scroll after Tab leaves a blank time wheel option', () => {
    testData.event.scheduleVersion = 2;
    testState.editingTimelog!.days = [{ id: 'actual-1', d: '2026-07-13', f: '', t: '', type: 'instal' }];
    render(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Od/ }));
    const timeWheel = screen.getByRole('group', { name: 'Výběr času Od' });
    const hourColumn = timeWheel.querySelector('[data-time-part="hour"]') as HTMLDivElement;
    const selectedHour = within(timeWheel).getByRole('button', { name: 'Od hodina 00' });

    selectedHour.focus();
    fireEvent.keyDown(selectedHour, { key: 'Tab' });
    fireEvent.scroll(hourColumn);

    expect(within(screen.getByRole('group', { name: 'Od' })).getByText('--:--')).toBeInTheDocument();
  });

  it('allows deliberate midnight confirmation and keeps incomplete submission in the modal', async () => {
    testData.event.scheduleVersion = 2;
    testState.editingTimelog!.days = [{ id: 'actual-1', d: '2026-07-13', f: '', t: '', type: 'instal' }];
    testMocks.saveTimelog.mockImplementation(async (timelog: Timelog) => {
      if (timelog.status === 'pending_ch') assertTimelogComplete(timelog);
      return timelog;
    });
    render(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Od/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit čas Od' }));
    expect(within(screen.getByRole('group', { name: 'Od' })).getByText('00:00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke kontrole' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Odeslat výkaz ke kontrole?' })).getByRole('button', { name: 'Odeslat ke kontrole' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Doplňte platný čas')));
    expect(screen.getByRole('heading', { name: 'Upravit výkaz' })).toBeInTheDocument();
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);
  });

  it('does not carry scroll intent from the start picker into an empty end picker', () => {
    testData.event.scheduleVersion = 2;
    testState.editingTimelog!.days = [{ id: 'actual-1', d: '2026-07-13', f: '08:00', t: '', type: 'instal' }];
    render(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Od/ }));
    const fromColumn = document.querySelector('[data-time-part="hour"]')!;
    fireEvent.wheel(fromColumn);
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Do/ }));
    fireEvent.scroll(document.querySelector('[data-time-part="hour"]')!);
    expect(within(screen.getByRole('group', { name: 'Do' })).getByText('--:--')).toBeInTheDocument();
  });

  it('preserves a stored non-quarter-hour actual when opening and confirming without a selection', async () => {
    testState.editingTimelog!.days = [{ id: 'actual-1', d: '2026-07-13', f: '9:10', t: '17:00', type: 'instal' }];
    render(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: /^Otevřít výběr času Od/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit čas Od' }));
    expect(within(screen.getByRole('group', { name: 'Od' })).getByText('09:10')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalled());
    expect(testMocks.saveTimelog.mock.calls.at(-1)![0].days[0].f).toBe('9:10');
  });

  it('renders a mobile calendar with event days only and an add-day action', () => {
    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'Upravit výkaz' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '13.07.2026' })).toHaveClass('nodu-mobile-timelog-day--event');
    expect(screen.queryByRole('button', { name: '12.07.2026' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Přidat den' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Uložit záznam' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Poznámka ke dni')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Zavřít' })).toHaveLength(1);
    const summary = document.querySelector('.nodu-mobile-timelog-summary');
    expect(summary?.querySelector('.nodu-mobile-timelog-summary-primary-label')).toHaveTextContent('Odměna');
    expect(summary?.querySelector('.nodu-mobile-timelog-summary-primary-value')).toHaveTextContent('5 400 Kc');
    expect(summary?.querySelector('.nodu-mobile-timelog-summary-secondary-label')).toHaveTextContent('Celkem hodin');
    expect(summary?.querySelector('.nodu-mobile-timelog-summary-secondary-value')).toHaveTextContent('18.0h');
  });

  it('opens when the timelog references the event by Supabase id', () => {
    testData.event.supabaseId = 'event-uuid-1';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      eid: 'event-uuid-1',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'Upravit výkaz' })).toBeInTheDocument();
    expect(screen.getByText('Petr Heitzer · TEST')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '13.07.2026' })).toHaveClass('nodu-mobile-timelog-day--event');
  });

  it('resolves the stable event UUID before a reused numeric event index', () => {
    testData.event = { ...testData.event, id: 7, supabaseId: 'event-uuid-1' };
    testData.extraEvents = [{ ...testData.event, id: 1, supabaseId: 'event-uuid-other', name: 'OTHER' }];
    testState.editingTimelog = { ...testState.editingTimelog!, eid: 1, eventSupabaseId: 'event-uuid-1' };

    render(<MobileTimelogEditModal />);

    expect(screen.getByText('Petr Heitzer · TEST')).toBeInTheDocument();
    expect(screen.queryByText('Petr Heitzer · OTHER')).toBeNull();
  });

  it('does not use a numeric event match when the authoritative event UUID is missing', () => {
    testState.editingTimelog = { ...testState.editingTimelog!, eventSupabaseId: 'missing-event-uuid' };

    render(<MobileTimelogEditModal />);

    expect(screen.queryByRole('heading', { name: 'Upravit výkaz' })).toBeNull();
  });

  it('adopts rehydrated report and event identity without replacing newer editable fields', async () => {
    vi.useFakeTimers();
    syncEditingTimelogUpdates();
    testData.event.supabaseId = 'event-uuid-1';
    let resolveSave!: (timelog: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    const view = render(<MobileTimelogEditModal />);
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'Before save' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), { target: { value: 'Latest note' } });
    fireEvent.change(screen.getByLabelText('Cestovné celkem (km)'), { target: { value: '42' } });
    fireEvent.change(screen.getByLabelText('Poznámka k záznamu'), { target: { value: 'Latest day note' } });
    const latestDays = testState.editingTimelog!.days;
    testData.event = { ...testData.event, id: 7 };
    testData.extraEvents = [{ ...testData.event, id: 1, supabaseId: 'event-uuid-other', name: 'OTHER' }];
    const identity = { id: 12, supabaseId: 'report-uuid-1', eid: 7, eventSupabaseId: 'event-uuid-1', updatedAt: '2026-09-29T12:00:00Z' };
    await act(async () => { resolveSave({ ...sent, ...identity }); await Promise.resolve(); });

    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(expect.objectContaining({
      ...identity, contractorProfileId: 'profile-1', note: 'Latest note', km: 42, days: latestDays,
    }));
    view.rerender(<MobileTimelogEditModal />);
    expect(screen.getByText('Petr Heitzer · TEST')).toBeInTheDocument();
    expect(screen.queryByText('Petr Heitzer · OTHER')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await act(async () => { await Promise.resolve(); });
    expect(testMocks.saveTimelog).toHaveBeenLastCalledWith(expect.objectContaining({
      ...identity, note: 'Latest note', km: 42, days: latestDays,
    }));
  });

  it('opens submitted Crew timelogs as read-only evidence', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_coo',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'Upravit výkaz' })).toBeInTheDocument();
    expect(screen.getAllByText('Výkaz je ve schvalování')).toHaveLength(1);
    expect(screen.getAllByText('Čeká na schválení COO. Úpravy teď nejsou možné.')).toHaveLength(1);
    const summary = screen.getByRole('region', { name: 'Souhrn hodin' });
    expect(summary).toHaveTextContent('13.07.');
    expect(summary).not.toHaveTextContent('13.07.2026');
    expect(summary).toHaveTextContent('08:00 - 17:00');
    expect(summary).toHaveTextContent('Instal');
    expect(summary).toHaveTextContent('9.0h');
    expect(summary).toHaveTextContent('14.07.');
    expect(summary).not.toHaveTextContent('14.07.2026');
    expect(summary).toHaveTextContent('09:00 - 18:00');
    expect(summary).toHaveTextContent('Provoz');
    expect(within(summary).queryByText('Celkem')).not.toBeInTheDocument();
    expect(within(summary).queryByText('18.0h celkem')).not.toBeInTheDocument();
    expect(within(summary).queryByText('Odměna')).not.toBeInTheDocument();
    expect(within(summary).queryByText('5 400 Kc')).not.toBeInTheDocument();
    expect(summary.querySelector('.nodu-mobile-timelog-readonly-summary-totals')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Přidat den' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Přidat Záznam' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Otevřít výběr času Od 08:00' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Instal' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cestovné celkem (km)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Uložit výkaz' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Odeslat ke kontrole' })).not.toBeInTheDocument();
  });

  it('keeps readonly summary date, time, and phase in one compact metadata row', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_coo',
    };

    render(<MobileTimelogEditModal />);

    const summary = screen.getByRole('region', { name: 'Souhrn hodin' });
    const firstRow = within(summary)
      .getByText('13.07.')
      .closest('.nodu-mobile-timelog-summary-row');
    const metaRow = firstRow?.querySelector('.nodu-mobile-timelog-summary-row-meta');

    expect(metaRow).toBeInTheDocument();
    expect(metaRow).toContainElement(within(firstRow as HTMLElement).getByText('13.07.'));
    expect(metaRow).toContainElement(within(firstRow as HTMLElement).getByText('08:00 - 17:00'));
    expect(metaRow).toContainElement(within(firstRow as HTMLElement).getByText('Instal'));
  });

  it('renders as a top-level modal above mobile event detail dialogs', () => {
    render(<MobileTimelogEditModal />);

    const dialog = screen.getByRole('dialog', { name: 'Upravit výkaz' });

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.parentElement).toHaveClass('z-[90]');
    expect(dialog.parentElement).not.toHaveClass('z-50');
  });

  it('shows CH changes that Crew must confirm', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_crew_confirmation',
      days: [
        { d: '2026-07-13', f: '08:00', t: '19:00', type: 'instal' },
      ],
      crewConfirmationSnapshot: {
        changedAt: '2026-07-13T12:00:00.000Z',
        before: {
          days: [
            { d: '2026-07-13', f: '08:00', t: '17:00', type: 'instal' },
          ],
          km: 0,
          note: '',
        },
      },
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByText('Upraveno CH')).toBeInTheDocument();
    expect(screen.getByText('Čeká na tvoje potvrzení')).toBeInTheDocument();
    expect(screen.getByText('13. 7. Čas 08:00–17:00 -> 08:00–19:00')).toBeInTheDocument();
  });

  it('reveals the underlying event detail while swiping the timelog modal back', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    vi.useFakeTimers();

    const { container } = render(<MobileTimelogEditModal />);
    const swipeEdge = container.querySelector('.nodu-mobile-timelog-swipe-edge');
    const modal = container.querySelector('.nodu-mobile-timelog-modal');

    expect(swipeEdge).toBeInTheDocument();
    expect(modal).toBeInTheDocument();

    fireEvent.touchStart(modal!, { touches: [{ clientX: 12, clientY: 120 }] });
    const verticalScroll = fireEvent.touchMove(modal!, { touches: [{ clientX: 16, clientY: 144 }] });
    expect(verticalScroll).toBe(true);
    expect(modal).not.toHaveClass('nodu-mobile-timelog-modal--dragging');
    expect(modal).toHaveStyle({ '--nodu-mobile-timelog-swipe-x': '0px' });

    fireEvent.touchStart(swipeEdge!, {
      touches: [{ clientX: 8, clientY: 164 }],
    });
    const horizontalSwipe = fireEvent.touchMove(swipeEdge!, {
      touches: [{ clientX: 70, clientY: 166 }],
    });

    expect(horizontalSwipe).toBe(true);
    expect(modal).toHaveStyle({ '--nodu-mobile-timelog-swipe-x': '62px' });
    expect(modal).toHaveClass('nodu-mobile-timelog-modal--dragging');
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);

    fireEvent.touchEnd(swipeEdge!, {
      changedTouches: [{ clientX: 118, clientY: 168 }],
    });

    expect(modal).toHaveStyle({ '--nodu-mobile-timelog-swipe-x': '390px' });
    expect(modal).toHaveClass('nodu-mobile-timelog-modal--closing');
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
  });

  it('adds a custom calendar day only after confirming the selected date', async () => {
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Přidat den' }));

    const addDayPicker = screen.getByRole('dialog', { name: 'Výběr nového dne' });
    expect(addDayPicker).toHaveClass('nodu-mobile-timelog-add-day-picker');
    expect(within(addDayPicker).getAllByRole('button', { name: /^Vybrat / })).toHaveLength(35);
    expect(within(addDayPicker).queryByRole('button', { name: 'Vybrat 03.08.2026' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Datum nového dne')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '20.07.2026' })).not.toBeInTheDocument();

    fireEvent.click(within(addDayPicker).getByRole('button', { name: 'Vybrat 20.07.2026' }));

    expect(within(addDayPicker).getByRole('button', { name: 'Vybrat 20.07.2026' })).toHaveClass('nodu-mobile-timelog-add-day-cell--selected');
    expect(screen.queryByRole('button', { name: '20.07.2026' })).not.toBeInTheDocument();

    fireEvent.click(within(addDayPicker).getByRole('button', { name: 'Vybrat 11.07.2026' }));

    expect(within(addDayPicker).getByRole('button', { name: 'Vybrat 11.07.2026' })).toHaveClass('nodu-mobile-timelog-add-day-cell--selected');
    expect(screen.queryByRole('button', { name: '11.07.2026' })).not.toBeInTheDocument();

    fireEvent.click(within(addDayPicker).getByRole('button', { name: 'Přidat vybraný den' }));

    expect(screen.getByRole('button', { name: '11.07.2026' })).toHaveClass('nodu-mobile-timelog-day--outside');
    expect(screen.getByRole('button', { name: '11.07.2026' })).toHaveClass('nodu-mobile-timelog-day--selected');
    expect(screen.queryByRole('button', { name: '20.07.2026' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Záznam dne' })).queryByText('Mimo akci')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Výběr nového dne' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-11',
          f: '08:00',
          t: '17:00',
          type: 'instal',
        }),
      ]),
    })));
  });

  it('updates one selected day with 15-minute times and the report note on final save', async () => {
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    selectTime('Od', '10:15');
    selectTime('Do', '18:45');
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), {
      target: { value: 'Telefonicky domluveno' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      note: 'Telefonicky domluveno',
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-14',
          f: '10:15',
          t: '18:45',
          type: 'provoz',
        }),
      ]),
    })));
    const savedTimelog = testMocks.saveTimelog.mock.calls.at(-1)?.[0] as Timelog;
    expect(savedTimelog.days.find((day) => day.d === '2026-07-14')).not.toMatchObject({
      note: 'Telefonicky domluveno',
    });
  });

  it('offers scrollable quarter-hour time pickers for the start and end time', () => {
    render(<MobileTimelogEditModal />);

    expect(screen.queryByLabelText('Od')).not.toHaveAttribute('type', 'time');
    expect(screen.getByRole('group', { name: 'Od' })).toHaveClass('nodu-mobile-timelog-time-picker');
    expect(screen.getByRole('group', { name: 'Do' })).toHaveClass('nodu-mobile-timelog-time-picker');
    expect(screen.getByRole('group', { name: 'Od' }).querySelector('.nodu-mobile-timelog-time-label')).toHaveTextContent('Od');
    expect(screen.getByRole('group', { name: 'Do' }).querySelector('.nodu-mobile-timelog-time-label')).toHaveTextContent('Do');
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 08:00' })).toHaveClass('nodu-mobile-timelog-time-trigger');
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Do 17:00' })).toHaveClass('nodu-mobile-timelog-time-trigger');
    expect(screen.getByRole('group', { name: 'Od' }).querySelector('.nodu-mobile-timelog-time-trigger-icon')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Výběr času Od' })).not.toBeInTheDocument();

    selectTime('Od', '10:15');
    selectTime('Do', '18:45');

    expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 10:15' })).toHaveTextContent('10:15');
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Do 18:45' })).toHaveTextContent('18:45');
  });

  it('opens an iOS-style hour and quarter-hour minute picker after tapping the time field', () => {
    render(<MobileTimelogEditModal />);

    const startPicker = screen.getByRole('group', { name: 'Od' });

    expect(screen.queryByRole('group', { name: 'Výběr času Od' })).not.toBeInTheDocument();
    fireEvent.click(within(startPicker).getByRole('button', { name: 'Otevřít výběr času Od 08:00' }));

    const timeWheel = screen.getByRole('group', { name: 'Výběr času Od' });
    const hourColumn = timeWheel.querySelector('[data-time-part="hour"]') as HTMLDivElement;
    const minuteColumn = timeWheel.querySelector('[data-time-part="minute"]') as HTMLDivElement;

    expect(timeWheel).toHaveClass('nodu-mobile-timelog-time-wheel');
    expect(timeWheel.querySelectorAll('.nodu-mobile-timelog-time-column')).toHaveLength(2);
    expect(within(timeWheel).getByRole('button', { name: 'Potvrdit čas Od' })).toHaveClass('nodu-mobile-timelog-time-confirm');
    expect(within(timeWheel).getByRole('button', { name: 'Od hodina 08' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(timeWheel).getByRole('button', { name: 'Od minuta 00' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(timeWheel).queryByRole('button', { name: 'Od minuta 10' })).not.toBeInTheDocument();
    expect(hourColumn.scrollTop).toBe(8 * 40);
    expect(minuteColumn.scrollTop).toBe(0);
    minuteColumn.scrollTop = 1 * 40;
    fireEvent.wheel(minuteColumn);
    fireEvent.scroll(minuteColumn);

    expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 08:15' })).toHaveTextContent('08:15');

    fireEvent.click(within(timeWheel).getByRole('button', { name: 'Potvrdit čas Od' }));

    expect(screen.queryByRole('group', { name: 'Výběr času Od' })).not.toBeInTheDocument();
  });

  it('keeps edited time values when dependencies are returned as fresh objects', async () => {
    testState.cloneDependencies = true;
    render(<MobileTimelogEditModal />);

    selectTime('Od', '10:15');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 10:15' })).toBeInTheDocument());
  });

  it('autosaves draft time changes after the user pauses on a value', async () => {
    vi.useFakeTimers();
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      id: -1,
    };
    testMocks.saveTimelog.mockResolvedValueOnce({
      ...testState.editingTimelog,
      id: 12,
    });
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    selectTime('Od', '10:15');

    expect(screen.getByText('Ukládám návrh...')).toBeInTheDocument();
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(799);
    });

    expect(testMocks.saveTimelog).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: -1,
      status: 'draft',
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-14',
          f: '10:15',
          t: '18:00',
        }),
      ]),
    }));
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: 12,
      status: 'draft',
    }));
    expect(screen.getByText('Uloženo v návrhu')).toBeInTheDocument();
  });

  it('waits for an in-flight autosave before closing an unsaved draft', async () => {
    vi.useFakeTimers();
    let resolveAutosave: (timelog: Timelog) => void = () => undefined;
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      id: -1,
    };
    const savedTimelog = {
      ...testState.editingTimelog,
      id: 12,
      days: [
        { d: '2026-07-13', f: '08:00', t: '17:00', type: 'instal' as const },
        { d: '2026-07-14', f: '10:15', t: '18:00', type: 'provoz' as const },
      ],
    };
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => {
      resolveAutosave = resolve;
    }));
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    selectTime('Od', '10:15');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    expect(testMocks.saveTimelog).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    expect(testMocks.saveTimelog).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAutosave({ ...savedTimelog, eid: testData.event.id });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
    expect(testMocks.saveTimelog).toHaveBeenCalledTimes(1);
  });

  it('lets Crew save a draft or submit the current report to CH review', async () => {
    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('button', { name: 'Uložit výkaz' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Odeslat ke kontrole' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    selectTime('Od', '10:15');
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke kontrole' }));

    const dialog = screen.getByRole('dialog', { name: 'Odeslat výkaz ke kontrole?' });
    expect(dialog).toHaveTextContent('Ke schválení odesíláte veškerou svou práci na této akci.');
    expect(dialog).toHaveTextContent('uložte výkaz jako rozpracovaný');
    expect(dialog).toHaveTextContent('13.07.');
    expect(dialog).not.toHaveTextContent('13.07.2026');
    expect(dialog).toHaveTextContent('08:00 - 17:00');
    expect(dialog).toHaveTextContent('14.07.');
    expect(dialog).not.toHaveTextContent('14.07.2026');
    expect(dialog).toHaveTextContent('10:15 - 18:00');
    expect(dialog).toHaveTextContent('16.8h celkem');
    expect(dialog).toHaveTextContent('5 025 Kc');
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Odeslat ke kontrole' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_ch',
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-14',
          f: '10:15',
          t: '18:00',
        }),
      ]),
    })));
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
  });

  it('keeps meal compensation in the submit confirmation totals without repeating meal badges in rows', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { d: '2026-07-13', f: '08:00', t: '20:00', type: 'instal', meals: ['obed'] },
      ],
    };

    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke kontrole' }));

    const dialog = screen.getByRole('dialog', { name: 'Odeslat výkaz ke kontrole?' });
    expect(dialog).toHaveTextContent('13.07.');
    expect(dialog).toHaveTextContent('08:00 - 20:00');
    expect(dialog).toHaveTextContent('Instal');
    expect(dialog).toHaveTextContent('12.0h');
    expect(dialog).toHaveTextContent('Jídlo');
    expect(dialog).toHaveTextContent('250 Kc');
    expect(within(dialog).queryByText('Oběd')).not.toBeInTheDocument();
  });

  it('keeps the review submission action out of the management edit workflow', () => {
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('button', { name: 'Zkontrolovat úpravy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Uložit výkaz' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Odeslat ke kontrole' })).not.toBeInTheDocument();
  });

  it('returns through day selection and review, retaining the selected day and guarding unsaved edits', async () => {
    testState.role = 'crewhead';
    testState.editingTimelog = { ...testState.editingTimelog!, status: 'pending_ch' };
    syncEditingTimelogUpdates();
    const view = render(<MobileTimelogEditModal />);
    const open = screen.getByRole('dialog', { name: 'Upravit výkaz' });
    expect(open).toHaveTextContent('JOB-1 · TEST');
    expect(open).toHaveTextContent('Petr Heitzer');
    expect(open).toHaveTextContent('13.–14. července 2026 · 2 dny');
    expect(screen.getByText('CH', { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vybrat den' }));
    expect(screen.getByRole('dialog', { name: 'Vybrat den' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Zkontrolovat úpravy' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Upravit výkaz' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Další den' }));
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '20:00' } });
    view.rerender(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByRole('dialog', { name: 'Kontrola úprav' })).toHaveTextContent('09:00–18:00');
    expect(screen.getByRole('region', { name: 'Změny ve výkazu' })).toHaveTextContent('09:00–20:00');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByLabelText('Do')).toHaveValue('20:00');
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na detail výkazu' }));
    expect(screen.getByRole('alertdialog')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovat v úpravách' }));
    expect(screen.getByLabelText('Do')).toHaveValue('20:00');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Zahodit změny' }));
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(null);
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
  });

  it('identifies a newly added incomplete interval before review and preserves it for completion', () => {
    testState.role = 'crewhead';
    testState.editingTimelog = { ...testState.editingTimelog!, status: 'pending_ch' };
    render(<MobileTimelogEditModal />);
    fireEvent.click(screen.getByRole('button', { name: 'Přidat časový úsek' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Doplňte platný čas od a do');
    expect(screen.getByRole('alert')).toHaveTextContent('2026-07-13');
    expect(screen.queryByRole('dialog', { name: 'Kontrola úprav' })).toBeNull();
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    const added = screen.getByRole('group', { name: 'Úsek 2' });
    fireEvent.change(within(added).getByLabelText('Od'), { target: { value: '20:00' } });
    fireEvent.change(within(added).getByLabelText('Do'), { target: { value: '22:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByRole('dialog', { name: 'Kontrola úprav' })).toHaveTextContent('20:00–22:00');
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
  });

  it('opens an authorized COO correction and returns to the source report without saving', () => {
    testState.role = 'coo';
    testData.extraEvents = [{ ...testData.event, id: 22, allowApproverTimelogEdits: true, contactProfileId: 'test-actor' }];
    testState.editingTimelog = { ...testState.editingTimelog!, eid: 22, status: 'pending_coo',
      approvals: [{ approverProfileId: 'test-actor', status: 'pending', supersededAt: null } as NonNullable<Timelog['approvals']>[number]] };
    render(<MobileTimelogEditModal />);
    expect(screen.getByRole('dialog', { name: 'Upravit výkaz' })).toHaveTextContent('COO');
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na detail výkazu' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
  });

  it('labels a CrewHead pending review save as sending changes to Crew confirmation', async () => {
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('button', { name: 'Zkontrolovat úpravy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Uložit změny' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Poznámka pro Crew'), { target: { value: 'Ověřený čas na místě.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_crew_confirmation',
    })));
  });

  it('moves a changed CrewHead correction back to Crew confirmation', async () => {
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
    };

    render(<MobileTimelogEditModal />);

    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '10:15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Poznámka pro Crew'), { target: { value: 'Ověřený čas na místě.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_crew_confirmation',
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-13',
          f: '10:15',
        }),
      ]),
    })));
  });

  it('lets Crew confirm a CrewHead correction and send it back to CH review', async () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_crew_confirmation',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('button', { name: 'Uložit výkaz' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Potvrdit a odeslat' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit a odeslat' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_ch',
    })));
  });

  it('saves a rejected Crew report back as a draft without submitting it', async () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'rejected',
      note: 'Crew původní poznámka.',
      reviewNote: 'Chybí pauza po obědě.',
    };
    render(<MobileTimelogEditModal />);

    expect(screen.getByText('Vráceno k opravě')).toBeInTheDocument();
    expect(screen.getByText('Uprav výkaz a odešli ho znovu ke kontrole.')).toBeInTheDocument();
    expect(screen.getAllByText('Chybí pauza po obědě.').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Crew původní poznámka.')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Odeslat znovu' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'draft',
    })));
  });

  it('does not show the Crew note as a return reason when no review note exists', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'rejected',
      note: 'Crew původní poznámka.',
      reviewNote: '',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByText('Vráceno k opravě')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Crew původní poznámka.')).toBeInTheDocument();
    const returnedNotice = screen.getByText('Vráceno k opravě').parentElement?.parentElement;
    expect(returnedNotice).not.toBeNull();
    expect(within(returnedNotice as HTMLElement).queryByText('Crew původní poznámka.')).not.toBeInTheDocument();
  });

  it('keeps the Crew report note read-only and saves CrewHead correction notes separately', async () => {
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
      note: 'Crew napsal původní poznámku.',
      reviewNote: '',
    } as Timelog & { reviewNote: string };

    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Jídlo a poznámky ke dni' }));
    expect(screen.getByText(/· Poznámka Crew/)).toBeInTheDocument();
    expect(screen.getByText('Crew napsal původní poznámku.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Poznámka pro Crew'), {
      target: { value: 'Upravil jsem konec podle telefonu.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      note: 'Crew napsal původní poznámku.',
      reviewNote: 'Upravil jsem konec podle telefonu.',
      status: 'pending_crew_confirmation',
    })));
  });

  it('does not autosave timelogs that are no longer drafts', async () => {
    vi.useFakeTimers();
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
    };
    render(<MobileTimelogEditModal />);

    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '10:15' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    expect(screen.queryByText('Uloženo v návrhu')).not.toBeInTheDocument();
  });

  it('keeps the report note when changing the phase', async () => {
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    fireEvent.change(screen.getByLabelText('Poznámka k výkazu'), {
      target: { value: 'Změna fáze po telefonu' },
    });
    fireEvent.click(within(screen.getByRole('group', { name: 'Fáze' })).getByRole('button', { name: 'Přípravy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      note: 'Změna fáze po telefonu',
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-14',
          f: '09:00',
          t: '18:00',
          type: 'pripravy',
        }),
      ]),
    })));
  });

  it('keeps the selected times when changing the phase', async () => {
    render(<MobileTimelogEditModal />);

    selectTime('Do', '19:00');
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit čas Do' }));

    const phasePicker = screen.getByRole('group', { name: 'Fáze' });
    fireEvent.click(within(phasePicker).getByRole('button', { name: 'Přípravy' }));

    expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 08:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Do 19:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upravit záznam 1' })).toHaveTextContent('08:00 - 19:00');
    expect(screen.getByRole('button', { name: 'Upravit záznam 1' })).toHaveTextContent('Přípravy');
  });

  it('uses an in-app phase picker instead of a native system select', () => {
    render(<MobileTimelogEditModal />);

    const phasePicker = screen.getByRole('group', { name: 'Fáze' });

    expect(screen.queryByRole('combobox', { name: 'Fáze' })).not.toBeInTheDocument();
    expect(within(phasePicker).getAllByRole('button')).toHaveLength(4);
    expect(within(phasePicker).getByRole('button', { name: 'Přípravy' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(phasePicker).getByRole('button', { name: 'Instal' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(phasePicker).getByRole('button', { name: 'Přípravy' }));

    expect(within(phasePicker).getByRole('button', { name: 'Přípravy' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Od 08:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Otevřít výběr času Do 17:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upravit záznam 1' })).toHaveTextContent('Přípravy');
  });

  it('stores optional meal selections on the selected day record', async () => {
    render(<MobileTimelogEditModal />);

    const mealPicker = screen.getByRole('group', { name: 'Jídlo' });
    const lunchButton = within(mealPicker).getByRole('button', { name: 'Oběd' });
    const dinnerButton = within(mealPicker).getByRole('button', { name: 'Večeře' });

    expect(lunchButton).toHaveAttribute('aria-pressed', 'false');
    expect(dinnerButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(lunchButton);
    fireEvent.click(dinnerButton);

    expect(screen.getByText('5 650 Kc')).toBeInTheDocument();
    expect(lunchButton).toHaveAttribute('aria-pressed', 'true');
    expect(dinnerButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-13',
          meals: ['obed', 'vecere'],
        }),
      ]),
    })));
  });

  it('hides meal selection when the event has no meal allowance enabled', () => {
    testData.event.mealAllowanceEnabled = false;

    render(<MobileTimelogEditModal />);

    expect(screen.queryByRole('group', { name: 'Jídlo' })).not.toBeInTheDocument();

    testData.event.mealAllowanceEnabled = true;
  });

  it('lets Crew clear a selected meal by tapping it again', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { d: '2026-07-13', f: '08:00', t: '17:00', type: 'instal', meals: ['vecere'] },
      ],
    };

    render(<MobileTimelogEditModal />);

    const mealPicker = screen.getByRole('group', { name: 'Jídlo' });
    const dinnerButton = within(mealPicker).getByRole('button', { name: 'Večeře' });

    expect(dinnerButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(dinnerButton);

    expect(dinnerButton).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the selected phase after autosave updates the editing timelog', async () => {
    vi.useFakeTimers();
    syncEditingTimelogUpdates();
    testMocks.saveTimelog.mockImplementation(async (timelog: Timelog) => timelog);
    render(<MobileTimelogEditModal />);

    const phasePicker = screen.getByRole('group', { name: 'Fáze' });
    fireEvent.click(within(phasePicker).getByRole('button', { name: 'Přípravy' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Uloženo v návrhu')).toBeInTheDocument();
    expect(within(phasePicker).getByRole('button', { name: 'Přípravy' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(phasePicker).getByRole('button', { name: 'Instal' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Upravit záznam 1' })).toHaveTextContent('Přípravy');
  });

  it('marks an overnight record as work přes půlnoc', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'night-entry', d: '2026-07-13', f: '20:00', t: '06:00', type: 'provoz' },
      ],
    };

    render(<MobileTimelogEditModal />);

    const recordCard = screen.getByRole('button', { name: 'Upravit záznam 1' });

    expect(recordCard).toHaveTextContent('20:00 - 06:00');
    expect(recordCard).toHaveTextContent('10.0h');
    expect(recordCard.querySelector('.nodu-mobile-timelog-entry-heading .nodu-mobile-timelog-overnight-chip')).toHaveTextContent('přes půlnoc');
    expect(recordCard.querySelector('.nodu-mobile-timelog-entry-meta .nodu-mobile-timelog-entry-hours')).toHaveTextContent('10.0h');
    expect(recordCard.querySelector('.nodu-mobile-timelog-entry-meta .nodu-mobile-timelog-overnight-chip')).not.toBeInTheDocument();
    expect(screen.getAllByText('10.0h').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('přes půlnoc')).toHaveLength(1);
  });

  it('moves the selected day hours into the record card and places the add-record action in the day header', () => {
    render(<MobileTimelogEditModal />);

    const dayEditor = screen.getByRole('group', { name: 'Záznam dne' });
    const recordCard = screen.getByRole('button', { name: 'Upravit záznam 1' });
    const addRecordButton = within(dayEditor).getByRole('button', { name: 'Přidat Záznam' });

    expect(recordCard).toHaveTextContent('9.0h');
    expect(screen.queryByText('9.0h v tento den')).not.toBeInTheDocument();
    expect(within(dayEditor).queryByText('Akce')).not.toBeInTheDocument();
    expect(within(dayEditor).queryByText('Mimo akci')).not.toBeInTheDocument();
    expect(addRecordButton.closest('.nodu-mobile-timelog-day-editor-header')).toContainElement(addRecordButton);
    expect(screen.queryByRole('button', { name: 'Přidat záznam v tento den' })).not.toBeInTheDocument();
  });

  it('updates the active record card while editing the time draft', () => {
    render(<MobileTimelogEditModal />);

    const recordCard = screen.getByRole('button', { name: 'Upravit záznam 1' });

    expect(recordCard).toHaveTextContent('08:00 - 17:00');
    expect(recordCard).toHaveTextContent('9.0h');

    selectTime('Do', '18:00');

    expect(recordCard).toHaveTextContent('08:00 - 18:00');
    expect(recordCard).toHaveTextContent('10.0h');
  });

  it('shows multiple records under one selected day', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00', type: 'provoz' },
        { id: 'entry-2', d: '2026-07-14', f: '18:00', t: '23:00', type: 'provoz' },
      ],
    };

    render(<MobileTimelogEditModal />);

    const dayButton = screen.getByRole('button', { name: '14.07.2026' });
    expect(dayButton).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Upravit záznam 1' })).toHaveTextContent('09:00 - 12:00');
    expect(screen.getByRole('button', { name: 'Upravit záznam 2' })).toHaveTextContent('18:00 - 23:00');
  });

  it('stages the current record before switching to another record', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00', type: 'provoz' },
        { id: 'entry-2', d: '2026-07-14', f: '18:00', t: '23:00', type: 'provoz' },
      ],
    };

    render(<MobileTimelogEditModal />);

    selectTime('Od', '10:15');
    fireEvent.click(screen.getByRole('button', { name: 'Upravit záznam 2' }));

    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({ id: 'entry-1', d: '2026-07-14', f: '10:15', t: '12:00' }),
        expect.objectContaining({ id: 'entry-2', d: '2026-07-14', f: '18:00', t: '23:00' }),
      ]),
    }));
  });

  it('adds a second record for an already reported day', async () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00', type: 'provoz' },
      ],
    };

    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Přidat Záznam' }));

    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({ id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00' }),
        expect.objectContaining({ d: '2026-07-14', f: '09:00', t: '18:00' }),
      ]),
    }));
    expect(testMocks.setEditingTimelog.mock.calls.at(-1)?.[0].days).toHaveLength(2);

    selectTime('Od', '18:00');
    selectTime('Do', '23:00');
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({ id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00' }),
        expect.objectContaining({ d: '2026-07-14', f: '18:00', t: '23:00' }),
      ]),
    })));
    expect(testMocks.saveTimelog.mock.calls.at(-1)?.[0].days).toHaveLength(2);
  });

  it('keeps the newly added record active immediately', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00', type: 'provoz' },
      ],
    };
    syncEditingTimelogUpdates();

    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: '14.07.2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Přidat Záznam' }));

    const recordCards = screen.getAllByRole('button', { name: /Upravit záznam/ });
    const activeCards = recordCards.filter((card) => (
      card.classList.contains('nodu-mobile-timelog-entry-card--active')
    ));

    expect(recordCards).toHaveLength(2);
    expect(activeCards).toHaveLength(1);
    expect(activeCards[0]).not.toHaveTextContent('09:00 - 12:00');
  });

  it('selects the previous record after deleting the active record', () => {
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      days: [
        { id: 'entry-1', d: '2026-07-14', f: '09:00', t: '12:00', type: 'provoz' },
        { id: 'entry-2', d: '2026-07-14', f: '13:00', t: '17:00', type: 'provoz' },
        { id: 'entry-3', d: '2026-07-14', f: '18:00', t: '23:00', type: 'provoz' },
      ],
    };
    syncEditingTimelogUpdates();

    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Upravit záznam 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Odebrat Záznam 3' }));

    expect(screen.queryByRole('button', { name: 'Upravit záznam 3' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upravit záznam 2' })).toHaveClass('nodu-mobile-timelog-entry-card--active');
    expect(screen.getByRole('button', { name: 'Upravit záznam 2' })).toHaveTextContent('13:00 - 17:00');
    expect(screen.getByRole('button', { name: 'Odebrat Záznam 2' })).toBeInTheDocument();
  });

  it('separates record fields from report-level fields', () => {
    render(<MobileTimelogEditModal />);

    const recordGroup = screen.getByRole('group', { name: 'Záznam dne' });
    const reportGroup = screen.getByRole('group', { name: 'Výkaz celkem' });
    const phaseLabel = screen.getByText('Fáze');
    const mealLabel = screen.getByText('Jídlo');
    const kmLabel = screen.getByText('Cestovné celkem (km)');
    const noteLabel = screen.getByText('Poznámka k výkazu');

    expect(recordGroup).toHaveClass('nodu-mobile-timelog-day-editor');
    expect(reportGroup).toHaveClass('nodu-mobile-timelog-report-editor');
    expect(recordGroup).toContainElement(phaseLabel);
    expect(reportGroup).toContainElement(kmLabel);
    expect(reportGroup).toContainElement(noteLabel);
    expect(Boolean(phaseLabel.compareDocumentPosition(mealLabel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mealLabel.compareDocumentPosition(kmLabel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(phaseLabel.compareDocumentPosition(kmLabel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(kmLabel.compareDocumentPosition(noteLabel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('saves and closes the timelog', async () => {
    render(<MobileTimelogEditModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: testState.editingTimelog?.id,
      eid: testState.editingTimelog?.eid,
      days: expect.arrayContaining([
        expect.objectContaining({ d: '2026-07-13', f: '08:00', t: '17:00' }),
      ]),
    })));
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
  });

  it('includes the current edited day when saving the whole timelog', async () => {
    render(<MobileTimelogEditModal />);

    selectTime('Od', '10:15');
    selectTime('Do', '18:45');
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({
          d: '2026-07-13',
          f: '10:15',
          t: '18:45',
        }),
      ]),
    })));
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
  });

  it('locks the editor synchronously while an explicit save is pending', async () => {
    let resolveSave!: (timelog: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce((timelog: Timelog) => (
      new Promise<Timelog>((resolve) => {
        resolveSave = resolve;
      })
    ));

    render(<MobileTimelogEditModal />);

    const saveButton = screen.getByRole('button', { name: 'Uložit výkaz' });
    act(() => {
      saveButton.click();
      saveButton.click();
    });

    expect(testMocks.saveTimelog).toHaveBeenCalledTimes(1);
    expect(saveButton).toBeDisabled();
    expect(screen.getByLabelText('Poznámka k výkazu')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Přidat den' })).toBeDisabled();

    resolveSave({ ...testState.editingTimelog!, eid: testData.event.id });
    await waitFor(() => expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null));
  });
});
