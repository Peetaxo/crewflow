import React from 'react';
vi.mock('../features/events/queries/useEventListDetails', () => ({
  useEventListDetails: () => (id: number) => ({
    event: events.find(event => event.id === id), timelogs: [], contractors, receipts: [], hasExplicitRoster: true,
    crewAssignments: contractors.slice(0, 2).map(c => ({ contractorProfileId: c.profileId, name: c.name })),
  }),
}));
const sharedCardMock = vi.hoisted(() => ({ visible: false, onlyShared: false }));
vi.mock('../features/shift-workflows/useSharedApprovals', () => ({ useSharedApprovals: () => ({
  inboxFor: (reports: typeof timelogs) => ({ count: reports.length, legacy: reports, rounds: [] }),
  cards: () => sharedCardMock.visible ? <section aria-label="Společné výkazy">Výkaz k ověření pořadí</section> : null, legacyOnly: (reports: unknown[]) => sharedCardMock.onlyShared ? [] : reports, reviewSelection: () => false,
  groupsFor: () => ({ rounds: [], legacy: [] }),
}) }));
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockContext = {
  setEditingTimelog: vi.fn(),
  role: 'crewhead',
  searchQuery: '',
  timelogFilter: 'all',
  setTimelogFilter: vi.fn(),
};

const mobileMockState = {
  isMobile: false,
};

vi.mock('../hooks/use-mobile', () => ({
  useIsMobile: () => mobileMockState.isMobile,
}));

const events = [
  {
    id: 1,
    supabaseId: '00000000-0000-4000-8000-000000000101',
    name: 'Ploom Chodov',
    contactProfileId: 'profile-coo',
    job: 'JTI001',
    startDate: '2026-04-20',
    endDate: '2026-04-20',
    city: 'Praha',
    needed: 1,
    filled: 1,
    status: 'upcoming' as const,
    client: 'JTI',
  },
  {
    id: 2,
    name: 'Ploom Zlicin',
    contactProfileId: 'profile-coo',
    job: 'JTI001',
    startDate: '2026-04-21',
    endDate: '2026-04-21',
    city: 'Praha',
    needed: 1,
    filled: 1,
    status: 'upcoming' as const,
    client: 'JTI',
  },
];

const timelogs = [
  {
    id: 1,
    eid: 1,
    contractorProfileId: 'profile-1',
    days: [{ d: '2026-04-20', f: '09:00', t: '14:00', type: 'provoz' as const }],
    km: 0,
    note: '',
    status: 'draft' as const,
  },
  {
    id: 2,
    eid: 2,
    contractorProfileId: 'profile-2',
    days: [{ d: '2026-04-21', f: '09:00', t: '14:00', type: 'provoz' as const }],
    km: 0,
    note: '',
    status: 'draft' as const,
  },
];

const pendingCrewheadTimelogs = [
  {
    ...timelogs[0],
    status: 'pending_ch' as const,
  },
];
const pendingFinalApprovalForCrewheadTimelogs = [
  {
    ...timelogs[0],
    id: 20,
    status: 'pending_coo' as const,
    approvals: [{
      id: 'approval-crewhead',
      approvalRoundId: 'round-1',
      timelogId: 'timelog-20',
      approverProfileId: 'profile-crewhead',
      status: 'pending' as const,
      requestedByProfileId: 'profile-manager',
      requestedAt: '2026-08-11T10:00:00.000Z',
      resolvedAt: null,
      supersededAt: null,
      note: '',
    }],
  },
];
const pendingFinalApprovalForAnotherApproverTimelogs = [
  {
    ...timelogs[0],
    id: 21,
    status: 'pending_coo' as const,
    approvals: [{
      id: 'approval-other',
      approvalRoundId: 'round-1',
      timelogId: 'timelog-21',
      approverProfileId: 'profile-other',
      status: 'pending' as const,
      requestedByProfileId: 'profile-manager',
      requestedAt: '2026-08-11T10:00:00.000Z',
      resolvedAt: null,
      supersededAt: null,
      note: '',
    }],
  },
];
const bulkFinalApprovalTimelogs = [
  {
    ...timelogs[0],
    id: 30,
    status: 'pending_coo' as const,
    approvals: [{
      id: 'approval-coo',
      approvalRoundId: 'round-1',
      timelogId: 'timelog-30',
      approverProfileId: 'profile-coo',
      status: 'pending' as const,
      requestedByProfileId: 'profile-manager',
      requestedAt: '2026-08-11T10:00:00.000Z',
      resolvedAt: null,
      supersededAt: null,
      note: '',
    }],
  },
  {
    ...timelogs[1],
    id: 31,
    eid: 1,
    status: 'pending_coo' as const,
    approvals: [{
      id: 'approval-other-coo',
      approvalRoundId: 'round-1',
      timelogId: 'timelog-31',
      approverProfileId: 'profile-other',
      status: 'pending' as const,
      requestedByProfileId: 'profile-manager',
      requestedAt: '2026-08-11T10:00:00.000Z',
      resolvedAt: null,
      supersededAt: null,
      note: '',
    }],
  },
];
const pendingCrewConfirmationTimelogs = [
  {
    ...timelogs[0],
    days: [{ d: '2026-04-20', f: '09:00', t: '15:00', type: 'provoz' as const }],
    status: 'pending_crew_confirmation' as const,
    note: 'Upraveno po telefonu',
    crewConfirmationSnapshot: {
      changedAt: '2026-04-20T12:00:00.000Z',
      before: {
        days: [{ d: '2026-04-20', f: '09:00', t: '14:00', type: 'provoz' as const }],
        km: 0,
        note: '',
      },
    },
  },
];
const crewConfirmedAfterCorrectionTimelogs = [
  {
    ...pendingCrewConfirmationTimelogs[0],
    status: 'pending_ch' as const,
    crewConfirmationSnapshot: {
      ...pendingCrewConfirmationTimelogs[0].crewConfirmationSnapshot,
      confirmedAt: '2026-04-20T13:00:00Z',
      revisions: [{ before: pendingCrewConfirmationTimelogs[0].crewConfirmationSnapshot.before,
        after: { days: pendingCrewConfirmationTimelogs[0].days, km: 0, note: '' } }],
    },
  },
];
const sameEventTimelogs = [
  {
    ...timelogs[0],
    eid: 1,
    contractorProfileId: 'profile-1',
    days: [{ d: '2026-04-20', f: '20:00', t: '01:00', type: 'provoz' as const }],
    status: 'approved' as const,
  },
  {
    ...timelogs[1],
    eid: 1,
    contractorProfileId: 'profile-2',
    days: [{ d: '2026-04-20', f: '09:00', t: '14:00', type: 'provoz' as const }],
    status: 'approved' as const,
  },
];
const mixedMineTimelogs = [
  timelogs[0],
  {
    ...timelogs[1],
    id: 3,
    contractorProfileId: 'profile-1',
    note: 'Upraveno po telefonu',
    status: 'rejected' as const,
  },
  {
    ...timelogs[1],
    contractorProfileId: 'profile-1',
    status: 'pending_ch' as const,
  },
];
const contractors = [
  {
    id: 1,
    profileId: 'profile-1',
    name: 'Crew One',
    ii: 'CO',
    bg: '#000',
    fg: '#fff',
    tags: [],
    events: 1,
    rate: 250,
    phone: '',
    email: '',
    ico: '',
    dic: '',
    bank: '',
    city: 'Praha',
    reliable: true,
    note: '',
  },
  {
    id: 2,
    profileId: 'profile-2',
    name: 'Crew Two',
    ii: 'CT',
    bg: '#000',
    fg: '#fff',
    tags: [],
    events: 1,
    rate: 250,
    phone: '',
    email: '',
    ico: '',
    dic: '',
    bank: '',
    city: 'Praha',
    reliable: true,
    note: '',
  },
  {
    id: 3,
    profileId: 'profile-coo',
    name: 'Current COO',
    ii: 'CC',
    bg: '#000',
    fg: '#fff',
    tags: [],
    events: 1,
    rate: 250,
    phone: '',
    email: '',
    ico: '',
    dic: '',
    bank: '',
    city: 'Praha',
    reliable: true,
    note: '',
  },
  {
    id: 4,
    profileId: 'profile-other',
    name: 'Other COO',
    ii: 'OC',
    bg: '#000',
    fg: '#fff',
    tags: [],
    events: 1,
    rate: 250,
    phone: '',
    email: '',
    ico: '',
    dic: '',
    bank: '',
    city: 'Praha',
    reliable: true,
    note: '',
  },
];

const mockExternalApprovalModules = (eventRows = events) => {
  vi.doMock('../features/invoices/queries/useInvoiceApprovalsQuery', () => ({
    useInvoiceApprovalsQuery: () => ({ data: [] }),
  }));

  vi.doMock('../features/events/queries/useEventsQuery', () => ({
    useEventsQuery: () => ({ data: eventRows }),
  }));

  vi.doMock('../features/crew/services/crew.service', () => ({
    getContractors: () => contractors,
    subscribeToCrewChanges: () => vi.fn(),
  }));

  vi.doMock('../lib/app-data', () => ({
    getLocalAppState: () => ({
      timelogs,
      eventCrewAssignments: [],
      grasonEventConfirmations: [],
    }),
  }));

  vi.doMock('../features/invoices/services/approval-timelog-sync.service', () => ({
    buildApprovalTimelogPreview: vi.fn(() => []),
    applyApprovalTimelogPreview: vi.fn(),
  }));
};

function openEvent(name = 'Ploom Chodov') {
  fireEvent.click(screen.getByRole('button', { name: `Otevřít akci ${name}` }));
}

function openPerson(name = 'Crew One') {
  fireEvent.click(screen.getByRole('button', { name: `Otevřít celý výkaz – ${name}` }));
}

function backToEvent() {
  fireEvent.click(screen.getByRole('button', { name: 'Zavřít kontrolu výkazu' }));
}

describe('TimelogsView', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mobileMockState.isMobile = false;
    sharedCardMock.visible = false;
    sharedCardMock.onlyShared = false;
  });

  it('keeps the event workbook and prior approvals together when a late report is awaiting review', async () => {
    mockExternalApprovalModules();
    const eventId = events[0].supabaseId;
    const reports = [{ ...timelogs[1], eid: 1, status: 'approved' as const }, ...pendingCrewheadTimelogs]
      .map(report => ({ ...report, eventSupabaseId: eventId }));
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, timelogFilter: 'inbox' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'manager' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatuses: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Otevřít akci Ploom Chodov' }));
    expect(screen.getByRole('button', { name: /Stáhnout rozpis hodin/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Lidé' }));
    expect(screen.getByRole('button', { name: 'Schválené výkazy (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dny' }));
    expect(screen.getByRole('button', { name: 'Stáhnout rozpis hodin' })).toBeInTheDocument();
  });

  it('keeps disputed hours visible while handing off only unaffected submissions', async () => {
    mockExternalApprovalModules();
    const updateTimelogStatuses = vi.fn().mockResolvedValue([]);
    const reports = [{ ...timelogs[0], status: 'pending_ch', crewDisputedAt: '2026-11-01T10:00:00Z',
      reviewNote: 'Změna času\nCrew: Prosím ověřit.\nSkončil jsem později.' }, { ...timelogs[1], eid: 1, status: 'pending_ch' }];
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, timelogFilter: 'inbox' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'manager' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatuses }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    openEvent();
    await waitFor(() => expect(screen.getByText('Nesouhlas crew')).toBeVisible());
    openPerson();
    expect(screen.getByText(/Prosím ověřit.*Skončil jsem později/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Schválit a poslat COO' })).toBeNull();
    backToEvent();
    fireEvent.click(screen.getByRole('button', { name: 'Předat 1 výkaz COO' }));
    await waitFor(() => expect(updateTimelogStatuses).toHaveBeenCalledWith([2], 'ch', expect.anything()));
  });

  it('opens an individual report from Po lidech in the same review dialog', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => mockContext,
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: timelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Po lidech' }));
    fireEvent.click(screen.getByRole('button', { name: 'Crew One' }));
    const dialog = screen.getByRole('dialog', { name: 'Kontrola výkazu' });
    expect(dialog).toHaveAccessibleDescription(/Crew One · Ploom Chodov/);
    expect(within(dialog).getByText('Provoz')).toBeVisible();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Po lidech', pressed: true })).toBeInTheDocument();
  });

  it('groups all timelogs by event instead of job number', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => mockContext,
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: timelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView />);

    expect(screen.getByRole('heading', { name: 'Schvalování' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Čeká na mě/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Po akci' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Po Job Number' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Ploom Chodov').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ploom Zlicin').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Otevřít akci Ploom Chodov' }));
    expect(screen.getByRole('button', { name: 'Dny', pressed: true })).toBeInTheDocument();
    expect(screen.queryByText('Ploom Zlicin')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Zobrazení výkazů' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na schvalování' }));
    expect(screen.getByText('Ploom Zlicin')).toBeInTheDocument();
  });

  it('keeps the queue total visible while searching and separates decision and archive controls', async () => {
    mockExternalApprovalModules();
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({ ...mockContext, timelogFilter: 'inbox', searchQuery: 'missing person' }),
    }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'manager' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewheadTimelogs }),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    expect(screen.getByRole('button', { name: 'Čeká na mě (1)', pressed: true })).toBeInTheDocument();
    expect(screen.getByText('Žádné záznamy pro tento filtr')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Období a stav výkazů' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Všechny výkazy' }));
    expect(mockContext.setTimelogFilter).toHaveBeenCalledWith('all');
  });

  it('does not show an empty state when all visible reports use shared cards', async () => {
    sharedCardMock.visible = true;
    sharedCardMock.onlyShared = true;
    mockExternalApprovalModules();
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => mockContext }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-coo' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: timelogs }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    expect(screen.getByRole('region', { name: 'Společné výkazy' })).toBeInTheDocument();
    expect(screen.queryByText('Žádné záznamy pro tento filtr')).not.toBeInTheDocument();
  });

  it('does not expose CrewHead handoff controls to COO', async () => {
    const updateTimelogStatus = vi.fn().mockResolvedValue({ ...pendingCrewheadTimelogs[0], status: 'pending_coo' });
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
        timelogFilter: 'pending_ch',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewheadTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus,
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView />);
    openEvent();
    openPerson();

    expect(screen.queryByRole('button', { name: 'Schválit za CH' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vrátit k opravě' })).not.toBeInTheDocument();
    expect(updateTimelogStatus).not.toHaveBeenCalled();
  });

  it('labels the personal reports consistently for crew', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: mixedMineTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    expect(screen.getByRole('heading', { name: 'Moje výkazy' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Moje timelogy' })).not.toBeInTheDocument();
  });

  it('shows the monthly list and a status filter that updates its visible count', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => {
      const [timelogFilter, setTimelogFilter] = React.useState('all');
      return { ...mockContext, role: 'crew', timelogFilter, setTimelogFilter };
    } }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: mixedMineTimelogs }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView scope="mine" />);

    expect(screen.getByText('Duben 2026')).toBeInTheDocument();
    expect(screen.getByText('3 výkazy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Po měsících' })).not.toBeInTheDocument();
    const filter = screen.getByRole('combobox', { name: 'Stav výkazů' });
    fireEvent.change(filter, { target: { value: 'pending_ch' } });
    expect(screen.getByText('1 výkaz')).toBeInTheDocument();
    expect(screen.queryByText('Vráceno k opravě')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Předchozí měsíc výkazů' }));
    expect(screen.getByText('Březen 2026')).toBeInTheDocument();
    expect(screen.getByText('Žádné záznamy pro tento filtr')).toBeInTheDocument();
  });

  it.each([true, false])('opens exact monthly reward contributions and clears the overview filter (mobile=%s)', async (mobile) => {
    mobileMockState.isMobile = mobile;
    mockExternalApprovalModules();
    const day = (date: string, from = '09:00', to = '11:00') => ({ d: date, f: from, t: to, type: 'provoz' as const });
    const earned = { ...timelogs[0], status: 'paid' as const, km: 10, days: [day('2026-03-31'), day('2026-04-01')] };
    const pending = { ...timelogs[1], contractorProfileId: 'profile-1', status: 'pending_coo' as const, days: [day('2026-04-02', '09:00', '10:00')] };
    const other = { ...earned, id: 8, contractorProfileId: 'someone-else' };
    const future = { ...earned, id: 9, days: [day('2026-05-01', '09:00', '12:00')], km: 0 };
    const reports = [earned, pending, future, other, { ...pending, id: 10, status: 'pending_crew_confirmation' as const }];
    let now = new Date(2026, 3, 30);
    vi.doMock('../features/crew/queries/useCrewClock', () => ({ useCrewClock: () => now }));
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => {
      const [timelogFilter, setTimelogFilter] = React.useState('overview-earned');
      return { ...mockContext, role: 'crew', timelogFilter, setTimelogFilter };
    } }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors, events }) }));
    const { default: TimelogsView } = await import('./TimelogsView');
    const view = render(<TimelogsView scope="mine" />);
    const combo = () => screen.getByRole('combobox', { name: 'Stav výkazů' });
    expect(screen.getByText('Duben 2026')).toBeVisible();
    expect(combo()).toHaveValue('overview-earned');
    expect(screen.getAllByRole('button', { name: /^Otevřít výkaz/ })).toHaveLength(1);
    expect(screen.getByText('500 Kč')).toBeVisible();
    expect(screen.getByText('2 h')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Otevřít výkaz Ploom Chodov' }));
    expect(mockContext.setEditingTimelog).toHaveBeenLastCalledWith(earned);
    fireEvent.change(combo(), { target: { value: 'overview-pending' } });
    expect(screen.getAllByRole('button', { name: /^Otevřít výkaz/ })).toHaveLength(1);
    expect(screen.getByText('250 Kč')).toBeVisible();
    expect(screen.getByText('Ploom Zlicin')).toBeVisible();

    now = new Date(2026, 4, 1);
    view.rerender(<TimelogsView scope="mine" />);
    expect(screen.getByText('Květen 2026')).toBeVisible();
    expect(screen.queryByText('Ploom Zlicin')).toBeNull();
    fireEvent.change(combo(), { target: { value: 'overview-earned' } });
    expect(screen.getByText('750 Kč')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Předchozí měsíc výkazů' }));
    expect(screen.getByText('500 Kč')).toBeVisible();
    fireEvent.change(combo(), { target: { value: 'all' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Všechny výkazy', pressed: true })).toBeVisible());
    expect(screen.getByText(/^duben 2026$/i)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Vyděláno' })).toBeNull();
  });

  it('opens every missing-hours event and updates the filtered inbox when its schedule is refreshed', async () => {
    mockExternalApprovalModules();
    const rows = events.map((event, index) => ({
      event, date: event.startDate, dates: [event.startDate], key: String(event.id), report: index === 0 ? timelogs[0] : undefined,
    }));
    let missing = rows;
    const openMissing = vi.fn();
    vi.doMock('../features/crew/queries/useCrewOverviewSchedule', () => ({ useCrewOverviewSchedule: () => ({ missing, shifts: [] }) }));
    vi.doMock('../features/timelogs/hooks/useOpenMissingHours', () => ({ useOpenMissingHours: () => openMissing }));
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => {
      const [timelogFilter, setTimelogFilter] = React.useState('overview-missing');
      return { ...mockContext, role: 'crew', timelogFilter, setTimelogFilter };
    } }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: timelogs }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors, events }) }));
    const { default: TimelogsView } = await import('./TimelogsView');
    const view = render(<TimelogsView scope="mine" />);
    expect(screen.getByRole('button', { name: 'Čeká na mě', pressed: true })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Stav výkazů' })).toHaveValue('overview-missing');
    for (const row of rows) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(row.event.name) }));
      expect(openMissing).toHaveBeenLastCalledWith(row);
    }
    missing = rows.slice(1);
    view.rerender(<TimelogsView scope="mine" />);
    expect(screen.queryByText('Ploom Chodov')).toBeNull();
    expect(screen.getByText('Ploom Zlicin')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Stav výkazů' }), { target: { value: 'inbox' } });
    await waitFor(() => expect(screen.getByRole('button', { name: /Čeká na mě/, pressed: true })).toBeVisible());
    expect(screen.queryByText('Doplnit hodiny')).toBeNull();
  });

  it('opens each compact inbox report directly in the existing editor', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();
    const reports = [mixedMineTimelogs[0], mixedMineTimelogs[1], { ...pendingCrewConfirmationTimelogs[0], id: 8 }];
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, role: 'crew', timelogFilter: 'inbox' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView scope="mine" />);

    const inbox = screen.getByRole('button', { name: 'Čeká na mě (3)', pressed: true });
    expect(screen.getByRole('heading', { name: 'K vyřízení' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Předchozí měsíc výkazů' })).not.toBeInTheDocument();
    const reportRow = (status: string) => within(screen.getByText(status, { exact: true }).closest('section')!);
    for (const status of ['Koncept', 'Vráceno k opravě', 'Čeká na tvoje potvrzení']) {
      const row = reportRow(status);
      expect(row.getAllByRole('button')).toHaveLength(1);
      expect(row.getByRole('button', { name: /^Otevřít výkaz/ })).toHaveAttribute('aria-haspopup', 'dialog');
    }

    const draft = reportRow('Koncept');
    fireEvent.click(draft.getByRole('button', { name: /^Otevřít výkaz/ }));
    expect(mockContext.setEditingTimelog).toHaveBeenLastCalledWith(reports[0]);

    const confirmation = reportRow('Čeká na tvoje potvrzení');
    fireEvent.click(confirmation.getByRole('button', { name: /^Otevřít výkaz/ }));
    expect(mockContext.setEditingTimelog).toHaveBeenLastCalledWith(reports[2]);

    fireEvent.change(screen.getByRole('combobox', { name: 'Stav výkazů' }), { target: { value: 'rejected' } });
    expect(inbox).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 výkaz')).toBeInTheDocument();
    expect(screen.queryByText('Koncept', { exact: true })).not.toBeInTheDocument();
    const returned = reportRow('Vráceno k opravě');
    fireEvent.click(returned.getByRole('button', { name: /^Otevřít výkaz/ }));
    expect(mockContext.setEditingTimelog).toHaveBeenLastCalledWith(reports[1]);
  });

  it.each([true, false])('keeps month and status controls before shared cards (mobile=%s)', async (mobile) => {
    mobileMockState.isMobile = mobile;
    sharedCardMock.visible = true;
    mockExternalApprovalModules();
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, role: 'crew' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: mixedMineTimelogs }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView scope="mine" />);
    const card = screen.getByRole('region', { name: 'Společné výkazy' });
    if (!mobile) fireEvent.click(screen.getByRole('button', { name: 'Po měsících' }));
    const month = screen.getByRole('button', { name: 'Předchozí měsíc výkazů' });
    const filter = mobile ? screen.getByRole('combobox', { name: 'Stav výkazů' }) : screen.getByRole('button', { name: 'Vše 3' });
    expect(month.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filter.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(month);
    expect(screen.getByText(/březen 2026/i)).toBeInTheDocument();
    expect(screen.getByText('Žádné záznamy pro tento filtr')).toBeInTheDocument();
  });

  it('uses the compact status filter for mobile management Schvalovani', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: timelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView />);

    expect(screen.getAllByRole('heading', { name: 'Schvalování' })).toHaveLength(1);
    await waitFor(() => expect(screen.getByText('Akce, u kterých schvaluji hodiny')).toBeVisible());
    expect(screen.getByRole('combobox', { name: 'Seskupení výkazů' })).toHaveValue('people');
    const status = screen.getByRole('combobox', { name: 'Stav výkazů' });
    expect(within(status).getByRole('option', { name: 'Koncepty (2)' })).toBeInTheDocument();
    fireEvent.change(status, { target: { value: 'draft' } });
    expect(mockContext.setTimelogFilter).toHaveBeenCalledWith('draft');
    fireEvent.click(screen.getByRole('button', { name: /Období výkazů:/ }));
    expect(screen.getByRole('button', { name: 'duben 2026' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Předchozí měsíc výkazů' }));
    expect(screen.getByRole('button', { name: 'březen 2026' })).toBeVisible();
  });

  it('keeps six actionable events compact and opens the selected detail without queue controls', async () => {
    mobileMockState.isMobile = true;
    const manyEvents = Array.from({ length: 6 }, (_, index) => ({
      ...events[1], id: index + 10, name: 'Akce ' + (index + 1), job: 'DEMO-' + index,
    }));
    mockExternalApprovalModules(manyEvents);
    const reports = manyEvents.map((event, index) => ({ ...pendingCrewheadTimelogs[0], id: index + 10, eid: event.id }));
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, timelogFilter: 'inbox' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'manager' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors, events: manyEvents }) }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    expect(screen.getByRole('button', { name: 'Čeká na mě (6)', pressed: true })).toBeInTheDocument();
    expect(await screen.findByText('6 akcí')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Otevřít akci / })).toHaveLength(6);
    openEvent('Akce 3');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Zobrazení výkazů' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Akce 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na schvalování' }));
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('keeps outstanding mobile archive rows visible and expands the older approved reports', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();
    const reports = [pendingCrewheadTimelogs[0], ...Array.from({ length: 4 }, (_, i) => ({
      ...timelogs[1], id: i + 20, eid: 1, status: 'approved',
    }))];
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => mockContext }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'manager' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: reports }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ getTimelogDependencies: () => ({ contractors, events }) }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    const group = within(screen.getByRole('region', { name: events[0].name }));
    expect(group.getByText('5 výkazů')).toBeInTheDocument();
    expect(group.getByText('Čeká na CH · 20. 4.')).toBeInTheDocument();
    expect(group.getAllByRole('button', { name: 'Crew Two' })).toHaveLength(1);
    fireEvent.click(group.getByRole('button', { name: 'Další 3 schválené výkazy', expanded: false }));
    expect(group.getAllByRole('button', { name: 'Crew Two' })).toHaveLength(4);
    fireEvent.click(group.getByRole('button', { name: 'Crew One' }));
    const dialog = screen.getByRole('dialog', { name: 'Kontrola výkazu' });
    expect(within(dialog).getByText('CH')).toBeInTheDocument();
    expect(within(dialog).getByText('Crew One')).toBeInTheDocument();
  });

  it('keeps mobile event-group timelog cards focused on the crew report details', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: sameEventTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Seskupení výkazů' }), { target: { value: 'event' } });
    expect(screen.getAllByText('Ploom Chodov')).toHaveLength(1);
    expect(screen.getByText('2 výkazy')).toBeInTheDocument();
    expect(screen.queryByText(/Praha ·/)).not.toBeInTheDocument();
    openEvent();
    fireEvent.click(screen.getByRole('button', { name: 'Lidé' }));
    fireEvent.click(screen.getByRole('button', { name: 'Schválené výkazy (2)' }));
    openPerson();
    expect(screen.getByText('Provoz')).toBeInTheDocument();
    backToEvent();
    openPerson('Crew Two');
    expect(screen.getByText('Provoz')).toBeInTheDocument();
  });

  it('leads mobile Crew Schvalovani cards with event information instead of the crew member name', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: [mixedMineTimelogs[0]] }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    expect(screen.queryByText('Crew One')).not.toBeInTheDocument();
    expect(screen.getByText('Ploom Chodov')).toBeInTheDocument();
    expect(screen.getByText(/· JTI001$/)).toBeInTheDocument();
  });

  it.each([true, false])('summarizes original reports and keeps every day available on demand (mobile=%s)', async (mobile) => {
    mobileMockState.isMobile = mobile;
    mockExternalApprovalModules();
    const report = { ...timelogs[0], days: [
      { d: '2026-04-20', f: '09:00', t: '14:00', type: 'provoz' as const },
      { d: '2026-04-21', f: '10:00', t: '16:00', type: 'instal' as const },
    ] };
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({ ...mockContext, role: 'crew' }) }));
    vi.doMock('../app/providers/useAuth', () => ({ useAuth: () => ({ currentProfileId: 'profile-1' }) }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: [report] }) }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }), updateTimelogStatus: vi.fn(),
    }));
    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView scope="mine" />);

    const card = screen.getByRole('region', { name: 'Výkaz Ploom Chodov – Crew One' });
    const summary = mobile ? card : within(card).getByRole('region', { name: 'Souhrn výkazu' });
    expect(within(summary).getByText('11 h')).toBeInTheDocument();
    expect(within(summary).getByText('2 750 Kč')).toBeInTheDocument();
    if (mobile) {
      fireEvent.click(within(card).getByRole('button', { name: /Otevřít výkaz Ploom Chodov/ }));
      expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(report);
      return;
    }
    const details = within(card).getByText('Dny výkazu (2)').closest('details');
    expect(details).not.toHaveAttribute('open');
    expect(within(card).getByText('09:00 - 14:00')).not.toBeVisible();
    fireEvent.click(within(card).getByText('Dny výkazu (2)'));
    await waitFor(() => expect(within(card).getByText('09:00 - 14:00')).toBeVisible());
    expect(within(card).getByText('10:00 - 16:00')).toBeVisible();
    fireEvent.click(within(card).getByRole('button', { name: 'Upravit' }));
    expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(report);
  });

  it('opens the report awaiting Crew confirmation directly from the mobile history', async () => {
    mobileMockState.isMobile = true;
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewConfirmationTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    fireEvent.click(screen.getByRole('button', { name: /Otevřít výkaz Ploom Chodov/ }));
    expect(screen.getByText('Čeká na tvoje potvrzení')).toBeInTheDocument();
    expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(pendingCrewConfirmationTimelogs[0]);
  });

  it('shows CrewHead that Crew confirmed a previous correction without exposing it to COO', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crewhead',
        timelogFilter: 'pending_ch',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: crewConfirmedAfterCorrectionTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    const { unmount } = render(<TimelogsView />);
    openEvent();
    openPerson();

    expect(screen.getByText('Potvrzeno Crew po úpravě')).toBeInTheDocument();
    const history = screen.getByText('Historie úprav').closest('details')!;
    expect(history.open).toBe(false);
    fireEvent.click(screen.getByText('Historie úprav'));
    expect(history.open).toBe(true);
    expect(history).toHaveTextContent('Konec14:0015:00');

    unmount();
    vi.resetModules();
    vi.clearAllMocks();
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
        timelogFilter: 'pending_ch',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: crewConfirmedAfterCorrectionTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsViewForCoo } = await import('./TimelogsView');
    render(<TimelogsViewForCoo />);
    openEvent();
    openPerson();

    expect(screen.queryByText('Potvrzeno Crew po úpravě')).not.toBeInTheDocument();
    expect(screen.getByText('Historie úprav').closest('details')?.open).toBe(false);
  });

  it('lets crew edit draft and rejected timelogs in Schvalovani', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: mixedMineTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    expect(screen.getAllByRole('button', { name: 'Upravit' })).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: 'Upravit' })[0]);

    expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: 1,
      status: 'draft',
    }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Upravit' })[1]);

    expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: 3,
      status: 'rejected',
    }));
    expect(mockContext.setEditingTimelog).not.toHaveBeenCalledWith(expect.objectContaining({
      id: 2,
      status: 'pending_ch',
    }));
  });

  it('lets Crew confirm a CrewHead correction from Schvalovani', async () => {
    const updateTimelogStatuses = vi.fn().mockResolvedValue([{
      ...pendingCrewConfirmationTimelogs[0],
      status: 'pending_ch',
    }]);
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewConfirmationTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatuses,
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    expect(screen.getAllByText('Čeká na tvoje potvrzení').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Upravit' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit a odeslat' }));

    await waitFor(() => expect(updateTimelogStatuses).toHaveBeenCalledWith([1], 'sub', {
        assertCurrent: expect.any(Function),
      currentProfileId: 'profile-1',
    }));
  });

  it('labels rejected Crew timelogs as returned for correction in mine scope', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: mixedMineTimelogs }),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView scope="mine" />);

    expect(screen.getByText('Vráceno k opravě')).toBeInTheDocument();
    expect(screen.getByText('Uprav výkaz a odešli ho znovu ke kontrole.')).toBeInTheDocument();
    const returnedNotice = screen.getByText('Důvod vrácení').parentElement?.parentElement;
    expect(returnedNotice).not.toBeNull();
    expect(within(returnedNotice as HTMLElement).queryByText('Upraveno po telefonu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Odeslat znovu' })).toBeInTheDocument();
    expect(screen.queryByText('Zamítnuto')).not.toBeInTheDocument();
  });

  it('lets CrewHead edit pending CH timelogs without exposing that edit action to COO', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crewhead',
        timelogFilter: 'pending_ch',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewheadTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    const { unmount } = render(<TimelogsView />);
    openEvent();
    openPerson();

    fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));

    expect(mockContext.setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: 1,
      status: 'pending_ch',
    }));

    unmount();
    vi.resetModules();
    vi.clearAllMocks();
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
        timelogFilter: 'pending_ch',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: pendingCrewheadTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsViewForCoo } = await import('./TimelogsView');
    render(<TimelogsViewForCoo />);
    openEvent();
    openPerson();

    expect(screen.queryByRole('button', { name: 'Upravit výkaz' })).not.toBeInTheDocument();
  });

  it('shows timelog notes to Crew but hides them from COO', async () => {
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'crew',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-1' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: mixedMineTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    const { unmount } = render(<TimelogsView scope="mine" />);

    expect(screen.getByText('"Upraveno po telefonu"')).toBeInTheDocument();

    unmount();
    vi.resetModules();
    vi.clearAllMocks();
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: mixedMineTimelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    const { default: TimelogsViewForCoo } = await import('./TimelogsView');
    render(<TimelogsViewForCoo />);

    openEvent('Ploom Zlicin');
    const returnedRow = screen.getAllByRole('button', { name: 'Otevřít celý výkaz – Crew One' })
      .find(row => row.textContent?.includes('Vráceno'));
    expect(returnedRow).toBeDefined();
    fireEvent.click(returnedRow!);
    expect(screen.queryByText('"Upraveno po telefonu"')).not.toBeInTheDocument();
  });

  it('does not show imported document timelog preview on the Schvalovani page', async () => {
    const buildApprovalTimelogPreview = vi.fn(() => [{
      id: 'approval-doc-1:0',
      status: 'ready' as const,
      reason: 'Pripraveno k aplikovani.',
      documentId: 'approval-doc-1',
      documentName: 'Safarik - 20260015.pdf',
      approvalStatusLabel: 'schvaleno',
      jobNumber: 'BTL003',
      invoiceNumber: '20260015',
      eventName: 'RunCzech',
      personName: 'Ondrej Safarik',
      matchedEvent: { ...events[0], job: 'BTL003', name: 'RunCzech' },
      matchedContractor: contractors[0],
      proposedDays: [{ d: '2026-05-16', f: '05:00', t: '13:00', type: 'instal' as const }],
      existingTimelogId: 1,
    }]);
    const approvalDocument = {
      id: 'approval-doc-1',
      source: 'powerapps_document_approval' as const,
      externalId: 'sharepoint-1',
      documentName: 'Safarik - 20260015.pdf',
      company: 'JCHP',
      jobNumber: 'BTL003',
      invoiceNumber: '20260015',
      supplierName: 'Nekdo jiny',
      approvalStatus: 'approved' as const,
      approvalStatusLabel: 'schvaleno',
      comment: 'RunCzech\nOndrej Safarik\n16.5 5:00-13:00 (8h)',
      approvers: [],
      requester: 'Petr Heitzer',
      rawPayload: null,
      matchedInvoiceId: null,
      lastSyncedAt: '2026-05-26T09:00:00Z',
    };
    const previewRow = {
      id: 'approval-doc-1:0',
      status: 'ready' as const,
      reason: 'Pripraveno k aplikovani.',
      documentId: approvalDocument.id,
      documentName: approvalDocument.documentName,
      document: approvalDocument,
      approvalStatusLabel: approvalDocument.approvalStatusLabel,
      jobNumber: approvalDocument.jobNumber,
      invoiceNumber: approvalDocument.invoiceNumber,
      eventName: 'RunCzech',
      personName: 'Ondrej Safarik',
      matchedEvent: { ...events[0], job: 'BTL003', name: 'RunCzech' },
      matchedContractor: contractors[0],
      proposedDays: [{ d: '2026-05-16', f: '05:00', t: '13:00', type: 'instal' as const }],
      existingTimelogId: 1,
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
      }),
    }));

    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));

    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: timelogs }),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatus: vi.fn(),
    }));

    vi.doMock('../features/events/queries/useEventsQuery', () => ({
      useEventsQuery: () => ({ data: events }),
    }));

    vi.doMock('../features/crew/services/crew.service', () => ({
      getContractors: () => contractors,
      subscribeToCrewChanges: () => vi.fn(),
    }));

    vi.doMock('../features/invoices/queries/useInvoiceApprovalsQuery', () => ({
      useInvoiceApprovalsQuery: () => ({ data: [approvalDocument] }),
    }));

    vi.doMock('../lib/app-data', () => ({
      getLocalAppState: () => ({
        timelogs,
        eventCrewAssignments: [],
        grasonEventConfirmations: [],
      }),
    }));

    vi.doMock('../features/invoices/services/approval-timelog-sync.service', () => ({
      buildApprovalTimelogPreview,
      applyApprovalTimelogPreview: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');

    render(<TimelogsView />);

    expect(screen.queryByText('PowerApps timelogy')).not.toBeInTheDocument();
    expect(screen.queryByText('Safarik - 20260015.pdf')).not.toBeInTheDocument();
    expect(buildApprovalTimelogPreview).not.toHaveBeenCalled();
  });

  it('keeps other COO reports readonly, excludes them from bulk approval, and passes the current identity', async () => {
    vi.doMock('../features/invoice-billing/BillingApprovalPreview', () => ({ BillingApprovalPreview: ({ onApprove }: { onApprove: (q: unknown) => void }) => <button onClick={() => onApprove({ id: '00000000-0000-4000-8000-000000000090' })}>Potvrdit serverový náhled</button> }));
    const updateTimelogStatuses = vi.fn().mockResolvedValue([]);
    mockExternalApprovalModules();

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
        timelogFilter: 'pending_coo',
      }),
    }));
    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: bulkFinalApprovalTimelogs.map((t) => ({ ...t, supabaseId: `00000000-0000-4000-8000-${String(t.id).padStart(12, '0')}`, updatedAt: '2026-04-17T10:00:00Z' })) }),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatuses,
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);

    openEvent();
    openPerson();
    expect(screen.getByText('Schvaluje: Current COO')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schválit výkaz' })).toBeEnabled();
    backToEvent();
    expect(screen.queryByRole('button', { name: 'Otevřít celý výkaz – Crew Two' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Schválit 1 výkaz k proplacení' }));
    expect(updateTimelogStatuses).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit serverový náhled' }));

    await waitFor(() => {
      expect(updateTimelogStatuses).toHaveBeenCalledWith([30], 'coo', {
        billingApproval: { quoteId: '00000000-0000-4000-8000-000000000090', targets: [expect.objectContaining({ id: '00000000-0000-4000-8000-000000000030', expectedUpdatedAt: '2026-04-17T10:00:00Z' })] },
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-coo',
      });
    });
  });

  it('shows the returned review note to management as approval history', async () => {
    mockExternalApprovalModules();
    const returnedTimelog = {
      ...timelogs[0],
      status: 'rejected' as const,
      reviewNote: 'Doplň čas ukončení.',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        ...mockContext,
        role: 'coo',
        timelogFilter: 'rejected',
      }),
    }));
    vi.doMock('../app/providers/useAuth', () => ({
      useAuth: () => ({ currentProfileId: 'profile-coo' }),
    }));
    vi.doMock('../features/timelogs/queries/useTimelogsQuery', () => ({
      useTimelogsQuery: () => ({ data: [returnedTimelog] }),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      getTimelogDependencies: () => ({ contractors, events }),
      updateTimelogStatuses: vi.fn(),
    }));

    const { default: TimelogsView } = await import('./TimelogsView');
    render(<TimelogsView />);
    openEvent();
    openPerson();

    expect(screen.getByText('Důvod vrácení')).toBeInTheDocument();
    expect(screen.getByText('Doplň čas ukončení.')).toBeInTheDocument();
  });
});
