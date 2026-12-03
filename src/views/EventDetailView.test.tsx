import React from 'react';
vi.mock('../features/shift-workflows/useSharedApprovals', () => ({ useSharedApprovals: () => ({
  cards: () => null, legacyOnly: (reports: unknown[]) => reports, reviewSelection: () => false,
  groupsFor: () => ({ rounds: [], legacy: [] }),
}) }));
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('framer-motion', () => ({
  motion: {
    div: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ children, ...props }, ref) => <div ref={ref} {...props}>{children}</div>),
  },
}));

vi.mock('../features/billing-groups/EventBillingSection', () => ({
  default: () => <div data-testid="legacy-event-billing-editor" />,
}));

const authMockState = vi.hoisted(() => ({ currentProfileId: 'profile-1' as string | null }));

vi.mock('../app/providers/useAuth', () => ({
  useAuth: () => authMockState,
}));

const composeCrewMessage = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@capacitor/core', async (load) => {
  const actual = await load<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isPluginAvailable: (name: string) =>
      name === 'CrewMessages' || actual.Capacitor.isPluginAvailable(name) },
    registerPlugin: (name: string, implementations?: Parameters<typeof actual.registerPlugin>[1]) =>
      name === 'CrewMessages' ? { compose: composeCrewMessage } : actual.registerPlugin(name, implementations),
  };
});

const setEditingTimelog = vi.fn();
const setSelectedEventId = vi.fn();
const updateTimelogStatus = vi.fn();
const requestEventWithdrawalMock = vi.fn();
const mobileMockState = vi.hoisted(() => ({ isMobile: false }));
const invoiceApprovalSyncMockState = vi.hoisted(() => ({ eventDocuments: [] as unknown[] }));
const crewRatingsMockState = vi.hoisted(() => ({
  getCrewRatingsForEvent: vi.fn(() => [] as unknown[]),
  upsertCrewRating: vi.fn(),
}));

vi.mock('../hooks/use-mobile', () => ({
  useIsMobile: () => mobileMockState.isMobile,
}));

vi.mock('../features/invoices/services/invoice-approval-sync.service', () => ({
  getEventApprovalDocuments: () => invoiceApprovalSyncMockState.eventDocuments,
}));

vi.mock('../features/crew/services/crew-ratings.service', () => ({
  getCrewRatingsForEvent: crewRatingsMockState.getCrewRatingsForEvent,
  upsertCrewRating: crewRatingsMockState.upsertCrewRating,
}));

type MockEventMapPreviewProps = {
  address?: string | null;
  locationLat?: number | null;
  locationLng?: number | null;
};

const eventMapPreviewMock = vi.hoisted(() => vi.fn());

vi.mock('../features/events/components/EventMapPreview', () => ({
  default: (props: MockEventMapPreviewProps) => {
    eventMapPreviewMock(props);

    return (
      <div
        data-testid="event-map-preview"
        data-address={props.address ?? ''}
        data-location-lat={props.locationLat ?? ''}
        data-location-lng={props.locationLng ?? ''}
      />
    );
  },
}));

const event = {
  id: 1,
  supabaseId: 'event-uuid-1',
  name: 'TEST',
  job: 'JTI001',
  startDate: '2026-04-16',
  endDate: '2026-04-17',
  city: '',
  needed: 1,
  filled: 1,
  status: 'past' as const,
  client: 'NextLevel s.r.o.',
  showDayTypes: false,
};

const timelog = {
  id: 7,
  eid: 1,
  contractorProfileId: 'profile-1',
  days: [{ d: '2026-04-17', f: '05:00', t: '17:00', type: 'provoz' as const }],
  km: 0,
  note: '',
  status: 'draft' as const,
};

const pendingApprovalTimelog = {
  id: 8, supabaseId: '00000000-0000-4000-8000-000000000008', updatedAt: '2026-04-17T10:00:00Z',
  eid: 1,
  contractorProfileId: 'profile-2',
  days: [{ d: '2026-04-17', f: '09:00', t: '15:00', type: 'provoz' as const }],
  km: 0,
  note: '',
  status: 'pending_coo' as const,
};

const pendingCrewheadTimelog = {
  ...pendingApprovalTimelog,
  id: 9,
  status: 'pending_ch' as const,
};

const contractor = {
  id: 1,
  profileId: 'profile-1',
  name: 'Petr Heitzer',
  ii: 'PH',
  bg: '#dbeafe',
  fg: '#1d4ed8',
  tags: [],
  events: 1,
  rate: 99,
  phone: '',
  email: '',
  ico: '',
  dic: '',
  bank: '',
  city: '',
  reliable: true,
  note: '',
};

const applicant = {
  ...contractor,
  id: 2,
  profileId: 'profile-2',
  name: 'Jana Nova',
  ii: 'JN',
};

describe('EventDetailView', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.clearAllMocks();
    mobileMockState.isMobile = false;
    invoiceApprovalSyncMockState.eventDocuments = [];
    crewRatingsMockState.getCrewRatingsForEvent.mockReset();
    crewRatingsMockState.getCrewRatingsForEvent.mockReturnValue([]);
    crewRatingsMockState.upsertCrewRating.mockReset();
    eventMapPreviewMock.mockClear();
    requestEventWithdrawalMock.mockReset();
    requestEventWithdrawalMock.mockResolvedValue(undefined);
    authMockState.currentProfileId = 'profile-1';
    vi.doUnmock('../features/invoices/queries/useInvoiceApprovalsQuery');
    vi.doMock('../features/invoices/queries/useInvoiceApprovalsQuery', () => ({
      useInvoiceApprovalsQuery: () => ({ data: [] }),
    }));
  });

  it('refreshes the event detail when timelog data changes', async () => {
    let timelogChangeListener: (() => void) | null = null;
    const getEventDetailData = vi.fn(() => ({
      event: { ...event, status: 'upcoming' as const },
      timelogs: [timelog],
      contractors: [contractor],
      receipts: [],
      applications: [],
      crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
    }));

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData,
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn((listener: () => void) => {
        timelogChangeListener = listener;
        return () => undefined;
      }),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { rerender } = render(<EventDetailView />);
    expect(screen.queryByRole('button', { name: 'Stáhnout rozpis hodin' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zpet na Akce' })).toBeInTheDocument();
    rerender(<EventDetailView backLabel="Zpět na projekt" />);
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na projekt' }));
    expect(setSelectedEventId).toHaveBeenCalledWith(null);
    rerender(<EventDetailView />);
    expect(screen.queryByTestId('legacy-event-billing-editor')).not.toBeInTheDocument();

    const initialLoadCount = getEventDetailData.mock.calls.length;

    await act(async () => {
      timelogChangeListener?.();
    });

    expect(getEventDetailData.mock.calls.length).toBeGreaterThan(initialLoadCount);
  });

  it('renders an info-first mobile Crew event detail with floating evidence action', async () => {
    mobileMockState.isMobile = true;
    const upcomingAssignedEvent = {
      ...event,
      status: 'upcoming' as const,
      startDate: '2026-07-29',
      endDate: '2026-08-01',
      startTime: '08:00',
      endTime: '17:00',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: upcomingAssignedEvent,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: upcomingAssignedEvent.id, eventSupabaseId: upcomingAssignedEvent.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses: updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { container } = render(<EventDetailView />);
    expect(screen.queryByTestId('legacy-event-billing-editor')).not.toBeInTheDocument();

    expect(container.querySelector('.nodu-mobile-event-detail')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TEST' })).toBeInTheDocument();
    expect(screen.getByText('Jsi přiřazen')).toBeInTheDocument();
    expect(screen.queryByText('Nadcházející')).not.toBeInTheDocument();
    expect(container.querySelector('.nodu-mobile-event-topbar')).not.toHaveTextContent('Jsi přiřazen');
    expect(container.querySelector('.nodu-mobile-event-hero')).toHaveTextContent('Jsi přiřazen');
    expect(screen.queryByText('Moje výkazy')).not.toBeInTheDocument();
    expect(screen.getByText('Přiřazená crew')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Napsat crew' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Evidence práce' })).toBeInTheDocument();
    const swipeSurface = container.querySelector('.nodu-mobile-event-swipe-surface');
    const floatingPanel = container.querySelector<HTMLElement>('.nodu-mobile-event-floating-panel');
    expect(swipeSurface).not.toContainElement(floatingPanel);
    expect(screen.getByText('Rozpracované')).toBeInTheDocument();
    expect(screen.queryByText('v evidenci')).not.toBeInTheDocument();
    expect(screen.queryByText(/Prirazena Crew/)).not.toBeInTheDocument();
    expect(crewRatingsMockState.getCrewRatingsForEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Evidence práce' }));

    expect(setEditingTimelog).toHaveBeenCalledWith(timelog);
  });

  it('opens existing mobile Crew evidence even after it has moved into approval', async () => {
    mobileMockState.isMobile = true;
    const submittedOwnTimelog = {
      ...timelog,
      status: 'pending_coo' as const,
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [submittedOwnTimelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    const evidenceButton = screen.getByRole('button', { name: 'Evidence práce' });
    expect(evidenceButton).toBeEnabled();

    fireEvent.click(evidenceButton);

    expect(setEditingTimelog).toHaveBeenCalledWith(submittedOwnTimelog);
  });

  it('returns from mobile event detail after a left-edge swipe', async () => {
    mobileMockState.isMobile = true;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const listen = vi.spyOn(window, 'addEventListener');
    const { container } = render(<EventDetailView />);
    const touchListeners = listen.mock.calls.filter(([name]) => name === 'touchstart' || name === 'touchmove');
    listen.mockRestore();
    for (const [, , options] of touchListeners) expect(options).toMatchObject({ passive: true });
    const mobileDetail = container.querySelector('.nodu-mobile-event-detail');
    const mobileSwipeEdge = container.querySelector('.nodu-mobile-event-swipe-edge');
    const mobileSwipeSurface = container.querySelector('.nodu-mobile-event-swipe-surface');

    expect(mobileDetail).toBeInTheDocument();
    expect(mobileSwipeEdge).toBeInTheDocument();
    expect(mobileSwipeSurface).toBeInTheDocument();

    fireEvent.touchStart(mobileDetail!, {
      touches: [{ clientX: 16, clientY: 260 }],
    });
    const scrolling = fireEvent.touchMove(mobileDetail!, {
      touches: [{ clientX: 22, clientY: 237 }],
    });
    expect(scrolling).toBe(true);
    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '0px' });
    expect(mobileSwipeSurface).not.toHaveClass('nodu-mobile-event-swipe-surface--dragging');

    fireEvent.touchStart(mobileSwipeEdge!, {
      touches: [{ clientX: 8, clientY: 160 }],
    });
    const horizontalSwipe = fireEvent.touchMove(mobileSwipeEdge!, {
      touches: [{ clientX: 44, clientY: 162 }],
    });

    expect(horizontalSwipe).toBe(true);
    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '36px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.touchStart(window, {
      touches: [{ clientX: 18, clientY: 220 }],
    });
    fireEvent.touchMove(window, {
      touches: [{ clientX: 72, clientY: 222 }],
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '54px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.touchEnd(window, {
      changedTouches: [{ clientX: 104, clientY: 224 }],
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '390px' });
    expect(mobileSwipeSurface).toHaveClass('nodu-mobile-event-swipe-surface--closing');
    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));

    setSelectedEventId.mockClear();

    fireEvent.touchStart(mobileSwipeEdge!, {
      touches: [{ clientX: 8, clientY: 160 }],
    });
    fireEvent.touchMove(mobileSwipeEdge!, {
      touches: [{ clientX: 96, clientY: 164 }],
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '88px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.touchEnd(mobileSwipeEdge!, {
      changedTouches: [{ clientX: 96, clientY: 164 }],
    });

    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));

    setSelectedEventId.mockClear();

    fireEvent.touchStart(mobileDetail!, {
      touches: [{ clientX: 128, clientY: 160 }],
    });
    fireEvent.touchEnd(mobileDetail!, {
      changedTouches: [{ clientX: 216, clientY: 164 }],
    });

    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.touchStart(mobileDetail!, {
      touches: [{ clientX: 88, clientY: 160 }],
    });
    fireEvent.touchMove(mobileDetail!, {
      touches: [{ clientX: 168, clientY: 166 }],
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '80px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.touchEnd(mobileDetail!, {
      changedTouches: [{ clientX: 168, clientY: 166 }],
    });

    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));

    setSelectedEventId.mockClear();

    fireEvent.touchStart(mobileDetail!, {
      touches: [{ clientX: 88, clientY: 160 }],
    });
    fireEvent.touchEnd(mobileDetail!, {
      changedTouches: [{ clientX: 168, clientY: 166 }],
    });

    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));

    setSelectedEventId.mockClear();

    fireEvent.pointerDown(mobileDetail!, {
      clientX: 88,
      clientY: 160,
      pointerId: 1,
      pointerType: 'mouse',
    });
    fireEvent.pointerMove(mobileDetail!, {
      clientX: 168,
      clientY: 166,
      pointerId: 1,
      pointerType: 'mouse',
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '80px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.pointerUp(mobileDetail!, {
      clientX: 168,
      clientY: 166,
      pointerId: 1,
      pointerType: 'mouse',
    });

    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));
  });

  it('keeps the mobile back button outside the edge-swipe drag layer', async () => {
    mobileMockState.isMobile = true;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { container, rerender } = render(<EventDetailView />);
    const mobileSwipeSurface = container.querySelector('.nodu-mobile-event-swipe-surface');
    const backButton = screen.getByRole('button', { name: 'Zpět na akce' });

    // A full-screen editor or portal can be above the detail in the DOM.
    fireEvent.touchStart(document.body, { touches: [{ clientX: 18, clientY: 220 }] });
    fireEvent.touchMove(document.body, { touches: [{ clientX: 92, clientY: 222 }] });
    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '0px' });

    fireEvent.touchStart(backButton, {
      touches: [{ clientX: 24, clientY: 32 }],
    });
    fireEvent.touchMove(window, {
      touches: [{ clientX: 96, clientY: 34 }],
    });

    expect(mobileSwipeSurface).toHaveStyle({ '--nodu-mobile-event-swipe-x': '0px' });
    expect(setSelectedEventId).not.toHaveBeenCalled();

    fireEvent.click(backButton);

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));
    rerender(<EventDetailView backLabel="Zpět na projekt" />);
    expect(screen.getByRole('button', { name: 'Zpět na projekt' })).toBeInTheDocument();

  });

  it('returns from mobile event detail when the browser native back gesture pops history', async () => {
    mobileMockState.isMobile = true;
    const pushStateSpy = vi.spyOn(window.history, 'pushState');

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { container } = render(<EventDetailView />);

    expect(pushStateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ noduMobileEventDetailId: 'event-uuid-1' }),
      '',
      window.location.href,
    );

    fireEvent.popState(window);

    expect(container.querySelector('.nodu-mobile-event-swipe-surface')).toHaveClass('nodu-mobile-event-swipe-surface--closing');
    expect(setSelectedEventId).not.toHaveBeenCalled();

    await waitFor(() => expect(setSelectedEventId).toHaveBeenCalledWith(null));

    pushStateSpy.mockRestore();
  });

  it('starts each mobile event at the top and keeps the crew position on a data refresh', async () => {
    mobileMockState.isMobile = true;
    let selectedId = event.supabaseId;
    let eventName = event.name;
    let refreshEvent: () => void;
    const scrollToMock = vi.fn(function (this: HTMLElement, { top }: ScrollToOptions) {
      this.scrollTop = top ?? 0;
    });
    const originalScrollTo = HTMLElement.prototype.scrollTo;

    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: scrollToMock,
    });

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: selectedId,
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: (id: string) => ({
        event: { ...event, supabaseId: id, name: eventName, status: 'upcoming' as const },
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: (listener: () => void) => {
        refreshEvent = listener;
        return () => undefined;
      },
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    try {
      const tree = () => (
        <main className="nodu-page-frame nodu-page-frame--mobile-crew">
          <EventDetailView />
        </main>
      );
      const { container, rerender } = render(tree());
      const mobileDetail = container.querySelector<HTMLElement>('.nodu-mobile-event-swipe-surface > .nodu-mobile-event-scroll')!;
      const mobilePage = container.querySelector('.nodu-page-frame--mobile-crew');

      await waitFor(() => {
        expect(scrollToMock).toHaveBeenCalledWith({ top: 0, left: 0 });
      });
      expect(scrollToMock.mock.contexts).toContain(mobileDetail);
      expect(scrollToMock.mock.contexts).not.toContain(mobilePage);
      mobileDetail.scrollTop = 465;
      mobilePage!.scrollTop = 123;
      eventName = 'Aktualizovaná akce';
      act(() => refreshEvent());

      expect(screen.getByRole('heading', { name: eventName })).toBeInTheDocument();
      expect(mobileDetail.scrollTop).toBe(465);
      expect(mobilePage!.scrollTop).toBe(123);

      selectedId = 'event-uuid-2';
      rerender(tree());
      expect(mobileDetail.scrollTop).toBe(0);
      expect(mobilePage!.scrollTop).toBe(123);
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
        configurable: true,
        value: originalScrollTo,
      });
    }
  });

  it('shows mobile event start and end separately and keeps free action panel compact', async () => {
    mobileMockState.isMobile = true;
    const multiDayEvent = {
      ...event,
      status: 'upcoming' as const,
      startDate: '2026-07-29',
      endDate: '2026-08-01',
      startTime: '08:00',
      endTime: '17:00',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [],
      getEventDetailData: () => ({
        event: multiDayEvent,
        timelogs: [],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { container } = render(<EventDetailView />);

    expect(screen.getByText('Od')).toBeInTheDocument();
    expect(screen.getByText('29. 7. 2026 · 08:00')).toBeInTheDocument();
    expect(screen.getByText('Do')).toBeInTheDocument();
    expect(screen.getByText('1. 8. 2026 · 17:00')).toBeInTheDocument();
    expect(screen.queryByText('29. 7. - 1. 8. 2026 · 08:00 - 17:00')).not.toBeInTheDocument();
    expect(screen.queryByText('Akce je volná')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Přihlásit se' })).toBeInTheDocument();
    expect(container.querySelector('.nodu-mobile-event-floating-panel--compact')).toBeInTheDocument();
  });

  it('places the map and navigation above the meeting point and contact on mobile', async () => {
    mobileMockState.isMobile = true;
    const eventWithMeeting = {
      ...event,
      city: 'Praha',
      address: 'Rohanske nabrezi 678/23, Praha',
      placeId: 'ChIJ-event-place',
      locationLat: 50.0929,
      locationLng: 14.4502,
      meetingLocation: 'H15',
      contactPerson: 'Jana Malá',
      description: '• Sraz u hlavního vstupu.\n- Po akci úklid skladu.',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor, applicant],
      getEventDetailData: () => ({
        event: eventWithMeeting,
        timelogs: [timelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name },
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    const location = within(screen.getByRole('region', { name: 'Místo a sraz' }));
    const mapPreview = location.getByTestId('event-map-preview');

    expect(eventMapPreviewMock).toHaveBeenCalledWith(expect.objectContaining({
      address: 'Rohanske nabrezi 678/23, Praha',
      locationLat: 50.0929,
      locationLng: 14.4502,
    }));
    const navigation = location.getByRole('link', { name: 'Navigovat' });
    expect(navigation).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=50.0929%2C14.4502&destination_place_id=ChIJ-event-place&dir_action=navigate',
    );
    expect(location.queryByText('Adresa')).toBeNull();
    expect(location.queryByText('Rohanske nabrezi 678/23, Praha')).toBeNull();
    const meeting = location.getByText('H15');
    const contact = location.getByRole('button', { name: 'Kontakt Jana Malá' });
    expect(mapPreview.compareDocumentPosition(navigation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(navigation.compareDocumentPosition(meeting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(meeting.compareDocumentPosition(contact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Kde se potkáme' })).not.toBeInTheDocument();
    expect(screen.queryByText('Provoz · 12.0h')).not.toBeInTheDocument();
    expect(screen.getByText('Rozpracované')).toBeInTheDocument();
    expect(screen.queryByText('0h')).not.toBeInTheDocument();

    const descriptionSection = screen.getByRole('heading', { name: 'Pokyny k akci' }).closest('section');
    expect(within(descriptionSection!).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Sraz u hlavního vstupu.', 'Po akci úklid skladu.']);
    const crewSection = screen.getByRole('heading', { name: 'Přiřazená crew' }).closest('section');

    expect(descriptionSection).not.toBeNull();
    expect(crewSection).not.toBeNull();
    expect(descriptionSection!.compareDocumentPosition(crewSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows assigned crew capacity next to the mobile assigned crew heading for Crew users', async () => {
    mobileMockState.isMobile = true;
    const capacityEvent = {
      ...event,
      status: 'upcoming' as const,
      needed: 5,
      filled: 2,
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor, applicant],
      getEventDetailData: () => ({
        event: capacityEvent,
        timelogs: [timelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name },
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    const crewSection = screen.getByRole('heading', { name: 'Přiřazená crew' }).closest('section');

    expect(crewSection).toHaveTextContent('2/5');
    fireEvent.click(screen.getByRole('button', { name: 'Přejít na přiřazenou crew' }));
    expect(screen.getByRole('heading', { name: 'Přiřazená crew' })).toHaveFocus();
  });

  it('hides other assigned Crew hours while keeping the current Crew summary visible', async () => {
    mobileMockState.isMobile = true;
    const submittedOwnTimelog = {
      ...timelog,
      status: 'pending_ch' as const,
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor, applicant],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [submittedOwnTimelog, pendingApprovalTimelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name },
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    const ownCrewRow = screen.getByText('Petr Heitzer').closest('.nodu-mobile-event-crew-row');
    const otherCrewRow = screen.getByText('Jana Nova').closest('.nodu-mobile-event-crew-row');

    expect(ownCrewRow).toHaveTextContent('12.0h');
    expect(ownCrewRow).toHaveTextContent('Ty');
    expect(otherCrewRow).not.toHaveTextContent('6.0h');
    expect(otherCrewRow?.querySelector('.nodu-mobile-event-crew-meta')).not.toBeInTheDocument();
  });

  it.each([
    { snapshotPhone: '777 111 222', expectedPhone: '777 111 222', href: 'tel:777111222' },
    { snapshotPhone: undefined, expectedPhone: '721 250 034', href: 'tel:721250034' },
    { snapshotPhone: null, expectedPhone: '721 250 034', href: 'tel:721250034' },
    { snapshotPhone: '', expectedPhone: '', href: null },
    { snapshotPhone: '   ', expectedPhone: '', href: null },
  ])('opens the contact call dialog using saved phone $snapshotPhone or the profile fallback', async ({ snapshotPhone, expectedPhone, href }) => {
    mobileMockState.isMobile = true;
    const contactContractor = {
      ...contractor,
      phone: '721 250 034',
    };
    const eventWithContact = {
      ...event,
      status: 'upcoming' as const,
      contactProfileId: contactContractor.profileId,
      contactPerson: 'Stary kontakt',
      contactPhone: snapshotPhone,
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contactContractor],
      getEventDetailData: () => ({
        event: eventWithContact,
        timelogs: [timelog],
        contractors: [contactContractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contactContractor.profileId, name: contactContractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: `Kontakt ${contactContractor.name}` }));

    const contactDialog = screen.getByRole('dialog', { name: 'Kontakt na akci' });

    expect(contactDialog).toBeInTheDocument();
    expect(within(contactDialog).getByText(contactContractor.name)).toBeInTheDocument();
    expect(within(contactDialog).queryByText('Stary kontakt')).not.toBeInTheDocument();
    if (href) {
      expect(within(contactDialog).getByRole('link', { name: `Zavolat ${expectedPhone}` })).toHaveAttribute('href', href);
    } else {
      expect(within(contactDialog).queryByRole('link', { name: /Zavolat/ })).not.toBeInTheDocument();
      expect(within(contactDialog).getByText('Telefon k této kontaktní osobě zatím není vyplněný.')).toBeInTheDocument();
    }
  });

  it('renders mobile management detail for CH and COO with edit, assignment, and approval actions', async () => {
    mobileMockState.isMobile = true;
    updateTimelogStatus.mockResolvedValue({ ...pendingCrewheadTimelog, status: 'pending_coo' });
    const approveEventApplication = vi.fn().mockResolvedValue(undefined);
    const updateEventApplicationStatus = vi.fn().mockResolvedValue(undefined);
    const crewDraftTimelog = {
      ...timelog,
      id: 12,
      contractorProfileId: contractor.profileId,
    };
    const secondPendingCrewheadTimelog = {
      ...pendingCrewheadTimelog,
      id: 10,
      days: [{ d: '2026-04-16', f: '12:00', t: '17:00', type: 'instal' as const }],
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [
        { ...contractor, phone: '+420 700 000 001' },
        { ...contractor, id: 3, profileId: 'profile-3', name: 'Alex Test', phone: '00421 900 000 002' },
        { ...contractor, id: 4, profileId: 'profile-4', name: 'Dana Test', phone: '700000001' },
        { ...contractor, id: 5, profileId: 'profile-5', name: 'Eva Test', phone: '' },
      ],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const, needed: 5, filled: 1, allowCrewTimeProposal: true },
        timelogs: [crewDraftTimelog, pendingCrewheadTimelog, secondPendingCrewheadTimelog],
        contractors: [contractor, { ...applicant, phone: '+420700000009' }],
        receipts: [],
        applications: [
          {
            id: 12,
            eventId: event.id,
            eventSupabaseId: event.supabaseId,
            contractorProfileId: applicant.profileId,
            status: 'pending',
            plannedFrom: '09:00',
            plannedTo: '15:00',
          },
        ],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication,
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus,
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses: updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: ({ editingEvent }: { editingEvent: typeof event | null }) => (
        editingEvent ? <div role="dialog" aria-label={`Editace akce ${editingEvent.name}`}>Editace akce {editingEvent.name}</div> : null
      ),
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: ({ event: assignedEvent }: { event: typeof event | null }) => (
        assignedEvent ? <div role="dialog" aria-label={`Přiřazení crew ${assignedEvent.name}`}>Přiřazení crew {assignedEvent.name}</div> : null
      ),
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    const { container } = render(<EventDetailView />);

    expect(container.querySelector('.nodu-mobile-event-detail')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upravit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stáhnout rozpis hodin' })).toBeInTheDocument();
    expect(screen.queryByText('Jsi přiřazen')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Přihlásit se' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Čas přihlášky' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Přiřadit crew' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schvalování' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Přiřazená crew' }).closest('section')).toHaveTextContent('1/5');
    expect(screen.getByText(/Eva Test/, { selector: 'p' })).toBeInTheDocument();
    const hero = screen.getByRole('region', { name: 'TEST' });
    expect(within(hero).getByText('JTI001')).toBeInTheDocument();
    const crewSection = screen.getByRole('region', { name: 'Přiřazená crew' });
    const messageButton = within(crewSection).getByRole('button', { name: 'Napsat crew' });
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Upravit' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Napsat crew' })).toHaveLength(1);
    fireEvent.click(messageButton);
    expect(composeCrewMessage).toHaveBeenCalledExactlyOnceWith({ recipients: ['+420700000001', '+421900000002'] });
    const applicationsSection = screen.getByRole('heading', { name: 'Přihlášky crew' }).closest('section');
    expect(applicationsSection).toHaveTextContent('Jana Nova');
    expect(applicationsSection).toHaveTextContent('09:00 - 15:00');
    expect(screen.queryByRole('heading', { name: 'Schvalování' })).not.toBeInTheDocument();
    expect(screen.queryByText('Výkazy práce')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Upravit' }));
    expect(screen.getByRole('dialog', { name: /Editace akce TEST/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Přiřadit crew' }));
    expect(screen.getByRole('dialog', { name: /Přiřazení crew TEST/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Schvalování' }));

    const approvalDialog = screen.getByRole('dialog', { name: 'Schvalování' });
    expect(within(approvalDialog).getByRole('heading', { name: 'Schvalování' })).toBeInTheDocument();
    expect(within(approvalDialog).queryByText('Přihlášky crew')).not.toBeInTheDocument();
    expect(within(approvalDialog).getByText('Výkazy práce')).toBeInTheDocument();
    expect(within(approvalDialog).getAllByText('Výkaz')).toHaveLength(2);
    expect(within(approvalDialog).queryByText('Koncept')).not.toBeInTheDocument();
    expect(within(approvalDialog).queryByText('Výkaz 1/2')).not.toBeInTheDocument();
    expect(within(approvalDialog).queryByText('Výkaz 2/2')).not.toBeInTheDocument();
    expect(within(approvalDialog).getByText('17. 4.')).toBeInTheDocument();
    expect(within(approvalDialog).getByText('16. 4.')).toBeInTheDocument();
    expect(within(approvalDialog).getByText('12:00 - 17:00')).toBeInTheDocument();
    expect(within(approvalDialog).getAllByText('6.0h').length).toBeGreaterThan(0);
    expect(within(approvalDialog).getAllByText('5.0h').length).toBeGreaterThan(0);
    const firstApprovalDayRow = approvalDialog.querySelector('.nodu-mobile-event-management-day-row');
    expect(firstApprovalDayRow?.querySelector('.nodu-mobile-event-management-day-main .nodu-mobile-event-management-day-phase')).toBeInTheDocument();
    expect(firstApprovalDayRow?.lastElementChild).toHaveClass('nodu-mobile-event-management-day-hours');

    fireEvent.click(within(applicationsSection as HTMLElement).getByRole('button', { name: 'Schválit přihlášku Jana Nova' }));
    await waitFor(() => expect(approveEventApplication).toHaveBeenCalledWith(12));

    fireEvent.click(within(approvalDialog).getAllByRole('button', { name: 'Schválit výkaz Jana Nova' })[0]);
    await waitFor(() => expect(updateTimelogStatus).toHaveBeenCalledWith([pendingCrewheadTimelog.id], 'ch', {
        expectedReviewKeys: expect.any(Array),
        assertCurrent: expect.any(Function),
      currentProfileId: 'profile-1',
    }));
  });

  it('opens assigned crew detail and removes a draft crew member after confirmation on mobile management detail', async () => {
    mobileMockState.isMobile = true;
    const removeContractorFromEvent = vi.fn().mockResolvedValue(undefined);

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const, needed: 3, filled: 1 },
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent,
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses: updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Detail člena Petr Heitzer' }));

    const crewDialog = screen.getByRole('dialog', { name: 'Detail člena crew' });
    expect(within(crewDialog).getByRole('heading', { name: 'Petr Heitzer' })).toBeInTheDocument();
    expect(within(crewDialog).getByText('Rozpracované')).toBeInTheDocument();
    expect(within(crewDialog).getByText('12.0h')).toBeInTheDocument();

    fireEvent.click(within(crewDialog).getByRole('button', { name: 'Vyřadit z akce' }));

    const confirmation = screen.getByRole('dialog', { name: 'Vyřadit člena z akce' });
    expect(confirmation).toHaveClass('nodu-mobile-event-withdrawal-dialog--top');
    expect(within(confirmation).getByText(/Petr Heitzer/)).toBeInTheDocument();

    fireEvent.click(within(confirmation).getByRole('button', { name: 'Potvrdit vyřazení' }));

    await waitFor(() => expect(removeContractorFromEvent).toHaveBeenCalledWith(event.id, contractor.profileId));
  });

  it('blocks removing an assigned crew member when their timelog is already in approval', async () => {
    mobileMockState.isMobile = true;
    const removeContractorFromEvent = vi.fn().mockResolvedValue(undefined);

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const, needed: 3, filled: 1 },
        timelogs: [{ ...timelog, status: 'pending_ch' as const }],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent,
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Detail člena Petr Heitzer' }));

    const crewDialog = screen.getByRole('dialog', { name: 'Detail člena crew' });

    expect(within(crewDialog).getByText('Výkaz je ve schvalování. Nejdřív ho vrať nebo dořeš, potom půjde člena vyřadit.')).toBeInTheDocument();
    expect(within(crewDialog).queryByRole('button', { name: 'Vyřadit z akce' })).not.toBeInTheDocument();
    expect(removeContractorFromEvent).not.toHaveBeenCalled();
  });

  it('shows CrewHead-corrected timelogs as waiting for Crew without approve actions', async () => {
    mobileMockState.isMobile = true;
    const correctedTimelog = {
      ...pendingCrewheadTimelog,
      id: 11,
      status: 'pending_crew_confirmation' as const,
      note: 'Upraveno po telefonu',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, status: 'upcoming' as const },
        timelogs: [pendingCrewheadTimelog, correctedTimelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Schvalování' }));

    const approvalDialog = screen.getByRole('dialog', { name: 'Schvalování' });

    expect(within(approvalDialog).getByText('Čeká na souhlas Crew')).toBeInTheDocument();
    expect(within(approvalDialog).getByText('Čeká na potvrzení upraveného výkazu členem Crew.')).toBeInTheDocument();
    expect(within(approvalDialog).getAllByRole('button', { name: 'Schválit výkaz Jana Nova' })).toHaveLength(1);
    expect(within(approvalDialog).getAllByRole('button', { name: 'Upravit výkaz Jana Nova' })).toHaveLength(1);
  });

  it('opens a confirmation dialog before requesting mobile Crew withdrawal', async () => {
    mobileMockState.isMobile = true;
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Požádat o odhlášení' }));

    expect(screen.getByRole('dialog', { name: 'Opravdu požádat o odhlášení?' })).toBeInTheDocument();
    expect(requestEventWithdrawalMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Zůstat na akci' }));

    expect(screen.queryByRole('dialog', { name: 'Opravdu požádat o odhlášení?' })).not.toBeInTheDocument();
    expect(requestEventWithdrawalMock).not.toHaveBeenCalled();
  });

  it('submits the mobile Crew withdrawal request only after confirmation', async () => {
    mobileMockState.isMobile = true;
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: requestEventWithdrawalMock,
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Požádat o odhlášení' }));
    fireEvent.click(screen.getByRole('button', { name: 'Požádat' }));

    await waitFor(() => expect(requestEventWithdrawalMock).toHaveBeenCalledWith('event-uuid-1', 'profile-1'));
  });

  it('does not open an assigned crew draft timelog for CrewHead editing', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.getByText('Rozpracované')).toBeInTheDocument();

    fireEvent.click(screen.getAllByText('Petr Heitzer')[0]);

    expect(setEditingTimelog).not.toHaveBeenCalled();
  });

  it('does not open an assigned crew timelog for editing after it is submitted', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [pendingApprovalTimelog],
        contractors: [applicant],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getAllByText('Jana Nova')[0]);

    expect(setEditingTimelog).not.toHaveBeenCalled();
  });

  it('does not remove an assigned crew member when their timelog is already submitted', async () => {
    const removeContractorFromEvent = vi.fn().mockResolvedValue(undefined);

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [pendingApprovalTimelog],
        contractors: [applicant],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent,
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: 'Crew nelze odebrat – výkaz byl odeslán' }));

    expect(removeContractorFromEvent).not.toHaveBeenCalled();
  });

  it('lets CrewHead open a pending CH timelog for correction', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [pendingCrewheadTimelog],
        contractors: [applicant],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getAllByText('Jana Nova')[0]);

    expect(setEditingTimelog).toHaveBeenCalledWith(pendingCrewheadTimelog);
  });

  it.each([1, 2] as const)('lets CrewHead create a new v%s timelog proposal when no report exists yet', async (scheduleVersion) => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crewhead',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, scheduleVersion, startTime: '14:00', endTime: '17:00' },
        timelogs: [],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByText('Petr Heitzer'));

    expect(setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: expect.any(Number),
      eid: 1,
      contractorProfileId: 'profile-1',
      days: scheduleVersion === 2 ? [
        expect.objectContaining({ d: '2026-04-16', f: '', t: '', type: 'instal' }),
        expect.objectContaining({ d: '2026-04-17', f: '', t: '', type: 'instal' }),
      ] : [
        { d: '2026-04-16', f: '14:00', t: '17:00', type: 'provoz' },
        { d: '2026-04-17', f: '14:00', t: '17:00', type: 'provoz' },
      ],
      km: 0,
      note: '',
      status: 'pending_ch',
    }));
  });

  it.each([
    [
      'single-day boundaries',
      {
        ...event,
        scheduleVersion: 2,
        status: 'upcoming' as const,
        filled: 0,
        endDate: event.startDate,
        startTime: '14:00',
        endTime: '18:00',
        allowCrewTimeProposal: true,
      },
      '14:00',
      '18:00',
    ],
    [
      'the explicit first-day phase slot',
      {
        ...event,
        scheduleVersion: 2,
        status: 'upcoming' as const,
        filled: 0,
        startTime: '14:00',
        endTime: '18:00',
        showDayTypes: true,
        dayTypes: { [event.startDate]: 'provoz' as const },
        phaseSchedules: {
          provoz: [{ id: 'first-day-shift', dates: [event.startDate], from: '09:30', to: '13:45' }],
        },
        allowCrewTimeProposal: true,
      },
      '09:30',
      '13:45',
    ],
  ])('prefills and sends v2 application times from %s', async (_source, proposalEvent, expectedFrom, expectedTo) => {
    mobileMockState.isMobile = true;
    const applyForEvent = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({
      role: 'crew', selectedEventId: proposalEvent.supabaseId, setSelectedEventId,
      eventTab: 'overview', setEventTab: vi.fn(), setEditingReceipt: vi.fn(), setDeleteConfirm: vi.fn(), setEditingTimelog,
    }) }));
    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [], getEventDetailData: () => ({
        event: proposalEvent,
        timelogs: [], contractors: [contractor], receipts: [], applications: [], crewAssignments: [],
      }),
      applyForEvent, approveEventApplication: vi.fn(), approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn(), removeContractorFromEvent: vi.fn(), requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(), withdrawEventApplication: vi.fn(),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ updateTimelogStatus, subscribeToTimelogChanges: vi.fn(() => () => undefined) }));
    vi.doMock('../components/modals/EventEditModal', () => ({ default: () => null }));
    vi.doMock('../components/modals/AssignCrewModal', () => ({ default: () => null }));
    const { default: EventDetailView } = await import('./EventDetailView');
    render(<EventDetailView />);

    expect(screen.getByLabelText('Plánovaný příchod')).toHaveValue(expectedFrom);
    expect(screen.getByLabelText('Plánovaný odchod')).toHaveValue(expectedTo);
    fireEvent.click(screen.getByRole('button', { name: 'Přihlásit se' }));
    await waitFor(() => expect(applyForEvent).toHaveBeenCalledWith(
      proposalEvent.supabaseId,
      contractor.profileId,
      { from: expectedFrom, to: expectedTo },
    ));
  });

  it('keeps v2 multiday application clocks blank and preserves a typed or cleared proposal', async () => {
    mobileMockState.isMobile = true;
    let proposalEvent = { ...event, scheduleVersion: 2, status: 'upcoming', filled: 0, startTime: '08:00', endTime: '17:00', allowCrewTimeProposal: true };
    let eventChanged: (() => void) | undefined;
    const applyForEvent = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({
      role: 'crew', selectedEventId: event.supabaseId, setSelectedEventId,
      eventTab: 'overview', setEventTab: vi.fn(), setEditingReceipt: vi.fn(), setDeleteConfirm: vi.fn(), setEditingTimelog,
    }) }));
    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [], getEventDetailData: () => ({
        event: proposalEvent,
        timelogs: [], contractors: [contractor], receipts: [], applications: [], crewAssignments: [],
      }),
      applyForEvent, approveEventApplication: vi.fn(), approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn(), removeContractorFromEvent: vi.fn(), requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: (listener: () => void) => { eventChanged = listener; return () => undefined; },
      updateEventApplicationStatus: vi.fn(), withdrawEventApplication: vi.fn(),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ updateTimelogStatus, subscribeToTimelogChanges: vi.fn(() => () => undefined) }));
    vi.doMock('../components/modals/EventEditModal', () => ({ default: () => null }));
    vi.doMock('../components/modals/AssignCrewModal', () => ({ default: () => null }));
    const { default: EventDetailView } = await import('./EventDetailView');
    render(<EventDetailView />);
    const from = screen.getByLabelText('Plánovaný příchod');
    expect(from).toHaveValue('');
    expect(screen.getByLabelText('Plánovaný odchod')).toHaveValue('');
    fireEvent.change(from, { target: { value: '12:30' } });
    proposalEvent = { ...proposalEvent, startTime: '06:00', endTime: '23:00', endDate: '2026-04-18' };
    act(() => eventChanged?.());
    expect(from).toHaveValue('12:30');
    expect(screen.getByLabelText('Plánovaný odchod')).toHaveValue('');
    fireEvent.change(from, { target: { value: '' } });
    proposalEvent = { ...proposalEvent, endDate: proposalEvent.startDate, startTime: '07:00', endTime: '22:00' };
    act(() => eventChanged?.());
    expect(from).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Přihlásit se' }));
    await waitFor(() => expect(applyForEvent).toHaveBeenCalledWith(
      proposalEvent.supabaseId,
      contractor.profileId,
      { from: '', to: '' },
    ));
  });

  it('does not carry an edited proposal into another event in the mounted detail', async () => {
    mobileMockState.isMobile = true;
    let selectedEventId = 'event-uuid-1';
    const firstEvent = {
      ...event,
      scheduleVersion: 2,
      status: 'upcoming' as const,
      filled: 0,
      endDate: event.startDate,
      startTime: '14:00',
      endTime: '18:00',
      allowCrewTimeProposal: true,
    };
    const secondEvent = {
      ...firstEvent,
      id: 2,
      supabaseId: 'event-uuid-2',
      name: 'SECOND',
      startDate: '2026-05-01',
      endDate: '2026-05-01',
      startTime: '09:00',
      endTime: '13:00',
    };
    const applyForEvent = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../context/useAppContext', () => ({ useAppContext: () => ({
      role: 'crew', selectedEventId, setSelectedEventId,
      eventTab: 'overview', setEventTab: vi.fn(), setEditingReceipt: vi.fn(), setDeleteConfirm: vi.fn(), setEditingTimelog,
    }) }));
    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [], getEventDetailData: (eventId: string) => ({
        event: eventId === secondEvent.supabaseId ? secondEvent : firstEvent,
        timelogs: [], contractors: [contractor], receipts: [], applications: [], crewAssignments: [],
      }),
      applyForEvent, approveEventApplication: vi.fn(), approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn(), removeContractorFromEvent: vi.fn(), requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(), withdrawEventApplication: vi.fn(),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({ updateTimelogStatus, subscribeToTimelogChanges: vi.fn(() => () => undefined) }));
    vi.doMock('../components/modals/EventEditModal', () => ({ default: () => null }));
    vi.doMock('../components/modals/AssignCrewModal', () => ({ default: () => null }));
    const { default: EventDetailView } = await import('./EventDetailView');
    const view = render(<EventDetailView />);

    expect(screen.getByLabelText('Plánovaný příchod')).toHaveValue('14:00');
    fireEvent.change(screen.getByLabelText('Plánovaný příchod'), { target: { value: '12:30' } });
    selectedEventId = secondEvent.supabaseId;
    view.rerender(<EventDetailView />);

    await waitFor(() => expect(screen.getByLabelText('Plánovaný příchod')).toHaveValue('09:00'));
    expect(screen.getByLabelText('Plánovaný odchod')).toHaveValue('13:00');
    fireEvent.click(screen.getByRole('button', { name: 'Přihlásit se' }));
    await waitFor(() => expect(applyForEvent).toHaveBeenCalledWith(
      secondEvent.supabaseId,
      contractor.profileId,
      { from: '09:00', to: '13:00' },
    ));
  });

  it('opens a new draft timelog when Crew opens their own assigned event', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, startTime: '14:00', endTime: '17:00' },
        timelogs: [],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByText('Petr Heitzer'));

    expect(setEditingTimelog).toHaveBeenCalledWith(expect.objectContaining({
      id: expect.any(Number),
      eid: 1,
      contractorProfileId: 'profile-1',
      days: [
        { d: '2026-04-16', f: '14:00', t: '17:00', type: 'provoz' },
        { d: '2026-04-17', f: '14:00', t: '17:00', type: 'provoz' },
      ],
      km: 0,
      note: '',
      status: 'draft',
    }));
  });

  it('shows imported Grason people as assigned crew without a separate Grason section', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event: { ...event, filled: 2 },
        timelogs: [],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
        grasonConfirmations: [
          {
            id: 'confirmation-1',
            source: 'grason',
            sourceMonth: '2026-05',
            sourceKey: '2026-05-16|TEST / JTI001',
            eventId: 'event-uuid-1',
            profileId: 'profile-1',
            shiftDate: '2026-05-16',
            sourceTitle: 'TEST / JTI001',
            eventName: 'TEST',
            jobNumber: 'JTI001',
            phase: 'provoz',
            confirmedName: 'Petr Heitzer',
            sourceOccurrenceCount: 1,
            rawPayload: null,
            importedAt: '2026-05-16T00:00:00Z',
            updatedAt: '2026-05-16T00:00:00Z',
          },
          {
            id: 'confirmation-2',
            source: 'grason',
            sourceMonth: '2026-05',
            sourceKey: '2026-05-16|TEST / JTI001',
            eventId: 'event-uuid-1',
            profileId: null,
            shiftDate: '2026-05-16',
            sourceTitle: 'TEST / JTI001',
            eventName: 'TEST',
            jobNumber: 'JTI001',
            phase: 'provoz',
            confirmedName: 'Klara Novakova',
            sourceOccurrenceCount: 1,
            rawPayload: null,
            importedAt: '2026-05-16T00:00:00Z',
            updatedAt: '2026-05-16T00:00:00Z',
          },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.queryByText('Potvrzeni z Grasonu (2)')).not.toBeInTheDocument();
    expect(screen.queryByText('Potvrzeni z Grasonu')).not.toBeInTheDocument();
    expect(screen.getAllByText('Petr Heitzer').length).toBeGreaterThan(0);
    expect(screen.queryByText('Klara Novakova')).not.toBeInTheDocument();
    expect(screen.getByText('Prirazena Crew (1)')).toBeInTheDocument();
  });

  it('shows the approval table without duplicating approval dots on crew rows', async () => {
    const approvalDocument = {
      id: 'approval-doc-1',
      source: 'powerapps_document_approval',
      externalId: 'sharepoint-1',
      documentName: 'Heitzer - 2026-04.pdf',
      company: 'NL',
      jobNumber: 'JTI001',
      invoiceNumber: '2026-04',
      supplierName: '',
      approvalStatus: 'approved',
      approvalStatusLabel: 'schváleno',
      comment: [
        'TEST',
        '',
        'Petr Heitzer',
        '17.4 05:00 - 17:00',
        'Celkem 12h',
      ].join('\n'),
      approvers: ['Ales Burger'],
      requester: 'Petr Heitzer',
      rawPayload: null,
      matchedInvoiceId: null,
      lastSyncedAt: '2026-05-25T12:00:00Z',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
        grasonConfirmations: [],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/invoices/queries/useInvoiceApprovalsQuery', () => ({
      useInvoiceApprovalsQuery: () => ({
        data: [approvalDocument],
      }),
    }));
    invoiceApprovalSyncMockState.eventDocuments = [approvalDocument];

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.queryByLabelText('Stav schvalovani: Uzavřeno v approval systému')).not.toBeInTheDocument();
    expect(screen.getByText('Schvalovani faktur')).toBeInTheDocument();
    expect(screen.getByText('Heitzer - 2026-04.pdf')).toBeInTheDocument();
    expect(screen.getByText('Schváleno')).toBeInTheDocument();
  });

  it('shows pending applicants and hides applicants that are already assigned', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [
          {
            id: 1,
            eventId: event.id,
            eventSupabaseId: event.supabaseId,
            contractorProfileId: contractor.profileId,
            status: 'pending',
            plannedFrom: '08:00',
            plannedTo: '14:00',
          },
          {
            id: 2,
            eventId: event.id,
            eventSupabaseId: event.supabaseId,
            contractorProfileId: applicant.profileId,
            status: 'pending',
            plannedFrom: '09:00',
            plannedTo: '15:00',
          },
        ],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.getByText('Prihlaseni na akci (1)')).toBeInTheDocument();
    expect(screen.getByText('Jana Nova')).toBeInTheDocument();
    expect(screen.getByText('09:00 - 15:00')).toBeInTheDocument();
  });

  it('shows event-scoped approvals and approves a pending timelog from the event detail', async () => {
    vi.doMock('../features/invoice-billing/BillingApprovalPreview', () => ({ BillingApprovalPreview: ({ onApprove }: { onApprove: (q: unknown) => void }) => <button onClick={() => onApprove({ id: '00000000-0000-4000-8000-000000000090' })}>Potvrdit serverový náhled</button> }));
    updateTimelogStatus.mockResolvedValue({ ...pendingApprovalTimelog, status: 'approved' });

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor, applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog, pendingApprovalTimelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name },
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses: updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    fireEvent.click(screen.getByRole('button', { name: /Schvalovani timelogu \(1\)/ }));
    expect(screen.getByRole('button', { name: 'Stáhnout rozpis hodin' })).toBeInTheDocument();
    expect(screen.queryByText('Petr Heitzer')).not.toBeInTheDocument();
    expect(screen.getAllByText('Jana Nova').length).toBeGreaterThan(0);
    expect(screen.getByText('09:00 - 15:00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Schvalit' }));
    expect(updateTimelogStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit serverový náhled' }));

    await waitFor(() => {
      expect(updateTimelogStatus).toHaveBeenCalledWith([8], 'coo', {
        billingApproval: { quoteId: '00000000-0000-4000-8000-000000000090', targets: [{ id: pendingApprovalTimelog.supabaseId, expectedUpdatedAt: pendingApprovalTimelog.updatedAt, approvalId: null, approvalUpdatedAt: null }] },
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-1',
      });
    });
  });

  it('shows another COO assignment readonly and returns current-assignee hours with a required note', async () => {
    authMockState.currentProfileId = 'profile-current';
    const currentApprovalTimelog = {
      ...pendingApprovalTimelog,
      approvals: [{
        id: 'approval-current',
        approvalRoundId: 'round-current',
        timelogId: 'timelog-current',
        approverProfileId: 'profile-current',
        status: 'pending' as const,
        supersededAt: null,
      }],
    };
    const otherApprovalTimelog = {
      ...pendingApprovalTimelog,
      id: 18,
      approvals: [{
        id: 'approval-other',
        approvalRoundId: 'round-other',
        timelogId: 'timelog-other',
        approverProfileId: 'profile-other',
        status: 'pending' as const,
        supersededAt: null,
      }],
    };
    const currentCoo = { ...contractor, id: 3, profileId: 'profile-current', name: 'Current COO' };
    const otherCoo = { ...contractor, id: 4, profileId: 'profile-other', name: 'Other COO' };
    const updateTimelogStatuses = vi.fn().mockResolvedValue([]);

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));
    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [currentApprovalTimelog, otherApprovalTimelog],
        contractors: [applicant, currentCoo, otherCoo],
        receipts: [],
        applications: [],
        crewAssignments: [],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));
    vi.doMock('../components/modals/EventEditModal', () => ({ default: () => null }));
    vi.doMock('../components/modals/AssignCrewModal', () => ({ default: () => null }));

    const { default: EventDetailView } = await import('./EventDetailView');
    render(<EventDetailView />);
    fireEvent.click(screen.getByRole('button', { name: /Schvalovani timelogu \(2\)/ }));

    expect(screen.getByText('Schvaluje: Current COO')).toBeInTheDocument();
    expect(screen.getByText('Schvaluje: Other COO')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Schvalit' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    expect(screen.getByRole('dialog', { name: 'Vrátit výkaz k opravě' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: 'Doplň konec směny.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));

    await waitFor(() => {
      expect(updateTimelogStatuses).toHaveBeenCalledWith([8], 'rej', {
        expectedReviewKeys: expect.any(Array),
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-current',
        note: 'Doplň konec směny.',
      });
    });
  });

  it('shows a returned review note in the event approval history', async () => {
    const returnedTimelog = {
      ...pendingApprovalTimelog,
      status: 'rejected' as const,
      reviewNote: 'Oprav začátek směny.',
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'approval',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));
    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [returnedTimelog],
        contractors: [applicant],
        receipts: [],
        applications: [],
        crewAssignments: [],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));
    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatuses: vi.fn(),
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));
    vi.doMock('../components/modals/EventEditModal', () => ({ default: () => null }));
    vi.doMock('../components/modals/AssignCrewModal', () => ({ default: () => null }));

    const { default: EventDetailView } = await import('./EventDetailView');
    render(<EventDetailView />);

    expect(screen.getByText('Důvod vrácení')).toBeInTheDocument();
    expect(screen.getByText('Oprav začátek směny.')).toBeInTheDocument();
  });

  it('does not merge duplicate approval timelogs for the same contractor', async () => {
    const duplicatePendingApprovalTimelog = {
      ...pendingApprovalTimelog,
      id: 88,
      days: [{ d: '2026-04-18', f: '10:00', t: '12:00', type: 'instal' as const }],
    };

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor, applicant],
      getEventDetailData: () => ({
        event,
        timelogs: [pendingApprovalTimelog, duplicatePendingApprovalTimelog],
        contractors: [contractor, applicant],
        receipts: [],
        applications: [],
        crewAssignments: [
          { eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: applicant.profileId, name: applicant.name },
        ],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.getByRole('button', { name: /Schvalovani timelogu \(2\)/ })).toBeInTheDocument();
  });

  it('lets managers rate assigned crew after a past event', async () => {
    crewRatingsMockState.upsertCrewRating.mockResolvedValue({
      id: 'rating-1',
      profileId: 'profile-1',
      eventId: 1,
      eventSupabaseId: 'event-uuid-1',
      source: 'event',
      rating: 9,
      note: '',
      ratedByProfileId: 'profile-1',
      createdAt: '2026-05-20T00:00:00Z',
      updatedAt: '2026-05-20T00:00:00Z',
    });

    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'coo',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.getByText('Hodnoceni crew')).toBeInTheDocument();
    expect(screen.queryByLabelText('Hodnoceni Petr Heitzer')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Hodnoceni crew/ }));

    expect(screen.getByText('Chybi hodnoceni')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Hodnoceni Petr Heitzer'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ulozit hodnoceni pro Petr Heitzer' }));

    await waitFor(() => {
      expect(crewRatingsMockState.upsertCrewRating).toHaveBeenCalledWith({
        profileId: 'profile-1',
        eventId: 1,
        eventSupabaseId: 'event-uuid-1',
        source: 'event',
        rating: 9,
        note: '',
        ratedByProfileId: 'profile-1',
      });
    });
  });

  it('hides post-event ratings from crew users', async () => {
    vi.doMock('../context/useAppContext', () => ({
      useAppContext: () => ({
        role: 'crew',
        selectedEventId: 'event-uuid-1',
        setSelectedEventId,
        eventTab: 'overview',
        setEventTab: vi.fn(),
        setEditingReceipt: vi.fn(),
        setDeleteConfirm: vi.fn(),
        setEditingTimelog,
      }),
    }));

    vi.doMock('../features/events/services/events.service', () => ({
      getEventCrew: () => [contractor],
      getEventDetailData: () => ({
        event,
        timelogs: [timelog],
        contractors: [contractor],
        receipts: [],
        applications: [],
        crewAssignments: [{ eventId: event.id, eventSupabaseId: event.supabaseId, contractorProfileId: contractor.profileId, name: contractor.name }],
      }),
      applyForEvent: vi.fn(),
      approveEventApplication: vi.fn(),
      approveEventWithdrawal: vi.fn(),
      createEventCopy: vi.fn((eventToCopy) => eventToCopy),
      removeContractorFromEvent: vi.fn(),
      requestEventWithdrawal: vi.fn(),
      subscribeToEventChanges: vi.fn(() => () => undefined),
      updateEventApplicationStatus: vi.fn(),
      withdrawEventApplication: vi.fn(),
    }));

    vi.doMock('../features/timelogs/services/timelogs.service', () => ({
      updateTimelogStatus,
      subscribeToTimelogChanges: vi.fn(() => () => undefined),
    }));

    vi.doMock('../components/modals/EventEditModal', () => ({
      default: () => null,
    }));

    vi.doMock('../components/modals/AssignCrewModal', () => ({
      default: () => null,
    }));

    const { default: EventDetailView } = await import('./EventDetailView');

    render(<EventDetailView />);

    expect(screen.queryByText('Hodnoceni crew')).not.toBeInTheDocument();
  });
});
