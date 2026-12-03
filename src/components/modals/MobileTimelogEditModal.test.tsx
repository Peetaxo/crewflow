vi.mock('../../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'test-actor' }) }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event, Role, Timelog } from '../../types';
import MobileTimelogEditModal from './MobileTimelogEditModal';
vi.mock('../../hooks/use-mobile', () => ({ useIsMobile: () => true }));

const testState = vi.hoisted(() => ({
  editingTimelog: null as Timelog | (Omit<Timelog, 'eid'> & { eid: string }) | null,
  cloneDependencies: false,
  role: 'crew' as Role,
  currentTab: 'events',
}));

const testMocks = vi.hoisted(() => ({
  setEditingTimelog: vi.fn(),
  setCurrentTab: vi.fn(),
  setSelectedContractorProfileId: vi.fn(),
  saveTimelog: vi.fn().mockImplementation(async (report: Timelog) => report),
  reloadTimelogForEditor: vi.fn(),
  updateTimelogStatuses: vi.fn(),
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
    currentTab: testState.currentTab,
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
  updateTimelogStatuses: testMocks.updateTimelogStatuses,
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
  },
}));

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const selectTime = (label: 'Od' | 'Do', time: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: time } });
const openReview = () => click('Zkontrolovat výkaz');
const enterPersonalTravel = (distance: string) => {
  fireEvent.change(screen.getByLabelText('Ujeté kilometry'), { target: { value: distance } });
  fireEvent.change(screen.getByLabelText('Typ auta'), { target: { value: 'personal' } });
};
const travelOn = (date: string, km: number) => [{ date, vehicle: 'personal', km }];


const syncEditingTimelogUpdates = () => {
  testMocks.setEditingTimelog.mockImplementation((nextTimelog: Timelog | null) => {
    testState.editingTimelog = nextTimelog;
  });
};

describe('MobileTimelogEditModal', () => {
  it('reviews the individual report before submission and reopens the tapped day', async () => {
    render(<MobileTimelogEditModal />);
    expect(screen.getByRole('heading', { name: 'Evidence hodin' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'TEST' })).toBeVisible();
    expect(screen.getByText('JOB-1')).toBeVisible();
    expect(screen.queryByText(/Petr Heitzer/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Odeslat ke schválení' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    const summary = screen.getByRole('dialog', { name: 'Souhrn výkazu' });
    expect(summary).toHaveClass('report-screen');
    expect(summary).toHaveTextContent('09:00–18:00');
    expect(summary).toHaveTextContent('Provoz');
    expect(summary).toHaveTextContent('18 h');
    expect(summary).toHaveTextContent('5 400 Kč');
    fireEvent.click(within(summary).getAllByRole('button', { name: /^Upravit den/ })[1]);
    expect(screen.getByLabelText('Od')).toHaveValue('09:00');
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '10:15' } });
    click('Zpět na souhrn výkazu');
    expect(screen.getByRole('table')).toHaveTextContent('10:15–18:00');
    expect(testMocks.saveTimelog).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'pending_ch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke schválení' }));
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_ch',
      days: expect.arrayContaining([expect.objectContaining({ d: '2026-07-14', f: '10:15' })]),
    })));
  });

  it.each(['pending_ch', 'pending_coo', 'approved', 'invoiced', 'paid'] as const)('opens %s evidence as a read-only summary', status => {
    testState.editingTimelog!.status = status;
    render(<MobileTimelogEditModal />);
    const summary = screen.getByRole('region', { name: 'Souhrn hodin' });
    expect(summary).toHaveTextContent('08:00–17:00');
    expect(summary).toHaveTextContent('Instal');
    expect(summary).toHaveTextContent('5 400 Kč');
    expect(screen.getByRole('status')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Upravit den/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zkontrolovat výkaz' })).toBeNull();
    expect(screen.queryByLabelText('Od')).toBeNull();
  });

  it.each(['draft', 'rejected'] as const)('keeps an incomplete %s open on the offending day and allows saving a draft', async status => {
    testState.editingTimelog!.status = status;
    testState.editingTimelog!.days[1].t = '';
    render(<MobileTimelogEditModal />);
    click('Zkontrolovat výkaz');
    expect(screen.getByRole('alert')).toHaveTextContent('2026-07-14');
    expect(screen.getByLabelText('Do')).toHaveValue('');
    expect(screen.getByLabelText('Od')).toHaveValue('09:00');
    expect(screen.queryByRole('dialog', { name: 'Souhrn výkazu' })).toBeNull();
    click('Uložit výkaz');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'draft', days: expect.arrayContaining([expect.objectContaining({ d: '2026-07-14', t: '' })]),
    })));
  });

  it('compares the returned reason and the Crew note separately, then resubmits from the summary', async () => {
    testState.editingTimelog = { ...testState.editingTimelog!, status: 'rejected', reviewNote: 'Opravte konec směny.', note: 'Vlastní poznámka.' };
    render(<MobileTimelogEditModal />);
    expect(screen.getByText('Vráceno k opravě').closest('section')).toHaveTextContent('Opravte konec směny.');
    expect(screen.getByText('Vráceno k opravě').closest('section')).not.toHaveTextContent('Vlastní poznámka.');
    selectTime('Do', '17:45');
    click('Zkontrolovat výkaz');
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    click('Odeslat znovu ke schválení');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending_ch', note: 'Vlastní poznámka.', reviewNote: 'Opravte konec směny.',
      days: expect.arrayContaining([expect.objectContaining({ t: '17:45' })]),
    })));
  });

  it.each([false, true])('confirms a manager proposal into its original approval stage (COO=%s)', async coo => {
    testState.editingTimelog!.status = 'pending_crew_confirmation';
    if (coo) testState.editingTimelog!.approvals = [{ supersededAt: null, status: 'pending' } as NonNullable<Timelog['approvals']>[number]];
    render(<MobileTimelogEditModal />);
    expect(screen.getByRole('heading', { name: 'Potvrzení změn' })).toBeVisible();
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    click('Potvrdit a odeslat');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({ status: coo ? 'pending_coo' : 'pending_ch' })));
  });

  it('sends a disagreement with a trimmed reason and the reviewed version, without submitting edited times', async () => {
    testState.editingTimelog!.status = 'pending_crew_confirmation';
    render(<MobileTimelogEditModal />);
    click('Nesouhlasím se změnou');
    expect(screen.getByRole('button', { name: 'Odeslat nesouhlas' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Důvod nesouhlasu'), { target: { value: ' Čas nesouhlasí. ' } });
    click('Odeslat nesouhlas');
    await waitFor(() => expect(testMocks.updateTimelogStatuses).toHaveBeenCalledWith([1], 'dispute', expect.objectContaining({
      note: 'Čas nesouhlasí.', expectedReviewKeys: [expect.any(String)], currentProfileId: 'test-actor',
    })));
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
  });

  it('keeps an overnight segment, per-day meals and notes, and report travel in the submitted totals', async () => {
    testState.editingTimelog!.days = [{ d: '2026-07-13', f: '09:10', t: '16:10', type: 'instal' }];
    render(<MobileTimelogEditModal />);
    click('Přidat časový úsek');
    const evening = within(screen.getByRole('group', { name: 'Úsek 2' }));
    fireEvent.change(evening.getByLabelText('Od'), { target: { value: '22:00' } });
    fireEvent.change(evening.getByLabelText('Do'), { target: { value: '02:00' } });
    fireEvent.change(evening.getByLabelText('Fáze úseku 2'), { target: { value: 'deinstal' } });
    expect(evening.getByText('Konec následující den')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Jídlo v úseku 1'), { target: { value: 'obed' } });
    fireEvent.change(screen.getByLabelText('Poznámka ke dni'), { target: { value: 'Noční návrat.' } });
    enterPersonalTravel('10');
    openReview();
    const summary = screen.getByRole('dialog', { name: 'Souhrn výkazu' });
    expect(summary).toHaveTextContent('11 h');
    expect(summary).toHaveTextContent('22:00–02:00');
    expect(summary).toHaveTextContent('11 h × 300 Kč/h');
    expect(summary).toHaveTextContent('10 km · 70 Kč');
    expect(summary).toHaveTextContent(/Stravné\s*250 Kč/);
    expect(summary).toHaveTextContent('3 620 Kč');
    click('Odeslat ke schválení');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      travel: travelOn('2026-07-13', 10), days: [expect.objectContaining({ meals: ['obed'], note: 'Noční návrat.' }), expect.objectContaining({ type: 'deinstal' })],
    })));
  });

  it.each(['', '9:10'])('keeps a partial or legacy clock value %s while opening and saving', async f => {
    testState.editingTimelog!.days = [{ d: '2026-07-13', f, t: '', type: 'instal' }];
    render(<MobileTimelogEditModal />);
    expect(screen.getByLabelText('Od')).toHaveValue(f ? '09:10' : '');
    expect(screen.getByLabelText('Do')).toHaveValue('');
    click('Uložit výkaz');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: [{ d: '2026-07-13', f, t: '', type: 'instal' }],
    })));
  });

  it('opens scheduled v2 days without adding work and preserves partial actuals across days', async () => {
    testData.event.scheduleVersion = 2;
    testData.event.freeDays = ['2026-07-14'];
    testState.editingTimelog!.days = [];
    render(<MobileTimelogEditModal />);
    click('Vybrat den');
    expect(screen.queryByRole('button', { name: /14\. 7\./ })).toBeNull();
    click(/^St 15\./);
    expect(screen.getByLabelText('Od')).toHaveValue('');
    expect(screen.getByLabelText('Do')).toHaveValue('');
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalled();
    selectTime('Od', '00:00');
    click('Předchozí den');
    expect(screen.getByLabelText('Od')).toHaveValue('');
    click('Další den');
    expect(screen.getByLabelText('Od')).toHaveValue('00:00');
    expect(screen.getByLabelText('Do')).toHaveValue('');
    click('Uložit výkaz');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      days: [expect.objectContaining({ d: '2026-07-15', f: '00:00', t: '', id: expect.any(String) })],
    })));
  });

  it('clears a meal for the selected day while retaining travel, the report note and all other meals', async () => {
    testState.editingTimelog!.days[0].meals = ['vecere'];
    render(<MobileTimelogEditModal />);
    click('Další den');
    fireEvent.change(screen.getByLabelText('Jídlo v úseku 1'), { target: { value: 'obed,vecere' } });
    fireEvent.change(screen.getByLabelText('Jídlo v úseku 1'), { target: { value: '' } });
    enterPersonalTravel('42');
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Cesta domluvena.' } });
    click('Zpět na úpravy');
    fireEvent.change(screen.getByLabelText('Fáze úseku 1'), { target: { value: 'pripravy' } });
    click('Uložit výkaz');
    await waitFor(() => expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({
      travel: travelOn('2026-07-14', 42), note: 'Cesta domluvena.', days: [expect.objectContaining({ meals: ['vecere'] }),
        expect.objectContaining({ meals: [], meal: null, f: '09:00', t: '18:00', type: 'pripravy' })],
    })));
  });

  it('only inserts an extra date after confirming it and can remove a single interval without touching the others', () => {
    render(<MobileTimelogEditModal />);
    click('Vybrat den');
    click('Přidat další den');
    fireEvent.change(screen.getByLabelText('Datum dalšího dne'), { target: { value: '2026-07-17' } });
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalled();
    click('Vybrat datum');
    click('Přidat časový úsek');
    const newDay = (testMocks.setEditingTimelog.mock.lastCall![0] as Timelog).days.filter(day => day.d === '2026-07-17');
    expect(new Set(newDay.map(day => day.id)).size).toBe(2);
    click('Odebrat úsek 2');
    expect(testMocks.setEditingTimelog.mock.lastCall![0].days).toEqual([...testState.editingTimelog!.days, newDay[0]]);
  });

  it('returns from the summary via the same edge gesture as management', () => {
    render(<MobileTimelogEditModal />);
    click('Zkontrolovat výkaz');
    const surface = screen.getByRole('dialog', { name: 'Souhrn výkazu' });
    fireEvent.touchStart(surface, { touches: [{ clientX: 10, clientY: 120 }] });
    fireEvent.touchMove(surface, { touches: [{ clientX: 90, clientY: 124 }] });
    fireEvent.touchEnd(surface, { changedTouches: [{ clientX: 95, clientY: 124 }], touches: [] });
    expect(screen.getByRole('dialog', { name: 'Evidence hodin' })).toBeVisible();
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);
  });

  it('keeps the original reviewed version and typed draft when the same report is refreshed in the background', async () => {
    vi.useFakeTimers();
    testState.editingTimelog = { ...testState.editingTimelog!, supabaseId: 'report-1', updatedAt: 'v1' };
    const view = render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'My unsaved draft' } });

    testState.editingTimelog = { ...testState.editingTimelog!, note: 'Another writer', updatedAt: 'v2' };
    view.rerender(<MobileTimelogEditModal />);
    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('My unsaved draft');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(testMocks.saveTimelog).toHaveBeenCalledWith(expect.objectContaining({ note: 'My unsaved draft', updatedAt: 'v1' }));
  });

  it('preserves typed content after a conflict until the user explicitly reloads the current version', async () => {
    vi.useFakeTimers();
    syncEditingTimelogUpdates();
    testState.editingTimelog = { ...testState.editingTimelog!, supabaseId: 'report-1', updatedAt: 'v1' };
    const current = { ...testState.editingTimelog, note: 'Another writer', travel: travelOn('2026-07-13', 18), updatedAt: 'v2' };
    testMocks.saveTimelog.mockRejectedValueOnce(new Error('Výkaz se mezitím změnil.'));
    testMocks.reloadTimelogForEditor
      .mockRejectedValueOnce(new Error('Výkaz se během načítání změnil. Načtěte aktuální verzi znovu.'))
      .mockResolvedValueOnce(current);
    render(<MobileTimelogEditModal />);

    enterPersonalTravel('42');
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'My unsaved draft' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByText('42 km · 294 Kč')).toBeVisible();
    expect(testMocks.setEditingTimelog).not.toHaveBeenCalledWith(null);
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se mezitím změnil.');
    expect(testMocks.reloadTimelogForEditor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Načíst aktuální verzi' }));
    await act(async () => { await Promise.resolve(); });

    expect(testMocks.reloadTimelogForEditor).toHaveBeenCalledWith(expect.objectContaining({ note: 'My unsaved draft', travel: travelOn('2026-07-13', 42), updatedAt: 'v1' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se během načítání změnil.');
    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByText('42 km · 294 Kč')).toBeVisible();
    expect(testState.editingTimelog).toMatchObject({ note: 'My unsaved draft', travel: travelOn('2026-07-13', 42), updatedAt: 'v1' });
    fireEvent.click(screen.getByRole('button', { name: 'Načíst aktuální verzi' }));
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('Another writer');
    expect(screen.getByText('18 km · 126 Kč')).toBeVisible();
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(current);
  });

  it('makes reload available after a submit conflict while keeping the reviewed draft', async () => {
    vi.useFakeTimers();
    testMocks.saveTimelog.mockRejectedValueOnce(new Error('Výkaz se mezitím změnil.'));
    render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'My unsaved draft' } });
    const confirmation = screen.getByRole('dialog', { name: 'Souhrn výkazu' });
    await act(async () => {
      fireEvent.click(within(confirmation).getByRole('button', { name: 'Odeslat ke schválení' }));
      await Promise.resolve();
    });

    expect(screen.queryByRole('dialog', { name: 'Souhrn výkazu' })).not.toBeInTheDocument();
    openReview();
    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('My unsaved draft');
    expect(screen.getByRole('alert')).toHaveTextContent('Výkaz se mezitím změnil.');
    expect(screen.getByRole('button', { name: 'Načíst aktuální verzi' })).toBeVisible();
  });

  it('retires edits and pending callbacks when the same report becomes read-only externally', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    const view = render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Pending draft' } });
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
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Not submitted' } });
    click('Zpět na úpravy');
    click('Zavřít evidenci');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(testMocks.saveTimelog).not.toHaveBeenCalled();
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(null);
  });

  it('does not reopen a closed editor when an in-flight autosave resolves', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'In flight' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    click('Zpět na úpravy');
    click('Zavřít evidenci');
    await act(async () => { resolveSave(sent); await Promise.resolve(); });
    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(null);
  });

  it('retains newer unsaved edits when an older autosave responds and uses them in final save', async () => {
    vi.useFakeTimers();
    let resolveSave!: (report: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'First' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Latest' } });
    click('Zpět na úpravy');
    enterPersonalTravel('42');
    openReview();
    await act(async () => { resolveSave({ ...sent, updatedAt: '2026-09-23T12:00:00Z' }); await Promise.resolve(); });
    expect(testMocks.setEditingTimelog).not.toHaveBeenLastCalledWith(expect.objectContaining({ note: 'First' }));
    expect(screen.getByLabelText('Poznámka k celému výkazu')).toHaveValue('Latest');
    click('Zpět na úpravy');
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await act(async () => { await Promise.resolve(); });
    expect(testMocks.saveTimelog).toHaveBeenLastCalledWith(expect.objectContaining({ note: 'Latest', travel: travelOn('2026-07-13', 42), updatedAt: '2026-09-23T12:00:00Z' }));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    testState.cloneDependencies = false;
    testState.role = 'crew';
    testState.currentTab = 'events';
    testData.extraEvents = [];
    testData.event.endDate = '2026-07-15';
    testData.event.id = 1;
    testData.event.mealAllowanceEnabled = true;
    testData.event.supabaseId = undefined;
    testData.event.scheduleVersion = undefined;
    testData.event.freeDays = undefined;
    testMocks.saveTimelog.mockImplementation(async (report: Timelog) => report);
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

  it('opens when the timelog references the event by Supabase id', () => {
    testData.event.supabaseId = 'event-uuid-1';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      eid: 'event-uuid-1',
    };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'Evidence hodin' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TEST' })).toBeInTheDocument();
    expect(screen.getByLabelText('Od')).toHaveValue('08:00');
  });

  it('resolves the stable event UUID before a reused numeric event index', () => {
    testData.event = { ...testData.event, id: 7, supabaseId: 'event-uuid-1' };
    testData.extraEvents = [{ ...testData.event, id: 1, supabaseId: 'event-uuid-other', name: 'OTHER' }];
    testState.editingTimelog = { ...testState.editingTimelog!, eid: 1, eventSupabaseId: 'event-uuid-1' };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'TEST' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'OTHER' })).toBeNull();
  });

  it('does not use a numeric event match when the authoritative event UUID is missing', () => {
    testState.editingTimelog = { ...testState.editingTimelog!, eventSupabaseId: 'missing-event-uuid' };

    render(<MobileTimelogEditModal />);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('adopts rehydrated report and event identity without replacing newer editable fields', async () => {
    vi.useFakeTimers();
    syncEditingTimelogUpdates();
    testData.event.supabaseId = 'event-uuid-1';
    let resolveSave!: (timelog: Timelog) => void;
    testMocks.saveTimelog.mockImplementationOnce(() => new Promise<Timelog>((resolve) => { resolveSave = resolve; }));
    const view = render(<MobileTimelogEditModal />);
    openReview();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Before save' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const sent = testMocks.saveTimelog.mock.calls[0][0] as Timelog;
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Latest note' } });
    click('Zpět na úpravy');
    enterPersonalTravel('42');
    fireEvent.change(screen.getByLabelText('Poznámka ke dni'), { target: { value: 'Latest day note' } });
    const latestDays = testState.editingTimelog!.days;
    testData.event = { ...testData.event, id: 7 };
    testData.extraEvents = [{ ...testData.event, id: 1, supabaseId: 'event-uuid-other', name: 'OTHER' }];
    const identity = { id: 12, supabaseId: 'report-uuid-1', eid: 7, eventSupabaseId: 'event-uuid-1', updatedAt: '2026-09-29T12:00:00Z' };
    await act(async () => { resolveSave({ ...sent, ...identity }); await Promise.resolve(); });

    expect(testMocks.setEditingTimelog).toHaveBeenLastCalledWith(expect.objectContaining({
      ...identity, contractorProfileId: 'profile-1', note: 'Latest note', travel: travelOn('2026-07-13', 42), days: latestDays,
    }));
    view.rerender(<MobileTimelogEditModal />);
    expect(screen.getByRole('heading', { name: 'TEST' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'OTHER' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await act(async () => { await Promise.resolve(); });
    expect(testMocks.saveTimelog).toHaveBeenLastCalledWith(expect.objectContaining({
      ...identity, note: 'Latest note', travel: travelOn('2026-07-13', 42), days: latestDays,
    }));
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

    expect(screen.getByRole('heading', { name: 'Změny od CH' })).toBeVisible();
    const day = within(screen.getByRole('region', { name: 'Pondělí 13. 7.' }));
    expect(day.getByText('08:00–17:00')).toBeVisible();
    expect(day.getByText('08:00–19:00')).toBeVisible();
    expect(day.getByText('+120 min')).toBeVisible();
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

    click('Další den');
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

    click('Další den');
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

  it('keeps the Crew report note read-only and saves CrewHead correction notes separately', async () => {
    testState.role = 'crewhead';
    testState.editingTimelog = {
      ...testState.editingTimelog!,
      status: 'pending_ch',
      note: 'Crew napsal původní poznámku.',
      reviewNote: '',
    } as Timelog & { reviewNote: string };

    render(<MobileTimelogEditModal />);

    expect(screen.getByRole('heading', { name: 'Poznámka Crew k celému výkazu' })).toBeVisible();
    expect(screen.getByText('Crew napsal původní poznámku.')).toBeInTheDocument();

    selectTime('Do', '17:15');
    click('Zkontrolovat úpravy');
    fireEvent.change(screen.getByLabelText('Poznámka pro Crew'), {
      target: { value: 'Upravil jsem konec podle telefonu.' },
    });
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

  it('opens an approved report from Moje výkazy directly in a read-only summary', () => {
    testState.currentTab = 'my-timelogs';
    testState.editingTimelog = { ...testState.editingTimelog!, status: 'approved' };
    render(<MobileTimelogEditModal />);

    const summary = screen.getByRole('dialog', { name: 'Souhrn výkazu' });
    expect(within(summary).getByRole('table')).toBeInTheDocument();
    expect(within(summary).queryByRole('button', { name: 'Uložit výkaz' })).not.toBeInTheDocument();
    fireEvent.click(within(summary).getByRole('button', { name: 'Zavřít výkaz' }));
    expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null);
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
    expect(screen.getByLabelText('Od')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Přidat časový úsek' })).toBeDisabled();

    resolveSave({ ...testState.editingTimelog!, eid: testData.event.id });
    await waitFor(() => expect(testMocks.setEditingTimelog).toHaveBeenCalledWith(null));
  });
});
