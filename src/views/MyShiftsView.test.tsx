import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contractor, Event, EventCrewAssignment, Timelog, TimelogDay } from '../types';
import MyShiftsView from './MyShiftsView';

const data = vi.hoisted(() => ({ role: 'crew', searchQuery: '', events: [] as Event[], timelogs: [] as Timelog[], contractors: [] as Contractor[],
  assignments: [] as EventCrewAssignment[],
  setCurrentTab: vi.fn(), setEditingTimelog: vi.fn(), setTimelogFilter: vi.fn(), setSelectedEventId: vi.fn(), setEventTab: vi.fn() }));
vi.mock('../features/notifications/NotificationCenter', () => ({ NotificationBell: () => <button>Upozornění</button> }));

vi.mock('../app/providers/useAuth', () => ({
  useAuth: () => ({ currentProfileId: 'crew-1', profile: { firstName: 'Petr' } }),
}));
vi.mock('../context/useAppContext', () => ({
  useAppContext: () => ({
    role: data.role,
    darkMode: false,
    searchQuery: data.searchQuery,
    setCurrentTab: data.setCurrentTab,
    setEditingTimelog: data.setEditingTimelog,
    setEventTab: data.setEventTab,
    setSelectedEventId: data.setSelectedEventId,
    setTimelogFilter: data.setTimelogFilter,
    setSettingsSection: vi.fn(),
  }),
}));
vi.mock('../features/events/queries/useEventsQuery', () => ({ useEventsQuery: () => ({ data: data.events }) }));
vi.mock('../features/events/queries/useEventListDetails', () => ({
  useEventListDetails: () => (eventId: number | string) => {
    const event = data.events.find(item => item.id === eventId || item.supabaseId === eventId);
    const crewAssignments = data.assignments.filter(assignment => assignment.eventId === event?.id);
    return { crewAssignments, hasExplicitRoster: crewAssignments.length > 0 };
  },
}));
vi.mock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: data.timelogs }) }));
vi.mock('../features/crew/services/crew.service', () => ({
  getContractors: () => data.contractors,
  subscribeToCrewChanges: () => () => undefined,
}));
vi.mock('../features/projects/services/projects.service', () => ({
  getProjects: () => [],
  subscribeToProjectChanges: () => () => undefined,
}));
const createEvent = (overrides: Partial<Event> = {}): Event => ({
  id: 1,
  supabaseId: `event-uuid-${overrides.id ?? 1}`,
  name: 'Veletrh',
  job: '',
  startDate: '2999-04-20',
  endDate: '2999-04-30',
  startTime: '14:00',
  endTime: '18:00',
  scheduleVersion: 2,
  city: 'Praha',
  needed: 1,
  filled: 1,
  status: 'upcoming',
  client: 'Klient',
  ...overrides,
});
const day = (d: string, f = '09:00'): TimelogDay => ({ d, f, t: '18:00', type: 'provoz' });
const createTimelog = (eid: number, days: TimelogDay[]): Timelog => ({
  id: eid,
  eid,
  contractorProfileId: 'crew-1',
  days,
  km: 0,
  note: '',
  status: 'draft',
});

describe('MyShiftsView next shift', () => {
  beforeEach(() => {
    data.role = 'crew';
    data.searchQuery = '';
    data.contractors = [];
    data.assignments = [];
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2999, 3, 20, 0, 30));
    data.events = [createEvent()];
    data.timelogs = [];
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each(['crew', 'crewhead', 'coo'])('places notifications in My Shifts only when it is the overview for %s', role => {
    data.role = role;
    render(<MyShiftsView />);
    expect(Boolean(screen.queryByRole('button', { name: 'Upozornění' }))).toBe(role === 'crew');
  });

  it('uses the official shift and keeps entered evidence out of the upcoming schedule', () => {
    data.events = [createEvent({ startDate: '2999-04-21', endDate: '2999-04-21', job: 'JTI001' }),
      createEvent({ id: 2, name: 'Večerní gala', job: 'GAL018', startDate: '2999-04-22', endDate: '2999-04-22' })];
    data.assignments = data.events.map(event => ({ eventId: event.id, contractorProfileId: 'crew-1', name: 'Petr' }));
    data.timelogs = [createTimelog(1, [day('2999-04-21', '20:30')])];
    render(<MyShiftsView />);
    const main = screen.getByRole('region', { name: 'Veletrh' });
    expect(main).toHaveTextContent('14:00–18:00');
    expect(main).not.toHaveTextContent('20:30');
    const next = screen.getByRole('button', { name: /Další směna Večerní gala/ });
    expect(next).toHaveTextContent('22. 4. · 14:00–18:00 · GAL018');
    fireEvent.click(next);
    expect(data.setSelectedEventId).toHaveBeenCalledWith('event-uuid-2');
  });

  it.each([
    { client: 'NextLevel s.r.o.', address: 'Komunardů 30' },
    { client: '', address: '' },
  ])('shows only the available client below the Crew shift title ($client)', ({ client, address }) => {
    data.events = [createEvent({ client, address })];
    data.assignments = [{ eventId: 1, contractorProfileId: 'crew-1', name: 'Petr' }];
    render(<MyShiftsView />);
    const card = screen.getByRole('region', { name: 'Veletrh' });
    const title = within(card).getByRole('heading', { name: 'Veletrh' });
    if (client) expect(title.nextElementSibling).toHaveTextContent(client);
    else expect(card.querySelector('p')).toBeNull();
    expect(card).not.toHaveTextContent(address || 'Praha');
  });

  it('offers the oldest two missing entries and the filtered destination for all', () => {
    data.events = [1, 2, 3].map(id => createEvent({ id, name: `Akce ${id}`, job: `JOB${id}`,
      startDate: `2999-04-0${id}`, endDate: `2999-04-0${id}` }));
    data.assignments = data.events.map(event => ({ eventId: event.id, contractorProfileId: 'crew-1', name: 'Petr' }));
    render(<MyShiftsView />);
    const missing = within(screen.getByRole('region', { name: 'Zapsat hodiny' }));
    expect(missing.getByText('Akce 1')).toBeVisible();
    expect(missing.getByText('Akce 2')).toBeVisible();
    expect(missing.queryByText('Akce 3')).toBeNull();
    fireEvent.click(missing.getByRole('button', { name: 'Zobrazit všechny 3 k doplnění' }));
    expect(data.setCurrentTab).toHaveBeenCalledWith('my-timelogs');
    expect(data.setTimelogFilter).toHaveBeenCalledWith('overview-missing');
  });

  describe('management personal shifts', () => {
    beforeEach(() => { data.role = 'crewhead'; });
    it('selects the event with the earliest remaining assigned date, ignoring event boundaries and past rows', () => {
      data.events.push(createEvent({ id: 2, name: 'Druhá akce', startDate: '2999-04-21' }));
      data.timelogs = [
        createTimelog(1, [day('2999-04-28'), day('2999-04-19')]),
        createTimelog(2, [day('2999-04-26'), day('2999-04-24', '10:00')]),
      ];

      render(<MyShiftsView />);

      const next = screen.getByRole('region', { name: 'Druhá akce' });
      expect(within(next).getByRole('heading', { name: 'Druhá akce' })).toBeInTheDocument();
      expect(next).toHaveTextContent('24. 4. · 10:00–18:00');
    });

    it('orders assigned clocks numerically across events on the same date', () => {
      data.events.push(createEvent({ id: 2, name: 'Ranní akce', startTime: '20:00' }));
      data.timelogs = [createTimelog(1, [day('2999-04-25', '10:00')]), createTimelog(2, [day('2999-04-25', '9:00')])];

      render(<MyShiftsView />);

      const next = screen.getByRole('region', { name: 'Ranní akce' });
      expect(within(next).getByText('9:00–18:00')).toBeInTheDocument();
    });

    it('shows an undetermined clock for a dated assignment with no time', () => {
      data.timelogs = [createTimelog(1, [day('2999-04-25', '')])];

      render(<MyShiftsView />);

      const next = screen.getByRole('region', { name: 'Veletrh' });
      expect(within(next).getByText('Čas zatím neurčen')).toBeInTheDocument();
      expect(next).not.toHaveTextContent('14:00');
    });

    it.each([
      { days: [] },
      { days: [day('2999-04-19')] },
      { days: [day('')] },
    ])('does not invent a next shift without remaining dated assignments ($days)', ({ days }) => {
      data.timelogs = [createTimelog(1, days)];

      render(<MyShiftsView />);

      expect(screen.getByRole('region', { name: 'Zatím žádná směna' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Všechny moje výkazy', expanded: false }));
      expect(screen.getByRole('button', { name: 'Rozpracované1' })).toBeInTheDocument();
    });

    it('renders without crashing when the only assigned future date is malformed', () => {
      data.timelogs = [createTimelog(1, [day('2999-4-25 ')])];

      expect(() => render(<MyShiftsView />)).not.toThrow();

      expect(screen.getByRole('region', { name: 'Zatím žádná směna' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Všechny moje výkazy', expanded: false }));
      expect(screen.getByRole('button', { name: 'Rozpracované1' })).toBeInTheDocument();
    });

    it('recognizes an assignment whose event reference is the exact UUID alias', () => {
      data.timelogs = [{ ...createTimelog(1, [day('2999-04-25')]), eid: 'event-uuid-1' as unknown as number }];

      render(<MyShiftsView />);

      const next = screen.getByRole('region', { name: 'Veletrh' });
      expect(within(next).getByText('09:00–18:00')).toBeInTheDocument();
    });

    it('retains event boundary display for legacy schedules', () => {
      data.events = [createEvent({ scheduleVersion: undefined })];
      data.timelogs = [createTimelog(1, [day('2999-04-25', '')])];

      render(<MyShiftsView />);

      const next = screen.getByRole('region', { name: 'Veletrh' });
      expect(within(next).getByText('14:00–18:00')).toBeInTheDocument();
    });

    it('opens the assigned day and subsequent days of the same event', () => {
      data.timelogs = [createTimelog(1, [day('2999-04-22'), day('2999-04-20'), day('2999-04-21')])];
      render(<MyShiftsView />);
      expect(screen.getByRole('heading', { name: 'Dnešní směna' })).toBeVisible();
      const main = screen.getByRole('region', { name: 'Veletrh' });
      expect(main).toHaveTextContent('9 hodin');
      fireEvent.click(within(main).getByRole('button', { name: 'Detail směny' }));
      expect(data.setCurrentTab).toHaveBeenCalledWith('events');
      expect(data.setSelectedEventId).toHaveBeenCalledWith('event-uuid-1');
      expect(data.setEventTab).toHaveBeenCalledWith('overview');
      fireEvent.click(screen.getByRole('button', { name: /Další směna Veletrh, 21. 4./ }));
      fireEvent.click(screen.getByText('Další naplánované směny (1)'));
      fireEvent.click(screen.getByRole('button', { name: /Další směna Veletrh, 22. 4./ }));
      expect(data.setSelectedEventId).toHaveBeenCalledTimes(3);
    });

  });

  it('opens returns and requests for confirmation, and keeps a disputed report visible while production resolves it', () => {
    const rejected = { ...createTimelog(1, [day('2999-04-19')]), status: 'rejected' as const, reviewNote: 'Doplň čas odchodu.' };
    const confirmation = { ...rejected, id: 2, status: 'pending_crew_confirmation' as const, reviewNote: 'Zkontroluj čas.' };
    const dispute = { ...rejected, id: 3, status: 'pending_ch' as const, crewDisputedAt: '2999-04-20T14:00:00Z' };
    data.timelogs = [rejected, confirmation, dispute];
    render(<MyShiftsView />);
    const alerts = within(screen.getByRole('region', { name: 'Výkazy k dořešení' }));
    fireEvent.click(alerts.getByRole('button', { name: /výkaz k opravě.*Doplň čas odchodu/ }));
    expect(data.setEditingTimelog).toHaveBeenLastCalledWith(rejected);
    fireEvent.click(alerts.getByRole('button', { name: /výkaz k potvrzení/ }));
    expect(data.setEditingTimelog).toHaveBeenLastCalledWith(confirmation);
    fireEvent.click(alerts.getByRole('button', { name: /Nesouhlas s úpravou/ }));
    expect(data.setTimelogFilter).toHaveBeenLastCalledWith('pending_ch');
    expect(data.setEditingTimelog).toHaveBeenLastCalledWith(dispute);
  });

  it('prices work in its own month and groups earned income by Czech months, quarters, and years', async () => {
    data.contractors = [{ profileId: 'crew-1', rate: 100, name: 'Petr' } as Contractor];
    data.events = [createEvent({ mealAllowanceEnabled: true })];
    const earned: Timelog = {
      ...createTimelog(1, [{ ...day('2999-03-31', '22:00'), t: '06:00', meal: 'obed' }, { ...day('2999-04-01'), t: '12:00' }]),
      status: 'invoiced', km: 10,
    };
    data.timelogs = [
      earned,
      { ...createTimelog(1, [{ ...day('2999-04-04'), t: '11:00' }]), id: 2, status: 'pending_coo' },
      { ...createTimelog(1, [{ ...day('2998-04-04'), t: '10:00' }]), id: 3, status: 'paid' },
      { ...earned, contractorProfileId: 'other' },
    ];
    render(<MyShiftsView />);
    const month = within(screen.getByRole('region', { name: 'Odměna za duben' }));
    expect(screen.queryByRole('button', { name: 'Všechny moje výkazy' })).toBeNull();
    fireEvent.click(month.getByRole('button', { name: /Vyděláno\s+300\s+Kč/ }));
    expect(data.setCurrentTab).toHaveBeenCalledWith('my-timelogs');
    expect(data.setTimelogFilter).toHaveBeenLastCalledWith('overview-earned');
    fireEvent.click(month.getByRole('button', { name: /Ke\s+schválení\s+200\s+Kč/ }));
    expect(data.setTimelogFilter).toHaveBeenLastCalledWith('overview-pending');
    const chart = within(screen.getByRole('region', { name: 'Příjmy za období' }));
    expect(chart.getByRole('button', { name: /duben\s+2999,\s+300\s+Kč/, pressed: true })).toBeVisible();
    fireEvent.click(chart.getByRole('button', { name: /březen\s+2999,\s+1\s+106\s+Kč/ }));
    expect(chart.getByText('březen 2999')).toBeVisible();
    expect(chart.getByText('1 106 Kč')).toBeVisible();
    fireEvent.click(chart.getByRole('button', { name: 'Kvartály' }));
    expect(chart.getByRole('button', { name: /2\.\s+čtvrtletí\s+2999,\s+300\s+Kč/, pressed: true })).toBeVisible();
    expect(chart.getByRole('button', { name: /1\.\s+čtvrtletí\s+2999,\s+1\s+106\s+Kč/ })).toBeVisible();
    fireEvent.click(chart.getByRole('button', { name: 'Roky' }));
    expect(chart.getByRole('button', { name: /2999,\s+1\s+406\s+Kč/, pressed: true })).toBeVisible();
    fireEvent.click(chart.getByRole('button', { name: /2998,\s+100\s+Kč/ }));
    expect(chart.getByText('100 Kč')).toBeVisible();
  });

  it('keeps searchable reports available to management in personal shifts', () => {
    data.role = 'crewhead';
    data.timelogs = [createTimelog(1, [day('2999-04-19')])];
    const view = render(<MyShiftsView />);
    const toggle = screen.getByRole('button', { name: 'Všechny moje výkazy', expanded: false });
    const chart = screen.getByRole('region', { name: 'Příjmy za období' });
    expect(chart.parentElement?.lastElementChild).toBe(chart);
    expect(screen.queryByRole('region', { name: 'Výkazy' })).toBeNull();
    data.searchQuery = 'veletrh';
    view.rerender(<MyShiftsView />);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = within(screen.getByRole('region', { name: 'Výkazy' }));
    expect(list.getByText('Veletrh')).toBeInTheDocument();
    expect(chart.parentElement?.lastElementChild).toBe(chart);
  });

  it('distinguishes an empty income history from a report with an unknown hourly rate', () => {
    const view = render(<MyShiftsView />);
    expect(screen.getByText('Zatím nemáš žádný schválený příjem.')).toBeVisible();
    data.timelogs = [{ ...createTimelog(1, [day('2999-04-19')]), status: 'approved' }];
    view.rerender(<MyShiftsView />);
    expect(screen.getByText('Částku nelze určit bez hodinové sazby.')).toBeVisible();
    expect(screen.queryByRole('group', { name: 'Příjmy v korunách podle období' })).toBeNull();
  });
});
