import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CalendarDays, ChevronDown, ChevronRight, Clock, Copy, Flag, Pencil, FileText, MapPin, Navigation, Phone, Receipt, Shirt, Trash2, User, Users, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { useAppContext } from '../context/useAppContext';
import { useAuth } from '../app/providers/useAuth';
import { getEventCreatorApproverId } from '../features/events/services/event-form-state';
import { useIsMobile } from '../hooks/use-mobile';
import { timelogTravelAmount } from '../features/timelogs/services/timelog-travel';
import { appDataSource } from '../lib/app-config';
import { MEAL_CONFIG, PHASE_CONFIG } from '../constants';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, formatCurrency, formatDateRange, formatShortDate, getDatesBetween, getEventStatus, normalizeMealSelection } from '../utils';
import { buildEventScheduleDays, resolveEventScheduleDay } from '../features/events/services/event-schedule';
import { listEventDates } from '../features/timelogs/services/timelog-day-ui';
import { Button } from '../components/ui/button';
import { EventCrewMessageButton } from '../features/events/components/EventCrewMessageButton';
import { EventHoursExportButton } from '../features/events/components/EventHoursExportButton';
import StatusBadge from '../components/shared/StatusBadge';
import EventEditModal from '../components/modals/EventEditModal';
import AssignCrewModal from '../components/modals/AssignCrewModal';
import EventCrewRatingPanel from '../features/crew/components/EventCrewRatingPanel';
import { getEventTimelogApprovalMeta, getOccurrenceSchedule } from '../features/events/components/event-occurrence-presentation';
import EventMapPreview from '../features/events/components/EventMapPreview';
import { getCrewRatingsForEvent } from '../features/crew/services/crew-ratings.service';
import { Contractor, Event, InvoiceApprovalDocument, Timelog } from '../types';
import {
  getEventCrew,
  getEventDetailData,
  applyForEvent,
  approveEventApplication,
  approveEventWithdrawal,
  createEventCopy,
  removeContractorFromEvent,
  requestEventWithdrawal,
  subscribeToEventChanges,
  updateEventApplicationStatus,
  withdrawEventApplication,
} from '../features/events/services/events.service';
import { buildGoogleMapsDirectionsUrl, getEventAddressLabel } from '../features/events/services/event-location.service';
import { useInvoiceApprovalsQuery } from '../features/invoices/queries/useInvoiceApprovalsQuery';
import { getEventApprovalDocuments } from '../features/invoices/services/invoice-approval-sync.service';
import { subscribeToTimelogChanges, type TimelogAction } from '../features/timelogs/services/timelogs.service';
import { getTimelogStatusLabel } from '../features/timelogs/services/timelog-status-labels';
import { useTimelogApprovalActions } from '../features/timelogs/hooks/useTimelogApprovalActions';
import { useSharedApprovals } from '../features/shift-workflows/useSharedApprovals';
import { EventShiftWorkflowDetails } from '../features/shift-workflows/EventShiftWorkflowManagement';
import {
  getTimelogApprovalAssigneeName,
  isTimelogApprovalActionable,
} from '../features/timelogs/services/timelog-approval-presentation';
import { canCreateTimelog, canEditTimelog, canOpenTimelogDetail } from '../features/timelogs/services/timelog-permissions';
import { isDisposableTimelogStatus } from '../features/events/services/event-assignment-lifecycle.service';
import { createEmptyReceipt } from '../features/receipts/services/receipts.service';

import { listenForEdgeSwipe } from '../lib/edge-swipe-touch';

const EMPTY_APPROVAL_DOCUMENTS: InvoiceApprovalDocument[] = [];
const CREW_ACTION_NAVIGATION_GUARD_MESSAGE = 'Probíhá změna v obsazení Crew. Počkejte prosím na její dokončení.';
const MOBILE_EDGE_SWIPE_START_MAX_X = 96;
const MOBILE_EDGE_SWIPE_MIN_DISTANCE = 64;
const MOBILE_EDGE_SWIPE_INTENT_DISTANCE = 8;
const MOBILE_EDGE_SWIPE_MAX_VERTICAL_DRIFT = 48;
const MOBILE_EVENT_DETAIL_CLOSE_ANIMATION_MS = 180;
const MOBILE_EVENT_DETAIL_HISTORY_KEY = 'noduMobileEventDetailId';
const MOBILE_EVENT_SWIPE_INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[role="button"]',
  '[role="link"]',
  '[data-mobile-event-swipe-ignore="true"]',
].join(',');
const shouldIgnoreMobileEventSwipeTarget = (target: EventTarget | null) => (
  target instanceof Element && Boolean(target.closest(MOBILE_EVENT_SWIPE_INTERACTIVE_SELECTOR))
);

const normalizeContactName = (name: string) => (
  name.trim().toLocaleLowerCase('cs-CZ')
);

const buildPhoneHref = (phone: string) => {
  const normalizedPhone = phone.replace(/[^\d+]/g, '');
  return normalizedPhone ? `tel:${normalizedPhone}` : null;
};

const getApprovalDocumentBadgeStatus = (document: InvoiceApprovalDocument) => (
  document.approvalStatus === 'unknown' ? 'needs_review' : document.approvalStatus
);

const getApprovalDocumentPersonLabel = (document: InvoiceApprovalDocument) => {
  const parsedPerson = document.comment
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)[1];

  return parsedPerson || document.supplierName || '-';
};

const getTimelogApprovalAction = (timelog: Timelog): Exclude<TimelogAction, 'rej'> | null => {
  if (timelog.status === 'draft') return 'sub';
  if (timelog.status === 'pending_ch') return 'ch';
  if (timelog.status === 'pending_coo') return 'coo';
  return null;
};

const sortTimelogDaysForDisplay = (days: Timelog['days']) => (
  [...days].sort((first, second) => (
    `${first.d}${first.f}${first.t}${first.type}${normalizeMealSelection(first).join(',')}`.localeCompare(`${second.d}${second.f}${second.t}${second.type}${normalizeMealSelection(second).join(',')}`)
  ))
);

const prepareApprovalTimelogs = (timelogs: Timelog[]): Timelog[] => (
  timelogs
    .map((timelog) => ({
      ...timelog,
      days: sortTimelogDaysForDisplay(timelog.days),
    }))
    .sort((first, second) => (
      (first.contractorProfileId ?? '').localeCompare(second.contractorProfileId ?? '')
      || first.id - second.id
    ))
);

const EventDetailView = ({ backLabel, occurrenceDate }: { backLabel?: string; occurrenceDate?: string } = {}) => {
  const {
    role,
    selectedEventId,
    setNavigationGuardMessage,
    setSelectedEventId,
    eventTab,
    setEventTab,
    setEditingReceipt,
    setDeleteConfirm,
    setEditingTimelog,
  } = useAppContext();
  const auth = useAuth();
  const { currentProfileId } = auth;
  const creatorApproverId = getEventCreatorApproverId(role, auth);
  const isMobile = useIsMobile();
  const [detail, setDetail] = useState(() => getEventDetailData(selectedEventId));
  const [editingEvent, setEditingEvent] = useState<Event | null>(null);
  const [assigningEvent, setAssigningEvent] = useState<Event | null>(null);
  const [applicationDraftTimes, setApplicationDraftTimes] = useState<Record<string, { from: string; to: string }>>({});
  const [crewPanelTab, setCrewPanelTab] = useState<'assigned' | 'approval'>('assigned');
  const [showWithdrawalConfirm, setShowWithdrawalConfirm] = useState(false);
  const [showContactDialog, setShowContactDialog] = useState(false);
  const [showMobileApprovalDialog, setShowMobileApprovalDialog] = useState(false);
  const [selectedMobileCrewProfileId, setSelectedMobileCrewProfileId] = useState<string | null>(null);
  const [showMobileCrewRemoveConfirm, setShowMobileCrewRemoveConfirm] = useState(false);
  const [pendingCrewAction, setPendingCrewAction] = useState<string | null>(null);
  const pendingCrewActionRef = useRef<string | null>(null);
  const isMountedRef = useRef(false);
  const [mobileEdgeSwipeOffset, setMobileEdgeSwipeOffset] = useState(0);
  const [mobileEdgeSwipePhase, setMobileEdgeSwipePhase] = useState<'idle' | 'dragging' | 'closing'>('idle');
  const mobileEdgeSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const mobileHistoryEventIdRef = useRef<string | number | null>(null);
  const mobileCloseTimeoutRef = useRef<number | null>(null);
  const mobileDetailRef = useRef<HTMLDivElement | null>(null);
  const crewHeadingRef = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [showMobileContext, setShowMobileContext] = useState(false);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const invoiceApprovalsQuery = useInvoiceApprovalsQuery();
  const anyCrewActionPending = pendingCrewAction !== null;

  const beginCrewAction = (actionKey: string) => {
    if (pendingCrewActionRef.current !== null) return false;
    pendingCrewActionRef.current = actionKey;
    setPendingCrewAction(actionKey);
    return true;
  };

  const endCrewAction = (actionKey: string) => {
    if (pendingCrewActionRef.current !== actionKey) return;
    pendingCrewActionRef.current = null;
    if (isMountedRef.current) setPendingCrewAction(null);
  };

  const loadDetail = useCallback(() => {
    setDetail(getEventDetailData(selectedEventId));
  }, [selectedEventId]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setNavigationGuardMessage?.(anyCrewActionPending ? CREW_ACTION_NAVIGATION_GUARD_MESSAGE : null);
    return () => {
      setNavigationGuardMessage?.(null);
    };
  }, [anyCrewActionPending, setNavigationGuardMessage]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  useEffect(() => subscribeToEventChanges(loadDetail), [loadDetail]);
  useEffect(() => subscribeToTimelogChanges(loadDetail), [loadDetail]);

  const sharedApprovals = useSharedApprovals(detail.timelogs, detail.event ? [detail.event] : [], detail.contractors);
  const timelogActions = useTimelogApprovalActions({
    currentProfileId,
    timelogs: detail.timelogs,
    reviewSelection: sharedApprovals.reviewSelection,
    identityKey: sharedApprovals.identityKey,
    onSuccess: (reports, action) => {
      loadDetail();
      if ((action === 'ch' || action === 'coo') && reports?.length === 1) setEditingTimelog(reports[0]);
    },
  });

  useEffect(() => {
    if (selectedEventId && !detail.event) {
      setSelectedEventId(null);
    }
  }, [detail.event, selectedEventId, setSelectedEventId]);

  useEffect(() => {
    if (eventTab === 'approval') {
      setCrewPanelTab('approval');
    }
  }, [eventTab]);

  const isSelectedEvent = selectedEventId != null
    && (detail.event?.id === selectedEventId || detail.event?.supabaseId === selectedEventId);
  const mobileEventId = isMobile && isSelectedEvent ? selectedEventId : null;
  useEffect(() => {
    setShowMobileContext(false);
    if (mobileEventId == null || !titleRef.current || !mobileScrollRef.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => setShowMobileContext(!entry.isIntersecting), { root: mobileScrollRef.current });
    observer.observe(titleRef.current);
    return () => observer.disconnect();
  }, [mobileEventId]);
  useEffect(() => {
    if (mobileEventId != null) mobileScrollRef.current?.scrollTo?.({ top: 0, left: 0 });
  }, [mobileEventId]);

  const scheduleMobileEventDetailClose = useCallback((shouldPopHistory = false) => {
    if (mobileCloseTimeoutRef.current) {
      window.clearTimeout(mobileCloseTimeoutRef.current);
    }

    mobileEdgeSwipeStartRef.current = null;
    setMobileEdgeSwipePhase('closing');
    setMobileEdgeSwipeOffset(window.innerWidth || 390);

    mobileCloseTimeoutRef.current = window.setTimeout(() => {
      mobileCloseTimeoutRef.current = null;
      setSelectedEventId(null);

      if (shouldPopHistory) {
        window.history.back();
      }
    }, MOBILE_EVENT_DETAIL_CLOSE_ANIMATION_MS);
  }, [setSelectedEventId]);

  useEffect(() => () => {
    if (mobileCloseTimeoutRef.current) {
      window.clearTimeout(mobileCloseTimeoutRef.current);
      mobileCloseTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isMobile || selectedEventId == null || !detail.event) return undefined;

    if (mobileHistoryEventIdRef.current !== selectedEventId) {
      window.history.pushState(
        { ...(window.history.state ?? {}), [MOBILE_EVENT_DETAIL_HISTORY_KEY]: selectedEventId },
        '',
        window.location.href,
      );
      mobileHistoryEventIdRef.current = selectedEventId;
    }

    const handlePopState = () => {
      mobileHistoryEventIdRef.current = null;
      scheduleMobileEventDetailClose(false);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [detail.event, isMobile, scheduleMobileEventDetailClose, selectedEventId]);

  const closeMobileEventDetail = useCallback(() => {
    const shouldPopHistory = (
      isMobile
      && selectedEventId != null
      && window.history.state?.[MOBILE_EVENT_DETAIL_HISTORY_KEY] === selectedEventId
    );

    scheduleMobileEventDetailClose(shouldPopHistory);
  }, [isMobile, scheduleMobileEventDetailClose, selectedEventId]);

  const resetMobileEdgeSwipe = useCallback(() => {
    mobileEdgeSwipeStartRef.current = null;
    setMobileEdgeSwipeOffset(0);
    setMobileEdgeSwipePhase('idle');
  }, []);

  const startMobileEdgeSwipe = useCallback((clientX: number, clientY: number, target: EventTarget | null = null) => {
    resetMobileEdgeSwipe();
    if (clientX > MOBILE_EDGE_SWIPE_START_MAX_X || shouldIgnoreMobileEventSwipeTarget(target)) return false;

    mobileEdgeSwipeStartRef.current = { x: clientX, y: clientY };
    return true;
  }, [resetMobileEdgeSwipe]);

  const completeMobileEdgeSwipe = useCallback((clientX: number, clientY: number, shouldFinalize = false) => {
    const touchStart = mobileEdgeSwipeStartRef.current;

    if (!touchStart) return false;

    const deltaX = clientX - touchStart.x;
    const deltaY = Math.abs(clientY - touchStart.y);

    if (deltaY > MOBILE_EDGE_SWIPE_MAX_VERTICAL_DRIFT
      || (deltaY >= MOBILE_EDGE_SWIPE_INTENT_DISTANCE && deltaY >= deltaX)) {
      resetMobileEdgeSwipe();
      return false;
    }

    if (shouldFinalize) {
      if (deltaX >= MOBILE_EDGE_SWIPE_MIN_DISTANCE) {
        closeMobileEventDetail();
        return true;
      }
      resetMobileEdgeSwipe();
      return false;
    }

    if (deltaX < MOBILE_EDGE_SWIPE_INTENT_DISTANCE) {
      setMobileEdgeSwipeOffset(0);
      setMobileEdgeSwipePhase('idle');
      return false;
    }

    setMobileEdgeSwipePhase('dragging');
    setMobileEdgeSwipeOffset(Math.min(deltaX, window.innerWidth || 390));
    return true;
  }, [closeMobileEventDetail, resetMobileEdgeSwipe]);

  const finishMobileEdgeSwipe = useCallback((clientX: number, clientY: number) => {
    completeMobileEdgeSwipe(clientX, clientY, true);
  }, [completeMobileEdgeSwipe]);

  useEffect(() => {
    if (mobileEventId == null || !mobileDetailRef.current) return;
    return listenForEdgeSwipe(mobileDetailRef.current, {
      start: startMobileEdgeSwipe,
      move: completeMobileEdgeSwipe,
      end: finishMobileEdgeSwipe,
      cancel: resetMobileEdgeSwipe,
    });
  }, [
    completeMobileEdgeSwipe,
    finishMobileEdgeSwipe,
    mobileEventId,
    resetMobileEdgeSwipe,
    startMobileEdgeSwipe,
  ]);

  const event = detail.event;
  const approvalDocuments = invoiceApprovalsQuery.data ?? EMPTY_APPROVAL_DOCUMENTS;
  const eventApprovalDocuments = useMemo(() => (
    event ? getEventApprovalDocuments(event, approvalDocuments) : []
  ), [approvalDocuments, event]);

  if (!event) return null;

  const eventStatus = getEventStatus(event);
  const mealAllowanceEnabled = Boolean(event.mealAllowanceEnabled);
  const eventTimelogs = detail.timelogs;
  const eventReceipts = detail.receipts;
  const contractors = detail.contractors;
  const totalHours = eventTimelogs.reduce((sum, timelog) => sum + calculateTotalHours(timelog.days), 0);
  const totalCrewCost = eventTimelogs.reduce((sum, timelog) => {
    const contractor = contractors.find((item) => item.profileId === timelog.contractorProfileId);
    return sum + (contractor ? calculateTotalHours(timelog.days) * contractor.rate + calculateMealAllowance(timelog.days, { enabled: mealAllowanceEnabled }) : 0);
  }, 0);
  const totalTravelCost = eventTimelogs.reduce((sum, timelog) => sum + timelogTravelAmount(timelog), 0);
  const totalReceiptCost = eventReceipts.reduce((sum, receipt) => sum + receipt.amount, 0);
  const days = event.scheduleVersion === 2 ? listEventDates(event) : getDatesBetween(event.startDate, event.endDate);
  const eventCrew = getEventCrew(event.supabaseId ?? event.id);
  const canManageEvents = role !== 'crew';
  const canManageSelectedEvent = (role === 'crewhead' || role === 'coo') && isSelectedEvent;
  const crewMessage = canManageSelectedEvent ? <EventCrewMessageButton crew={eventCrew} /> : null;
  const hoursExport = canManageSelectedEvent
    ? <EventHoursExportButton key={JSON.stringify([selectedEventId, currentProfileId, role])} detail={{ ...detail, event }} />
    : null;
  const isCrewRole = role === 'crew';
  const shouldShowCrewRatings = canManageEvents && eventStatus === 'past';
  const eventCrewRatings = shouldShowCrewRatings ? getCrewRatingsForEvent(event.id) : [];
  const currentContractor = currentProfileId
    ? contractors.find((item) => item.profileId === currentProfileId) ?? null
    : null;
  const rawContactPersonName = event.contactPerson?.trim() ?? '';
  const contactProfileFromId = event.contactProfileId
    ? contractors.find((item) => item.profileId === event.contactProfileId) ?? null
    : null;
  const contactProfileFromName = !contactProfileFromId && rawContactPersonName
    ? contractors.find((item) => normalizeContactName(item.name) === normalizeContactName(rawContactPersonName)) ?? null
    : null;
  const contactPersonProfile = contactProfileFromId ?? contactProfileFromName;
  const contactPersonName = contactPersonProfile?.name ?? rawContactPersonName;
  const contactPhone = event.contactPhone?.trim() ?? contactPersonProfile?.phone.trim() ?? '';
  const contactPhoneHref = contactPhone ? buildPhoneHref(contactPhone) : null;
  const visibleEventCrew = isCrewRole && currentProfileId
    ? eventCrew.filter((contractor) => contractor.profileId === currentProfileId)
    : eventCrew;
  const assignedCrewProfileIds = new Set(
    eventCrew
      .map((contractor) => contractor.profileId)
      .filter((profileId): profileId is string => Boolean(profileId)),
  );
  const myTimelogs = currentProfileId
    ? eventTimelogs.filter((timelog) => timelog.contractorProfileId === currentProfileId)
    : [];
  const myReceipts = currentProfileId
    ? eventReceipts.filter((receipt) => receipt.contractorProfileId === currentProfileId)
    : [];
  const visibleReceipts = isCrewRole ? myReceipts : eventReceipts;
  const myHours = myTimelogs.reduce((sum, timelog) => sum + calculateTotalHours(timelog.days), 0);
  const myMealAllowance = myTimelogs.reduce((sum, timelog) => sum + calculateMealAllowance(timelog.days, { enabled: mealAllowanceEnabled }), 0);
  const myTravelCost = myTimelogs.reduce((sum, timelog) => sum + timelogTravelAmount(timelog), 0);
  const myProjectedProfit = myHours * (currentContractor?.rate ?? 0) + myMealAllowance + myTravelCost;
  const pendingApplications = (detail.applications ?? [])
    .filter((application) => (
      application.status === 'pending'
      && !assignedCrewProfileIds.has(application.contractorProfileId)
    ))
    .map((application) => {
      const contractor = contractors.find((item) => item.profileId === application.contractorProfileId);
      return contractor ? { application, contractor } : null;
    })
    .filter((item): item is { application: typeof detail.applications[number]; contractor: typeof contractors[number] } => Boolean(item));
  const hasMyPendingApplication = currentProfileId
    ? pendingApplications.some(({ application }) => application.contractorProfileId === currentProfileId)
    : false;
  const withdrawalRequests = (detail.applications ?? [])
    .filter((application) => application.status === 'withdrawal_requested')
    .map((application) => {
      const contractor = contractors.find((item) => item.profileId === application.contractorProfileId);
      return contractor ? { application, contractor } : null;
    })
    .filter((item): item is { application: typeof detail.applications[number]; contractor: typeof contractors[number] } => Boolean(item));
  const hasMyWithdrawalRequest = currentProfileId
    ? withdrawalRequests.some(({ application }) => application.contractorProfileId === currentProfileId)
    : false;
  const isMeAssigned = currentProfileId
    ? eventCrew.some((contractor) => contractor.profileId === currentProfileId)
    : false;
  const applicationDraftKey = String(event.supabaseId ?? event.id);
  const defaultApplicationDraftTimes = event.scheduleVersion === 2
    ? (() => {
        const day = resolveEventScheduleDay(event.startDate, event);
        return { from: day.f, to: day.t };
      })()
    : {
        from: event.startTime || '08:00',
        to: event.endTime || '17:00',
      };
  const effectiveDraftTimes = applicationDraftTimes[applicationDraftKey] ?? defaultApplicationDraftTimes;
  const updateApplicationDraftTime = (field: 'from' | 'to', value: string) => {
    setApplicationDraftTimes((current) => ({
      ...current,
      [applicationDraftKey]: {
        ...(current[applicationDraftKey] ?? defaultApplicationDraftTimes),
        [field]: value,
      },
    }));
  };
  const canShowApprovalTimelog = (timelog: Timelog) => (
    timelog.status === 'pending_ch'
    || timelog.status === 'pending_crew_confirmation'
    || timelog.status === 'pending_coo'
    || timelog.status === 'rejected'
  );
  const eventApprovalTimelogs = canManageEvents
    ? prepareApprovalTimelogs(eventTimelogs.filter(canShowApprovalTimelog))
    : [];

  const getPhasesForDate = (date: string) => (
    event.showDayTypes
      ? PHASE_CONFIG.filter((phase) => (
          event.phaseSchedules?.[phase.type]?.some((slot) => slot.dates.includes(date))
          || event.dayTypes?.[date] === phase.type
        ))
      : []
  );

  const handleRemoveFromEvent = async (contractorProfileId: string | undefined) => {
    if (!contractorProfileId) {
      toast.error('Nepodařilo se dohledat UUID identitu člena crew.');
      return false;
    }

    const matchingTimelogs = eventTimelogs.filter((timelog) => timelog.contractorProfileId === contractorProfileId);
    if (matchingTimelogs.some((timelog) => !isDisposableTimelogStatus(timelog.status))) {
      toast.error('Výkaz je ve schvalování. Nejdřív ho vrať nebo dořeš, potom půjde člena vyřadit.');
      return false;
    }

    const actionKey = `remove:${contractorProfileId}`;
    if (!beginCrewAction(actionKey)) return false;

    try {
      await removeContractorFromEvent(event.id, contractorProfileId);
      if (isMountedRef.current) {
        toast.success('Člen crew byl vyřazen z akce.');
        loadDetail();
      }
      return true;
    } catch (error) {
      if (isMountedRef.current) {
        toast.error(error instanceof Error ? error.message : 'Nepodařilo se odebrat člena crew.');
      }
      return false;
    } finally {
      endCrewAction(actionKey);
    }
  };

  const buildDraftTimelogForCrew = (contractor: Contractor): Timelog | null => {
    if (!contractor.profileId) {
      toast.error('Nepodařilo se dohledat UUID identitu člena crew.');
      return null;
    }

    const eventDates = event.scheduleVersion === 2 ? listEventDates(event) : getDatesBetween(event.startDate, event.endDate);
    if (eventDates.length === 0) {
      toast.error('Akce nemá platné datum pro nový výkaz.');
      return null;
    }

    return {
      id: Math.min(0, ...eventTimelogs.map((item) => item.id)) - 1,
      eid: event.id,
      eventSupabaseId: event.supabaseId,
      contractorProfileId: contractor.profileId,
      days: event.scheduleVersion === 2 ? buildEventScheduleDays(event) : eventDates.map((date) => ({
        d: date,
        f: event.startTime || '08:00',
        t: event.endTime || '17:00',
        type: event.dayTypes?.[date] ?? 'provoz',
      })),
      km: 0,
      note: '',
      status: role === 'crewhead' ? 'pending_ch' : 'draft',
    };
  };

  const openCrewTimelog = (contractor: Contractor, timelog?: Timelog) => {
    if (timelog) {
      if (!canOpenTimelogDetail(timelog, role)) return;
      setEditingTimelog(timelog);
      return;
    }

    if (!canCreateTimelog(role)) return;

    const draftTimelog = buildDraftTimelogForCrew(contractor);
    if (draftTimelog) {
      setEditingTimelog(draftTimelog);
    }
  };

  const handleApplyForEvent = () => {
    if (!currentProfileId) {
      toast.error('Nepodarilo se dohledat prihlaseneho clena crew.');
      return;
    }

    void applyForEvent(event.supabaseId ?? event.id, currentProfileId, event.allowCrewTimeProposal ? effectiveDraftTimes : undefined)
      .then(() => toast.success('Prihlaska na akci byla odeslana ke schvaleni.'))
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : 'Prihlaseni na akci se nepodarilo.');
      });
  };

  const handleWithdrawApplication = () => {
    if (!currentProfileId) {
      toast.error('Nepodarilo se dohledat prihlaseneho clena crew.');
      return;
    }

    void withdrawEventApplication(event.supabaseId ?? event.id, currentProfileId)
      .then(() => toast.success('Odhlaseni z akce bylo ulozeno.'))
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : 'Odhlaseni z akce se nepodarilo.');
      });
  };

  const handleRequestWithdrawal = () => {
    if (!currentProfileId) {
      toast.error('Nepodarilo se dohledat prihlaseneho clena crew.');
      return;
    }

    void requestEventWithdrawal(event.supabaseId ?? event.id, currentProfileId)
      .then(() => toast.success('Zadost o odhlaseni byla odeslana ke schvaleni.'))
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : 'Zadost o odhlaseni se nepodarila.');
      });
  };

  const handleApproveApplication = async (applicationId: number) => {
    const actionKey = `approve-application:${applicationId}`;
    if (!beginCrewAction(actionKey)) return;

    try {
      await approveEventApplication(applicationId);
      if (!isMountedRef.current) return;
      loadDetail();
      toast.success('Crew byla prirazena na akci.');
    } catch (error) {
      if (isMountedRef.current) {
        toast.error(error instanceof Error ? error.message : 'Prihlasku se nepodarilo schvalit.');
      }
    } finally {
      endCrewAction(actionKey);
    }
  };

  const handleRejectApplication = async (applicationId: number) => {
    const actionKey = `reject-application:${applicationId}`;
    if (!beginCrewAction(actionKey)) return;

    try {
      await updateEventApplicationStatus(applicationId, 'rejected', 'pending');
      if (!isMountedRef.current) return;
      loadDetail();
      toast.success('Prihlaska byla zamitnuta.');
    } catch (error) {
      if (isMountedRef.current) {
        toast.error(error instanceof Error ? error.message : 'Prihlasku se nepodarilo zamitnout.');
      }
    } finally {
      endCrewAction(actionKey);
    }
  };

  const handleApproveWithdrawal = async (applicationId: number) => {
    const actionKey = `approve-withdrawal:${applicationId}`;
    if (!beginCrewAction(actionKey)) return;

    try {
      await approveEventWithdrawal(applicationId);
      if (!isMountedRef.current) return;
      loadDetail();
      toast.success('Crew byla odhlasena z akce.');
    } catch (error) {
      if (isMountedRef.current) {
        toast.error(error instanceof Error ? error.message : 'Odhlaseni se nepodarilo schvalit.');
      }
    } finally {
      endCrewAction(actionKey);
    }
  };

  const handleRejectWithdrawal = async (applicationId: number) => {
    const actionKey = `reject-withdrawal:${applicationId}`;
    if (!beginCrewAction(actionKey)) return;

    try {
      await updateEventApplicationStatus(applicationId, 'approved', 'withdrawal_requested');
      if (!isMountedRef.current) return;
      loadDetail();
      toast.success('Zadost o odhlaseni byla zamitnuta.');
    } catch (error) {
      if (isMountedRef.current) {
        toast.error(error instanceof Error ? error.message : 'Zadost o odhlaseni se nepodarilo zamitnout.');
      }
    } finally {
      endCrewAction(actionKey);
    }
  };

  const handleCopyEvent = () => {
    setEditingEvent(createEventCopy(event, creatorApproverId));
  };

  const handleTimelogApprovalAction = (timelog: Timelog, action?: TimelogAction) => {
    if (action === 'rej' && timelog.status === 'draft') return;

    const resolvedAction = action ?? getTimelogApprovalAction(timelog);
    if (!resolvedAction) return;

    timelogActions.execute([timelog.id], resolvedAction);
  };

  const handleMobileDetailPointerDown = (pointerEvent: React.PointerEvent<HTMLDivElement>) => {
    if (pointerEvent.pointerType === 'touch') return;

    startMobileEdgeSwipe(pointerEvent.clientX, pointerEvent.clientY, pointerEvent.target);
    if (mobileEdgeSwipeStartRef.current && pointerEvent.currentTarget.setPointerCapture) {
      try {
        pointerEvent.currentTarget.setPointerCapture(pointerEvent.pointerId);
      } catch {
        // Some browser previews do not expose capture for synthetic pointer ids.
      }
    }
  };

  const handleMobileDetailPointerMove = (pointerEvent: React.PointerEvent<HTMLDivElement>) => {
    if (pointerEvent.pointerType === 'touch') return;

    if (completeMobileEdgeSwipe(pointerEvent.clientX, pointerEvent.clientY)) {
      pointerEvent.preventDefault();
    }
  };

  const handleMobileDetailPointerUp = (pointerEvent: React.PointerEvent<HTMLDivElement>) => {
    if (pointerEvent.pointerType === 'touch') return;

    finishMobileEdgeSwipe(pointerEvent.clientX, pointerEvent.clientY);
    if (pointerEvent.currentTarget.releasePointerCapture) {
      try {
        pointerEvent.currentTarget.releasePointerCapture(pointerEvent.pointerId);
      } catch {
        // Capture can be missing when the pointer sequence was interrupted.
      }
    }
  };

  if (isMobile) {
    const canOpenNewTimelog = Boolean(currentContractor && isMeAssigned && canCreateTimelog(role));
    const ownTimelog = myTimelogs[0];
    const canUseEvidence = Boolean(currentContractor && isMeAssigned && (ownTimelog || canOpenNewTimelog));
    const formatMobileCrewHours = (hours: number) => (hours > 0 ? `${hours.toFixed(1)}h` : '0h');
    const selectedMobileCrew = selectedMobileCrewProfileId
      ? eventCrew.find((contractor) => contractor.profileId === selectedMobileCrewProfileId) ?? null
      : null;
    const selectedMobileCrewTimelog = selectedMobileCrew
      ? eventTimelogs.find((timelog) => timelog.contractorProfileId === selectedMobileCrew.profileId) ?? null
      : null;
    const selectedMobileCrewTimelogs = selectedMobileCrew
      ? eventTimelogs.filter((timelog) => timelog.contractorProfileId === selectedMobileCrew.profileId)
      : [];
    const selectedMobileCrewHours = selectedMobileCrewTimelog ? calculateTotalHours(selectedMobileCrewTimelog.days) : 0;
    const selectedMobileCrewTimelogSummary = selectedMobileCrewTimelog?.status === 'draft'
      ? 'Rozpracované'
      : formatMobileCrewHours(selectedMobileCrewHours);
    const canRemoveSelectedMobileCrew = Boolean(
      canManageEvents
      && selectedMobileCrew
      && selectedMobileCrewTimelogs.every((timelog) => isDisposableTimelogStatus(timelog.status)),
    );
    const selectedMobileCrewRemovalBlocked = Boolean(
      canManageEvents
      && selectedMobileCrew
      && selectedMobileCrewTimelogs.some((timelog) => !isDisposableTimelogStatus(timelog.status)),
    );
    const participationLabel = isMeAssigned
      ? 'Jsi přiřazen'
      : hasMyPendingApplication
        ? 'Čeká na schválení'
        : hasMyWithdrawalRequest
          ? 'Odhlášení čeká'
          : eventStatus === 'full' ? 'Obsazeno' : eventStatus === 'past' ? 'Proběhlo' : 'Volná akce';
    const crewCapacityLabel = `${event.filled}/${event.needed}`;
    const mobileAddress = getEventAddressLabel(event);
    const mobileDirectionsUrl = buildGoogleMapsDirectionsUrl(event);
    const mobileMeetingLocation = event.meetingLocation?.trim();
    const shouldShowMeetingLocation = Boolean(
      mobileMeetingLocation && mobileMeetingLocation !== mobileAddress,
    );
    const formatMobileBoundaryDate = (date: string) => (
      new Date(date + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })
    );
    const mobileStartDateTime = `${formatMobileBoundaryDate(event.startDate)} · ${event.startTime || 'čas bude doplněn'}`;
    const mobileEndDateTime = `${formatMobileBoundaryDate(event.endDate)} · ${event.endTime || 'čas bude doplněn'}`;
    const shiftDate = occurrenceDate && occurrenceDate >= event.startDate && occurrenceDate <= event.endDate
      ? occurrenceDate : event.startDate === event.endDate ? event.startDate : undefined;
    const shift = shiftDate ? getOccurrenceSchedule(event, shiftDate) : undefined;
    const reportStatus = getEventTimelogApprovalMeta(eventTimelogs);
    const instructionLines = event.description?.split(/\r?\n/).map((line) => line.trim().replace(/^[•*-]\s*/, '')).filter(Boolean) ?? [];
    const openSpots = Math.max(0, event.needed - event.filled);
    const capacityTrack = event.needed > 0 && <span className="nodu-shift-capacity-track" aria-hidden="true"
      style={{ '--capacity': `${Math.min(100, Math.max(0, event.filled / event.needed * 100))}%`, '--places': Math.min(event.needed, 16) } as React.CSSProperties} />;
    const floatingPanelClassName = [
      'nodu-mobile-event-floating-panel',
      canManageEvents ? 'nodu-mobile-event-floating-panel--manager' : '',
      !canManageEvents && isMeAssigned ? 'nodu-mobile-event-floating-panel--actions-only' : '',
      !canManageEvents && !isMeAssigned ? 'nodu-mobile-event-floating-panel--compact' : '',
    ].filter(Boolean).join(' ');
    const handleOpenEvidence = () => {
      if (!currentContractor) return;
      openCrewTimelog(currentContractor, ownTimelog);
    };
    const handleConfirmWithdrawal = () => {
      setShowWithdrawalConfirm(false);
      handleRequestWithdrawal();
    };
    const handleOpenMobileApproval = () => {
      setShowMobileApprovalDialog(true);
    };
    const handleOpenMobileCrewDetail = (contractor: Contractor) => {
      if (!canManageEvents) return;
      if (!contractor.profileId) {
        toast.error('Nepodařilo se dohledat UUID identitu člena crew.');
        return;
      }

      setSelectedMobileCrewProfileId(contractor.profileId);
      setShowMobileCrewRemoveConfirm(false);
    };
    const handleConfirmMobileCrewRemoval = () => {
      const profileId = selectedMobileCrew?.profileId;

      if (!canRemoveSelectedMobileCrew || !profileId) return;

      void handleRemoveFromEvent(profileId).then((removed) => {
        if (!removed) return;
        setShowMobileCrewRemoveConfirm(false);
        setSelectedMobileCrewProfileId(null);
      });
    };
    const hasMobileEventOverlay = Boolean(
      showMobileApprovalDialog
      || showWithdrawalConfirm
      || showMobileCrewRemoveConfirm
      || selectedMobileCrew
      || showContactDialog,
    );
    const mobileSwipeOpacity = Math.max(0.86, 1 - (mobileEdgeSwipeOffset / 900));
    const mobileSwipeSurfaceClassName = [
      'nodu-mobile-event-swipe-surface',
      mobileEdgeSwipePhase === 'dragging' ? 'nodu-mobile-event-swipe-surface--dragging' : '',
      mobileEdgeSwipePhase === 'closing' ? 'nodu-mobile-event-swipe-surface--closing' : '',
    ].filter(Boolean).join(' ');
    const mobileSwipeSurfaceStyle = {
      '--nodu-mobile-event-swipe-x': `${mobileEdgeSwipeOffset}px`,
      '--nodu-mobile-event-swipe-opacity': mobileSwipeOpacity.toFixed(3),
      '--nodu-mobile-event-swipe-transition': mobileEdgeSwipePhase === 'dragging'
        ? 'none'
        : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
    } as React.CSSProperties;
    const mobilePendingApplicationsContent = canManageEvents && pendingApplications.length > 0 ? (
      <section className="nodu-mobile-event-section" aria-labelledby="mobile-event-pending-applications-title">
        <div className="nodu-mobile-event-section-heading">
          <h2 id="mobile-event-pending-applications-title">Přihlášky crew</h2>
          <span className="nodu-mobile-event-capacity-chip">{pendingApplications.length}</span>
        </div>
        <div className="nodu-mobile-event-management-block">
          <div className="nodu-mobile-event-management-list">
            {pendingApplications.map(({ application, contractor }) => {
              const approvalPending = pendingCrewAction === `approve-application:${application.id}`;
              const rejectionPending = pendingCrewAction === `reject-application:${application.id}`;

              return (
              <div key={application.id} className="nodu-mobile-event-management-row">
                <div className="av h-10 w-10 text-[12px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                <div className="min-w-0">
                  <div className="nodu-mobile-event-crew-name">{contractor.name}</div>
                  <div className="nodu-mobile-event-crew-meta">
                    {application.plannedFrom && application.plannedTo ? `${application.plannedFrom} - ${application.plannedTo}` : 'Čas není navržen'}
                  </div>
                </div>
                <div className="nodu-mobile-event-management-actions">
                  <button
                    type="button"
                    aria-label={`Schválit přihlášku ${contractor.name}`}
                    className="nodu-mobile-event-icon-action nodu-mobile-event-icon-action--success"
                    onClick={() => void handleApproveApplication(application.id)}
                    disabled={anyCrewActionPending}
                    aria-busy={approvalPending || undefined}
                  >
                    Schválit
                  </button>
                  <button
                    type="button"
                    aria-label={`Zamítnout přihlášku ${contractor.name}`}
                    className="nodu-mobile-event-icon-action nodu-mobile-event-icon-action--danger"
                    onClick={() => void handleRejectApplication(application.id)}
                    disabled={anyCrewActionPending}
                    aria-busy={rejectionPending || undefined}
                  >
                    Zamítnout
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      </section>
    ) : null;
    const mobileManagementApprovalContent = canManageEvents ? (
      <section id="mobile-event-management-approval" className="nodu-mobile-event-section" aria-labelledby="mobile-event-management-workreports-title">
        <div className="nodu-mobile-event-management-block">
          <div id="mobile-event-management-workreports-title" className="nodu-mobile-event-management-title">
            <FileText size={16} />
            <span>Výkazy práce</span>
            <strong>{eventApprovalTimelogs.length}</strong>
          </div>
          {eventApprovalTimelogs.length > 0 ? (
            <div className="nodu-mobile-event-management-list">
              {sharedApprovals.cards(eventApprovalTimelogs)}
              {sharedApprovals.legacyOnly(eventApprovalTimelogs).map((timelog) => {
                const contractor = contractors.find((item) => item.profileId === timelog.contractorProfileId);
                const totalTimelogHours = calculateTotalHours(timelog.days);
                const isActionable = isTimelogApprovalActionable(timelog, role, currentProfileId);
                const approveAction = isActionable ? getTimelogApprovalAction(timelog) : null;
                const approverName = getTimelogApprovalAssigneeName(timelog, event, contractors);
                const returnedReason = timelog.reviewNote?.trim();
                const contractorName = contractor?.name ?? 'Neznámý člen crew';
                const isWaitingForCrewConfirmation = timelog.status === 'pending_crew_confirmation';

                return (
                  <div key={timelog.id} className="nodu-mobile-event-management-row nodu-mobile-event-management-row--timelog">
                    <div className="av h-10 w-10 text-[12px]" style={{ backgroundColor: contractor?.bg ?? '#f3f4f6', color: contractor?.fg ?? '#6b7280' }}>{contractor?.ii ?? '?'}</div>
                    <div className="min-w-0">
                      <div className="nodu-mobile-event-management-report-header">
                        <div className="min-w-0">
                          <div className="nodu-mobile-event-crew-name">{contractorName}</div>
                          <div className="nodu-mobile-event-management-report-label">
                            <span>Výkaz</span>
                            <StatusBadge status={timelog.status} isCrewOwner={isCrewRole && Boolean(currentProfileId) && timelog.contractorProfileId === currentProfileId} />
                          </div>
                          {approverName && (
                            <div className="nodu-mobile-event-management-note">Schvaluje: {approverName}</div>
                          )}
                        </div>
                        <div className="nodu-mobile-event-management-hours">{totalTimelogHours.toFixed(1)}h</div>
                      </div>
                    </div>
                    {isWaitingForCrewConfirmation && (
                      <p className="nodu-mobile-event-management-note">Čeká na potvrzení upraveného výkazu členem Crew.</p>
                    )}
                    {returnedReason && (
                      <p className="nodu-mobile-event-management-note">
                        <strong>Důvod vrácení</strong> {returnedReason}
                      </p>
                    )}
                    <div className="nodu-mobile-event-management-day-list">
                      {timelog.days.map((day, index) => {
                        const mealLabels = mealAllowanceEnabled
                          ? normalizeMealSelection(day).map((meal) => MEAL_CONFIG.find((item) => item.type === meal)?.label ?? meal)
                          : [];

                        return (
                          <div key={`${timelog.id}-${day.d}-${index}`} className="nodu-mobile-event-management-day-row">
                            <div className="nodu-mobile-event-management-day-main">
                              <span className="nodu-mobile-event-management-day-date">{formatShortDate(day.d)}</span>
                              <span className="nodu-mobile-event-management-day-time">{day.f} - {day.t}</span>
                              <span className="nodu-mobile-event-management-day-phase">
                                <StatusBadge status={day.type} />
                              </span>
                              {mealLabels.length > 0 && (
                                <span className="nodu-mobile-event-management-day-meal">{mealLabels.join(' + ')}</span>
                              )}
                            </div>
                            <span className="nodu-mobile-event-management-day-hours">{calculateDayHours(day.f, day.t).toFixed(1)}h</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="nodu-mobile-event-management-actions">
                      {approveAction && (
                        <button
                          type="button"
                          aria-label={`Schválit výkaz ${contractorName}`}
                          className="nodu-mobile-event-icon-action nodu-mobile-event-icon-action--success"
                          onClick={() => handleTimelogApprovalAction(timelog, approveAction)}
                          disabled={timelogActions.isPending}
                        >
                          Schválit
                        </button>
                      )}
                      {isActionable && timelog.status !== 'draft' && !isWaitingForCrewConfirmation && (
                        <button
                          type="button"
                          aria-label={`Vrátit výkaz ${contractorName}`}
                          className="nodu-mobile-event-icon-action nodu-mobile-event-icon-action--danger"
                          onClick={() => handleTimelogApprovalAction(timelog, 'rej')}
                          disabled={timelogActions.isPending}
                        >
                          Vrátit
                        </button>
                      )}
                      {canEditTimelog(timelog, role) && (
                        <button
                          type="button"
                          aria-label={`Upravit výkaz ${contractorName}`}
                          className="nodu-mobile-event-icon-action"
                          onClick={() => setEditingTimelog(timelog)}
                        >
                          Upravit
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="nodu-mobile-event-empty-state">Žádné výkazy této akce teď nečekají na schválení.</div>
          )}
        </div>
      </section>
    ) : null;

    return (
      <div
        className="nodu-mobile-event-detail"
        data-swiping={mobileEdgeSwipeOffset > 0 || undefined}
        ref={mobileDetailRef}
        onPointerDown={handleMobileDetailPointerDown}
        onPointerMove={handleMobileDetailPointerMove}
        onPointerUp={handleMobileDetailPointerUp}
        onPointerCancel={() => {
          resetMobileEdgeSwipe();
        }}
      >
        <div
          className="nodu-mobile-event-swipe-edge"
          aria-hidden="true"
        />
        <div className={mobileSwipeSurfaceClassName} style={mobileSwipeSurfaceStyle}>
          <header className="nodu-mobile-event-topbar">
            <button
              type="button"
              onClick={closeMobileEventDetail}
              disabled={anyCrewActionPending}
              aria-busy={anyCrewActionPending || undefined}
              aria-label={anyCrewActionPending
                ? `${backLabel ?? 'Zpět na akce'} – čeká na dokončení akce Crew`
                : backLabel ?? 'Zpět na akce'}
              className="nodu-mobile-event-back"
            >
              <ArrowLeft size={18} />
              <span>{backLabel ?? 'Akce'}</span>
            </button>
            {showMobileContext && <span className="nodu-shift-context">{event.name}</span>}
            {canManageEvents && <button type="button" className="nodu-shift-edit" onClick={() => setEditingEvent(event)}><Pencil size={15} />Upravit</button>}
          </header>
        <div ref={mobileScrollRef} className="nodu-mobile-event-scroll">
          <section className="nodu-mobile-event-hero" aria-labelledby="mobile-event-title">
            <div className="flex items-center justify-between gap-3">
              <span className="nodu-agenda-job">{event.job}</span>
              {canManageEvents
                ? <span className={`nodu-agenda-status ${reportStatus.className}`}>{reportStatus.label}</span>
                : <span className="nodu-mobile-event-participation-chip">{participationLabel}</span>}
            </div>
            <h1 id="mobile-event-title" ref={titleRef}>{event.name}</h1>
            <p>{[event.client, shift?.phase].filter(Boolean).join(' · ')}</p>
          </section>

          <section className="nodu-shift-summary" aria-label="Datum a obsazení">
            <div className="nodu-shift-summary__time">
              {shiftDate && shift ? <>
                <span className="nodu-shift-date"><CalendarDays size={15} />{new Date(shiftDate + 'T12:00:00').toLocaleDateString('cs-CZ', { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                {shift.times.length ? shift.times.map(({ from, to }, index) => <strong key={index}>{from || '…'}–{to || '…'}</strong>) : <strong>Čas neurčen</strong>}
              </> : <div className="nodu-mobile-event-date-range">
                <div><span>Od</span><p>{mobileStartDateTime}</p></div>
                <div><span>Do</span><p>{mobileEndDateTime}</p></div>
              </div>}
            </div>
            <button type="button" className="nodu-shift-summary__crew" aria-label="Přejít na přiřazenou crew" aria-controls="mobile-event-assigned-crew"
              onClick={() => { crewHeadingRef.current?.scrollIntoView?.({ block: 'start' }); crewHeadingRef.current?.focus({ preventScroll: true }); }}>
              <span>Obsazení <ChevronDown size={13} /></span><strong>{event.filled} / {event.needed} crew</strong>{capacityTrack}
            </button>
          </section>

          <section className="nodu-mobile-event-section" aria-labelledby="mobile-event-location-title">
            <h2 id="mobile-event-location-title">Místo a sraz</h2>
            <div className="nodu-mobile-event-card nodu-mobile-event-info-card">
              <div className="nodu-shift-location">
                <EventMapPreview
                  address={mobileAddress}
                  locationLat={event.locationLat}
                  locationLng={event.locationLng}
                  fallbackMessage={mobileDirectionsUrl ? 'Náhled mapy není dostupný.' : 'Místo bude doplněno.'}
                />
                {mobileDirectionsUrl && (
                  <a className="nodu-shift-location__navigate" href={mobileDirectionsUrl} target="_blank" rel="noreferrer">
                    <Navigation size={16} aria-hidden="true" />
                    <span>Navigovat</span>
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                )}
              </div>
              {shouldShowMeetingLocation && <div className="nodu-mobile-event-info-row">
                <Flag size={17} />
                <div><span className="nodu-mobile-event-info-label">Sraz</span><p>{mobileMeetingLocation}</p></div>
              </div>}
              {contactPersonName && <button type="button" className="nodu-mobile-event-info-row nodu-mobile-event-info-row--button"
                aria-label={`Kontakt ${contactPersonName}`} onClick={() => setShowContactDialog(true)}>
                <User size={17} /><div className="nodu-mobile-event-info-action"><div>
                  <span className="nodu-mobile-event-info-label">Kontakt na akci</span><p>{contactPersonName}</p>
                </div><ChevronRight size={16} /></div>
              </button>}
            </div>
          </section>

          {!canManageEvents && !isMeAssigned && !hasMyPendingApplication && event.allowCrewTimeProposal && (
            <section className="nodu-mobile-event-card" aria-label="Čas přihlášky">
              <div className="grid grid-cols-2 gap-2">
                <label className="nodu-mobile-event-time-field">
                  <span>Od</span>
                  <input
                    type="time"
                    value={effectiveDraftTimes.from}
                    onChange={(changeEvent) => updateApplicationDraftTime('from', changeEvent.target.value)}
                    aria-label="Plánovaný příchod"
                  />
                </label>
                <label className="nodu-mobile-event-time-field">
                  <span>Do</span>
                  <input
                    type="time"
                    value={effectiveDraftTimes.to}
                    onChange={(changeEvent) => updateApplicationDraftTime('to', changeEvent.target.value)}
                    aria-label="Plánovaný odchod"
                  />
                </label>
              </div>
            </section>
          )}

          {(instructionLines.length > 0 || event.dresscode) && (
            <section className="nodu-mobile-event-section" aria-labelledby="mobile-event-description-title">
              <h2 id="mobile-event-description-title">Pokyny k akci</h2>
              <div className="nodu-shift-instructions">
                {instructionLines.length > 0 && <ul>{instructionLines.map((line, index) => <li key={index}>{line}</li>)}</ul>}
                {event.dresscode && <p><Shirt size={15} /><span><strong>Dresscode</strong> · {event.dresscode}</span></p>}
              </div>
            </section>
          )}

          {isSelectedEvent && <EventShiftWorkflowDetails event={event} />}

          <section id="mobile-event-assigned-crew" className="nodu-mobile-event-section" aria-labelledby="mobile-event-assigned-crew-title">
            <div className="nodu-mobile-event-section-heading">
              <h2 id="mobile-event-assigned-crew-title" ref={crewHeadingRef} tabIndex={-1}>Přiřazená crew</h2>
              <span className="nodu-mobile-event-capacity-chip">{crewCapacityLabel}</span>
            </div>
            {event.needed > 0 && <div className="nodu-shift-open-spots">{capacityTrack}<span>{openSpots === 0 ? 'Plně obsazeno' : `${openSpots} ${openSpots === 1 ? 'volné místo' : openSpots <= 4 ? 'volná místa' : 'volných míst'}`}</span></div>}
            {canManageSelectedEvent && <div className="nodu-mobile-event-hours-export">{hoursExport}{crewMessage}</div>}
            {eventCrew.length > 0 ? (
              <div className="nodu-mobile-event-crew-list">
                {eventCrew.map((contractor) => {
                  const timelog = eventTimelogs.find((item) => item.contractorProfileId === contractor.profileId);
                  const hours = timelog ? calculateTotalHours(timelog.days) : 0;
                  const isCurrentCrewMember = contractor.profileId === currentProfileId;
                  const canSeeMemberHours = !isCrewRole || isCurrentCrewMember;
                  const statusLabel = !timelog ? 'Bez výkazu' : timelog.status === 'draft'
                    ? 'Rozpracované' : getTimelogStatusLabel(timelog.status, { isCrewOwner: isCurrentCrewMember });

                  return (
                    <button
                      key={contractor.id}
                      type="button"
                      className={`nodu-mobile-event-crew-row ${canManageEvents ? 'nodu-mobile-event-crew-row--button' : ''}`}
                      aria-label={canManageEvents ? `Detail člena ${contractor.name}` : undefined}
                      onClick={() => handleOpenMobileCrewDetail(contractor)}
                      disabled={!canManageEvents}
                    >
                      <div className="av h-10 w-10 text-[12px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                      <div>
                        <div className="nodu-mobile-event-crew-name">{contractor.name}</div>
                        {canSeeMemberHours && <div className="nodu-mobile-event-crew-meta">{statusLabel}</div>}
                      </div>
                      <span className="nodu-shift-crew-trailing">
                        {canSeeMemberHours && timelog && timelog.status !== 'draft' && <strong>{formatMobileCrewHours(hours)}</strong>}
                        {isCurrentCrewMember && <span className="nodu-mobile-event-crew-chip">Ty</span>}
                        {canManageEvents && <ChevronRight size={14} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="nodu-mobile-event-empty-state">Zatím není přiřazená žádná crew.</div>
            )}
          </section>

          {mobilePendingApplicationsContent}

        </div>
        </div>

        {!hasMobileEventOverlay && (
          <div className={floatingPanelClassName} style={mobileSwipeSurfaceStyle} aria-label="Akce k události">
            {canManageEvents ? (
              <>
                <button
                  type="button"
                  className="nodu-mobile-event-evidence-button"
                  onClick={() => setAssigningEvent(event)}
                >
                  <Users size={18} />
                  Přiřadit crew
                </button>
                <button
                  type="button"
                  className="nodu-mobile-event-evidence-button nodu-mobile-event-evidence-button--secondary"
                  onClick={handleOpenMobileApproval}
                >
                  <FileText size={18} />
                  Schvalování
                </button>
              </>
            ) : isMeAssigned ? (
              <>
                <button
                  type="button"
                  className="nodu-mobile-event-evidence-button"
                  onClick={handleOpenEvidence}
                  disabled={!canUseEvidence}
                >
                  <FileText size={18} />
                  Evidence práce
                </button>
                {!hasMyWithdrawalRequest ? (
                  <button
                    type="button"
                    aria-label="Požádat o odhlášení"
                    className="nodu-mobile-event-withdraw-button"
                    onClick={() => setShowWithdrawalConfirm(true)}
                  >
                    <X size={22} />
                  </button>
                ) : (
                  <div className="nodu-mobile-event-withdraw-pending">Odhlášení čeká</div>
                )}
              </>
            ) : hasMyPendingApplication ? (
              <button type="button" className="nodu-mobile-event-evidence-button nodu-mobile-event-evidence-button--secondary" onClick={handleWithdrawApplication}>
                Odhlásit se z akce
              </button>
            ) : (
              <>
                <button type="button" className="nodu-mobile-event-evidence-button nodu-mobile-event-evidence-button--secondary" onClick={handleApplyForEvent}>
                  Přihlásit se
                </button>
              </>
            )}
          </div>
        )}

        {showMobileApprovalDialog && canManageEvents && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-event-management-approval-title"
            className="nodu-mobile-event-approval-dialog"
          >
            <div className="nodu-mobile-event-approval-panel">
              <header className="nodu-mobile-event-approval-header">
                <div>
                  <span>{event.name}</span>
                  <h2 id="mobile-event-management-approval-title">Schvalování</h2>
                </div>
                <button
                  type="button"
                  aria-label="Zavřít schvalování"
                  className="nodu-mobile-event-approval-close"
                  onClick={() => setShowMobileApprovalDialog(false)}
                >
                  <X size={18} />
                </button>
              </header>
              <div className="nodu-mobile-event-approval-body">
                {mobileManagementApprovalContent}
              </div>
            </div>
          </div>
        )}

        {showWithdrawalConfirm && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-event-withdrawal-title"
            className="nodu-mobile-event-withdrawal-dialog"
          >
            <div className="nodu-mobile-event-withdrawal-panel">
              <h2 id="mobile-event-withdrawal-title">Opravdu požádat o odhlášení?</h2>
              <p>Po odeslání žádosti ji musí schválit CH nebo COO. Do té doby zůstaneš u akce vedený jako přiřazený.</p>
              <div className="nodu-mobile-event-withdrawal-actions">
                <button type="button" className="nodu-mobile-event-withdrawal-cancel" onClick={() => setShowWithdrawalConfirm(false)}>
                  Zůstat na akci
                </button>
                <button type="button" className="nodu-mobile-event-withdrawal-confirm" onClick={handleConfirmWithdrawal}>
                  Požádat
                </button>
              </div>
            </div>
          </div>
        )}

        {selectedMobileCrew && canManageEvents && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Detail člena crew"
            className="nodu-mobile-event-crew-dialog"
          >
            <div className="nodu-mobile-event-crew-panel">
              <div className="nodu-mobile-event-crew-detail-header">
                <div className="av h-12 w-12 text-[13px]" style={{ backgroundColor: selectedMobileCrew.bg, color: selectedMobileCrew.fg }}>
                  {selectedMobileCrew.ii}
                </div>
                <div className="min-w-0">
                  <span>Člen crew</span>
                  <h2 id="mobile-event-crew-detail-title">{selectedMobileCrew.name}</h2>
                </div>
                <button type="button" aria-label="Zavřít detail člena" onClick={() => setSelectedMobileCrewProfileId(null)}>
                  <X size={18} />
                </button>
              </div>

              <div className="nodu-mobile-event-crew-detail-grid">
                <div>
                  <span>Výkaz</span>
                  <strong>{selectedMobileCrewTimelog ? selectedMobileCrewTimelogSummary : 'Bez výkazu'}</strong>
                </div>
                <div>
                  <span>Hodiny</span>
                  <strong>{formatMobileCrewHours(selectedMobileCrewHours)}</strong>
                </div>
              </div>

              {selectedMobileCrew.phone && (
                <a className="nodu-mobile-event-crew-call" href={buildPhoneHref(selectedMobileCrew.phone) ?? undefined}>
                  <Phone size={17} />
                  Zavolat {selectedMobileCrew.phone}
                </a>
              )}

              {selectedMobileCrewRemovalBlocked && (
                <p className="nodu-mobile-event-crew-warning">
                  Výkaz je ve schvalování. Nejdřív ho vrať nebo dořeš, potom půjde člena vyřadit.
                </p>
              )}

              {canRemoveSelectedMobileCrew && (
                <button
                  type="button"
                  className="nodu-mobile-event-crew-remove"
                  onClick={() => setShowMobileCrewRemoveConfirm(true)}
                  disabled={anyCrewActionPending}
                >
                  <Trash2 size={17} />
                  Vyřadit z akce
                </button>
              )}
            </div>
          </div>
        )}

        {showMobileCrewRemoveConfirm && selectedMobileCrew && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-event-remove-crew-title"
            className="nodu-mobile-event-withdrawal-dialog nodu-mobile-event-withdrawal-dialog--top"
          >
            <div className="nodu-mobile-event-withdrawal-panel">
              <h2 id="mobile-event-remove-crew-title">Vyřadit člena z akce</h2>
              <p>Opravdu chceš vyřadit člena {selectedMobileCrew.name} z této akce? Rozpracovaný výkaz se tím odstraní.</p>
              <div className="nodu-mobile-event-withdrawal-actions">
                <button type="button" className="nodu-mobile-event-withdrawal-cancel" onClick={() => setShowMobileCrewRemoveConfirm(false)} disabled={anyCrewActionPending}>
                  Zrušit
                </button>
                <button
                  type="button"
                  className="nodu-mobile-event-withdrawal-confirm nodu-mobile-event-withdrawal-confirm--danger"
                  onClick={handleConfirmMobileCrewRemoval}
                  disabled={anyCrewActionPending}
                  aria-busy={pendingCrewAction === `remove:${selectedMobileCrew.profileId}` || undefined}
                >
                  Potvrdit vyřazení
                </button>
              </div>
            </div>
          </div>
        )}

        {showContactDialog && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-event-contact-title"
            className="nodu-mobile-event-contact-dialog"
          >
            <div className="nodu-mobile-event-contact-panel">
              <div className="nodu-mobile-event-contact-header">
                <div>
                  <span>Kontakt na akci</span>
                  <h2 id="mobile-event-contact-title">Kontakt na akci</h2>
                </div>
                <button type="button" aria-label="Zavřít kontakt" onClick={() => setShowContactDialog(false)}>
                  <X size={18} />
                </button>
              </div>
              <div className="nodu-mobile-event-contact-person">
                <strong>{contactPersonName}</strong>
                <span>{contactPhone || 'Telefon není doplněný'}</span>
              </div>
              {contactPhoneHref ? (
                <a className="nodu-mobile-event-contact-call" href={contactPhoneHref}>
                  <Phone size={18} />
                  Zavolat {contactPhone}
                </a>
              ) : (
                <p className="nodu-mobile-event-contact-empty">Telefon k této kontaktní osobě zatím není vyplněný.</p>
              )}
            </div>
          </div>
        )}

        {timelogActions.dialog}
        <EventEditModal
          role={role}
          editingEvent={editingEvent}
          onClose={() => setEditingEvent(null)}
          onChange={setEditingEvent}
        />
        <AssignCrewModal
          event={assigningEvent}
          onClose={() => setAssigningEvent(null)}
        />
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
      <button
        type="button"
        onClick={() => setSelectedEventId(null)}
        disabled={anyCrewActionPending}
        aria-busy={anyCrewActionPending || undefined}
        aria-label={anyCrewActionPending
          ? `${backLabel ?? 'Zpet na Akce'} – čeká na dokončení akce Crew`
          : backLabel ?? 'Zpet na Akce'}
        className="mb-4 flex items-center gap-1 text-xs text-[color:var(--nodu-text-soft)] transition-colors hover:text-[color:var(--nodu-accent)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ArrowLeft size={14} /> {backLabel ?? 'Zpet na Akce'}
      </button>

      <div className="mb-6 rounded-[30px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.98)] p-6 shadow-[0_22px_54px_rgba(47,38,31,0.1)]">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="jn nodu-job-badge px-2 py-0.5 text-sm">{event.job}</span>
              <StatusBadge status={eventStatus} />
            </div>
            <h1 className="text-2xl font-bold text-[color:var(--nodu-text)]">{event.name}</h1>
            <p className="mt-1 text-sm text-[color:var(--nodu-text-soft)]">{formatDateRange(event.startDate, event.endDate)} - {event.city} - {event.client}</p>
            {event.description && <p className="mt-3 max-w-2xl text-xs leading-relaxed text-[color:var(--nodu-text-soft)]">{event.description}</p>}

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
              {event.contactPerson && (
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--nodu-text-soft)]">
                  <User size={12} className="text-[color:var(--nodu-text-soft)]" />
                  <span className="font-medium text-[color:var(--nodu-text)]">Kontakt:</span> {event.contactPerson}
                </div>
              )}
              {event.meetingLocation && (
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--nodu-text-soft)]">
                  <MapPin size={12} className="text-[color:var(--nodu-text-soft)]" />
                  <span className="font-medium text-[color:var(--nodu-text)]">Sraz:</span> {event.meetingLocation}
                </div>
              )}
              {event.dresscode && (
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--nodu-text-soft)]">
                  <Shirt size={12} className="text-[color:var(--nodu-text-soft)]" />
                  <span className="font-medium text-[color:var(--nodu-text)]">Dresscode:</span> {event.dresscode}
                </div>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              onClick={() => {
                if (appDataSource === 'supabase' && !event.supabaseId) return;

                const contractorProfileId = isCrewRole ? currentProfileId ?? undefined : undefined;
                setEditingReceipt({
                  ...createEmptyReceipt(contractorProfileId),
                  contractorProfileId,
                  eid: event.id,
                  eventSupabaseId: event.supabaseId,
                  job: event.job,
                  paidAt: event.startDate,
                });
              }}
              variant="outline"
            >
              Pridat uctenku
            </Button>

            {canManageEvents && (
              <>
                <Button aria-label="Kopirovat akci na jiny den" onClick={handleCopyEvent} variant="outline">
                  <Copy size={16} />
                  Kopirovat
                </Button>
                <Button onClick={() => setAssigningEvent(event)}>
                  Obsadit crew
                </Button>
                <div className="flex max-w-64 flex-col items-end gap-2">
                  <Button onClick={() => setEditingEvent(event)} variant="outline">
                    Upravit akci
                  </Button>
                  {crewMessage}
                </div>
                <Button
                  onClick={() => setDeleteConfirm({ type: 'event', id: event.supabaseId ?? event.id, name: event.name })}
                  variant="outline"
                  className="border-[#e8b4a3] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39]"
                  title="Smazat akci"
                >
                  <Trash2 size={18} />
                </Button>
              </>
            )}
            {role === 'crew' && !isMeAssigned && !hasMyPendingApplication && (
              <>
                {event.allowCrewTimeProposal && (
                  <div className="flex items-center gap-1 rounded-xl border border-[color:var(--nodu-border)] bg-white px-2 py-1">
                    <input
                      type="time"
                      value={effectiveDraftTimes.from}
                      onChange={(changeEvent) => updateApplicationDraftTime('from', changeEvent.target.value)}
                      className="w-20 bg-transparent text-[11px] font-semibold text-[color:var(--nodu-text)] outline-none"
                      aria-label="Planovany prichod"
                    />
                    <span className="text-[color:var(--nodu-text-soft)]">-</span>
                    <input
                      type="time"
                      value={effectiveDraftTimes.to}
                      onChange={(changeEvent) => updateApplicationDraftTime('to', changeEvent.target.value)}
                      className="w-20 bg-transparent text-[11px] font-semibold text-[color:var(--nodu-text)] outline-none"
                      aria-label="Planovany odchod"
                    />
                  </div>
                )}
                <Button onClick={handleApplyForEvent} variant="outline">
                  Prihlasit na akci
                </Button>
              </>
            )}
            {role === 'crew' && hasMyPendingApplication && (
              <Button onClick={handleWithdrawApplication} variant="outline">
                Odhlasit se z akce
              </Button>
            )}
            {role === 'crew' && isMeAssigned && !hasMyWithdrawalRequest && (
              <Button onClick={handleRequestWithdrawal} variant="outline">
                Pozadat o odhlaseni
              </Button>
            )}
            {role === 'crew' && hasMyWithdrawalRequest && (
              <div className="rounded-xl border border-[color:rgb(var(--nodu-text-rgb)/0.14)] bg-[color:rgb(var(--nodu-text-rgb)/0.07)] px-4 py-2 text-xs font-semibold text-[color:var(--nodu-text-soft)]">
                Odhlaseni ceka na schvaleni
              </div>
            )}
          </div>
        </div>

        {isSelectedEvent && <EventShiftWorkflowDetails event={event} />}

        <div className="-mx-6 flex gap-1 border-b border-[color:var(--nodu-border)] px-6">
          <button
            onClick={() => setEventTab('overview')}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-all ${eventTab === 'overview' || eventTab === 'approval' ? 'border-[color:var(--nodu-accent)] text-[color:var(--nodu-accent)]' : 'border-transparent text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
          >
            Prehled
          </button>
          {days.map((date) => {
            const phasesForDay = getPhasesForDate(date);
            return (
              <button
                key={date}
                onClick={() => setEventTab(date)}
                className={`border-b-2 px-4 py-2 text-sm font-medium transition-all ${eventTab === date ? 'border-[color:var(--nodu-accent)] text-[color:var(--nodu-accent)]' : 'border-transparent text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
              >
                <div className="flex flex-col items-center">
                  <span className="text-[10px] font-bold uppercase opacity-60">{new Date(date + 'T12:00:00').toLocaleDateString('cs-CZ', { weekday: 'short' })}</span>
                  <span className="text-xs font-bold">{new Date(date + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}</span>
                  {phasesForDay.length > 0 && (
                    <div className="mt-1 flex gap-1">
                      {phasesForDay.map((phase) => (
                        <div key={`${date}-${phase.id}`} title={phase.label} className={`flex h-4 w-4 items-center justify-center rounded border text-[8px] font-black text-white shadow-sm ${phase.color}`}>
                          {phase.id}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-6">
          {eventTab === 'overview' || eventTab === 'approval' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                <div>
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCrewPanelTab('assigned')}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-all ${crewPanelTab === 'assigned' ? 'border-[color:var(--nodu-accent)] bg-[color:var(--nodu-accent-soft)] text-[color:var(--nodu-accent)]' : 'border-[color:var(--nodu-border)] bg-white text-[color:var(--nodu-text)] hover:border-[color:rgb(var(--nodu-accent-rgb)/0.34)] hover:text-[color:var(--nodu-accent)]'}`}
                    >
                      <Users size={16} className="text-current" />
                      Prirazena Crew ({visibleEventCrew.length})
                    </button>
                    {canManageEvents && (
                      <button
                        type="button"
                        onClick={() => setCrewPanelTab('approval')}
                        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-all ${crewPanelTab === 'approval' ? 'border-[color:var(--nodu-accent)] bg-[color:var(--nodu-accent-soft)] text-[color:var(--nodu-accent)]' : 'border-[color:var(--nodu-border)] bg-white text-[color:var(--nodu-text)] hover:border-[color:rgb(var(--nodu-accent-rgb)/0.34)] hover:text-[color:var(--nodu-accent)]'}`}
                      >
                        <FileText size={16} className="text-current" />
                        Schvalovani timelogu ({eventApprovalTimelogs.length})
                      </button>
                    )}
                    {hoursExport}
                  </div>

                  {crewPanelTab === 'assigned' ? (
                    <>
                      <div className="overflow-hidden rounded-[24px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)]">
                        <table className="w-full border-collapse text-left">
                          <thead>
                            <tr className="border-b border-[color:var(--nodu-border)] text-[10px] uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                              <th className="px-4 py-3 text-left font-medium">Jmeno</th>
                              {event.showDayTypes && <th className="px-4 py-3 text-left font-medium">Faze</th>}
                              <th className="px-4 py-3 text-left font-medium">Hodiny</th>
                              {canManageEvents && <th className="px-4 py-3 text-right font-medium">Celkem</th>}
                              <th className="px-4 py-3 text-right font-medium">Akce</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[color:rgb(var(--nodu-text-rgb)/0.06)]">
                            {visibleEventCrew.map((contractor) => {
                              const timelog = eventTimelogs.find((item) => item.contractorProfileId === contractor.profileId);
                              const hours = timelog ? calculateTotalHours(timelog.days) : 0;
                              const canOpenTimelog = timelog ? canEditTimelog(timelog, role) : canCreateTimelog(role);
                              const timelogSummary = timelog?.status === 'draft' ? 'Rozpracované' : `${hours.toFixed(1)}h`;
                              const matchingTimelogs = eventTimelogs.filter((item) => (
                                item.eid === event.id && item.contractorProfileId === contractor.profileId
                              ));
                              const removalBlocked = matchingTimelogs.some((item) => !isDisposableTimelogStatus(item.status));
                              const removalPending = pendingCrewAction === `remove:${contractor.profileId}`;

                              return (
                                <tr
                                  key={contractor.id}
                                  onClick={() => openCrewTimelog(contractor, timelog)}
                                  className={`${canOpenTimelog ? 'cursor-pointer hover:bg-[color:var(--nodu-accent-soft)]' : 'cursor-default'} bg-white transition-colors`}
                                >
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2">
                                      <div className="av h-7 w-7 text-[10px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                                      <span className="text-xs font-medium text-[color:var(--nodu-text)]">{contractor.name}</span>
                                    </div>
                                  </td>
                                  {event.showDayTypes && (
                                    <td className="px-4 py-3">
                                      <div className="flex gap-1">
                                        {PHASE_CONFIG.map((phase) => {
                                          const isActive = timelog?.days.some((day) => day.type === phase.type);
                                          return (
                                            <div key={phase.id} className={`flex h-5 w-5 items-center justify-center rounded border text-[8px] font-black transition-all ${isActive ? `${phase.color} text-white shadow-sm` : 'border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-text-rgb)/0.06)] text-[color:var(--nodu-text-soft)]'}`} title={phase.label}>
                                              {phase.id}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </td>
                                  )}
                                  <td className="px-4 py-3 text-xs font-semibold text-[color:var(--nodu-text)]">{timelogSummary}</td>
                                  {canManageEvents && (
                                    <td className="px-4 py-3 text-right text-xs font-bold text-[color:var(--nodu-text)]">{formatCurrency(hours * contractor.rate + calculateMealAllowance(timelog?.days ?? [], { enabled: mealAllowanceEnabled }))}</td>
                                  )}
                                  <td className="px-4 py-3 text-right">
                                    {canManageEvents && (
                                      <div className="flex items-center justify-end gap-1">
                                        {canOpenTimelog && (
                                          <button
                                            onClick={(clickEvent) => {
                                              clickEvent.stopPropagation();
                                              openCrewTimelog(contractor, timelog);
                                            }}
                                            className="rounded-lg p-1.5 text-[color:var(--nodu-text-soft)] transition-all hover:bg-[color:var(--nodu-success-bg)] hover:text-[color:var(--nodu-success-text)]"
                                            title={timelog ? 'Upravit timelog' : 'Vytvorit timelog'}
                                          >
                                            <FileText size={14} />
                                          </button>
                                        )}
                                        <button
                                          onClick={(clickEvent) => {
                                            clickEvent.stopPropagation();
                                            void handleRemoveFromEvent(contractor.profileId);
                                          }}
                                          disabled={removalBlocked || anyCrewActionPending}
                                          aria-busy={removalPending || undefined}
                                          aria-label={removalBlocked
                                            ? 'Crew nelze odebrat – výkaz byl odeslán'
                                            : `Odebrat ${contractor.name} z akce`}
                                          className="rounded-lg p-1.5 text-[color:var(--nodu-text-soft)] transition-all hover:bg-[color:var(--nodu-error-bg)] hover:text-[color:var(--nodu-error-text)] disabled:cursor-not-allowed disabled:opacity-50"
                                          title={removalBlocked
                                            ? 'Crew nelze odebrat, protože výkaz už byl odeslán ke kontrole.'
                                            : 'Odebrat z akce'}
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {shouldShowCrewRatings && (
                        <EventCrewRatingPanel
                          event={event}
                          crew={eventCrew}
                          ratings={eventCrewRatings}
                          ratedByProfileId={currentProfileId}
                        />
                      )}
                    </>
                  ) : (
                    <div className="rounded-[24px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-4">
                      {eventApprovalTimelogs.length > 0 ? (
                        <div className="space-y-3">
                          {sharedApprovals.cards(eventApprovalTimelogs)}
                          {sharedApprovals.legacyOnly(eventApprovalTimelogs).map((timelog) => {
                            const contractor = contractors.find((item) => item.profileId === timelog.contractorProfileId);
                            const totalTimelogHours = calculateTotalHours(timelog.days);
                            const amount = contractor ? totalTimelogHours * contractor.rate + timelogTravelAmount(timelog) + calculateMealAllowance(timelog.days, { enabled: mealAllowanceEnabled }) : 0;
                            const isActionable = isTimelogApprovalActionable(timelog, role, currentProfileId);
                            const approveAction = isActionable ? getTimelogApprovalAction(timelog) : null;
                            const approverName = getTimelogApprovalAssigneeName(timelog, event, contractors);
                            const returnedReason = timelog.reviewNote?.trim();
                            const approveLabel = timelog.status === 'draft'
                              ? 'Odeslat ke kontrole CH'
                              : timelog.status === 'pending_ch'
                                ? 'Schválit a poslat COO'
                                : 'Schvalit';
                            const isWaitingForCrewConfirmation = timelog.status === 'pending_crew_confirmation';

                            return (
                              <div key={timelog.id} className="rounded-[18px] border border-[color:var(--nodu-border)] bg-white p-4">
                                <div className="mb-3 flex items-start gap-3">
                                  <div className="av h-8 w-8 text-[10px]" style={{ backgroundColor: contractor?.bg ?? '#f3f4f6', color: contractor?.fg ?? '#6b7280' }}>{contractor?.ii ?? '?'}</div>
                                  <div>
                                    <div className="text-sm font-semibold text-[color:var(--nodu-text)]">{contractor?.name ?? 'Neznamy clen crew'}</div>
                                    <StatusBadge status={timelog.status} isCrewOwner={isCrewRole && Boolean(currentProfileId) && timelog.contractorProfileId === currentProfileId} />
                                    {approverName && (
                                      <div className="mt-1 text-xs font-medium text-[color:var(--nodu-text-soft)]">Schvaluje: {approverName}</div>
                                    )}
                                  </div>
                                  <div className="ml-auto text-right">
                                    <div className="text-sm font-bold text-[color:var(--nodu-text)]">{totalTimelogHours.toFixed(1)}h</div>
                                    <div className="text-xs font-semibold text-[color:var(--nodu-text-soft)]">{formatCurrency(amount)}</div>
                                  </div>
                                </div>
                                <div className="rounded-xl border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-3">
                                  {timelog.days.map((day, index) => {
                                    const mealLabels = mealAllowanceEnabled
                                      ? normalizeMealSelection(day).map((meal) => MEAL_CONFIG.find((item) => item.type === meal)?.label ?? meal)
                                      : [];

                                    return (
                                      <div key={`${timelog.id}-${day.d}-${index}`} className="flex items-center gap-3 py-1 text-xs">
                                        <span className="w-16 text-[color:var(--nodu-text-soft)]">{formatShortDate(day.d)}</span>
                                        <span className="font-mono font-semibold text-[color:var(--nodu-text)]">{day.f} - {day.t}</span>
                                        <StatusBadge status={day.type} />
                                        {mealLabels.length > 0 && (
                                          <span className="rounded-full bg-[rgba(34,139,112,0.1)] px-2 py-0.5 text-[11px] font-semibold text-[rgb(31,112,92)]">
                                            {mealLabels.join(' + ')}
                                          </span>
                                        )}
                                        <span className="ml-auto text-[color:var(--nodu-text-soft)]">{calculateDayHours(day.f, day.t).toFixed(1)}h</span>
                                      </div>
                                    );
                                  })}
                                </div>
                                {isWaitingForCrewConfirmation && (
                                  <p className="mt-3 text-xs font-medium text-[color:var(--nodu-text-soft)]">
                                    Čeká na potvrzení upraveného výkazu členem Crew.
                                  </p>
                                )}
                                {returnedReason && (
                                  <p className="mt-3 rounded-xl border border-[color:var(--nodu-error-border)] bg-[color:var(--nodu-error-bg)] px-3 py-2 text-xs font-medium text-[color:var(--nodu-error-text)]">
                                    <strong>Důvod vrácení</strong> {returnedReason}
                                  </p>
                                )}
                                <div className="mt-3 flex flex-wrap gap-2">
                                  {approveAction && (
                                    <Button size="sm" className="h-8 text-[11px]" onClick={() => handleTimelogApprovalAction(timelog, approveAction)} disabled={timelogActions.isPending}>
                                      {approveLabel}
                                    </Button>
                                  )}
                                  {isActionable && timelog.status !== 'draft' && !isWaitingForCrewConfirmation && (
                                    <Button size="sm" variant="outline" className="h-8 border-[#e8b4a3] text-[11px] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39]" onClick={() => handleTimelogApprovalAction(timelog, 'rej')} disabled={timelogActions.isPending}>
                                      Vrátit
                                    </Button>
                                  )}
                                  {canEditTimelog(timelog, role) && (
                                    <Button size="sm" variant="outline" className="ml-auto h-8 text-[11px]" onClick={() => setEditingTimelog(timelog)}>
                                      Upravit
                                    </Button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-[18px] border border-dashed border-[color:var(--nodu-border)] bg-white px-4 py-10 text-center text-sm text-[color:var(--nodu-text-soft)]">
                          Zadne vykazy teto akce necekaji na schvaleni.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {canManageEvents && (
                  <div>
                    <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
                      <Users size={16} className="text-[color:var(--nodu-text-soft)]" />
                      Prihlaseni na akci ({pendingApplications.length})
                    </h3>
                    <div className="overflow-hidden rounded-[24px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)]">
                      {pendingApplications.length > 0 ? (
                        <table className="w-full border-collapse text-left">
                          <thead>
                            <tr className="border-b border-[color:var(--nodu-border)] text-[10px] uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                              <th className="px-4 py-3 text-left font-medium">Jmeno</th>
                              <th className="px-4 py-3 text-left font-medium">Plan</th>
                              <th className="px-4 py-3 text-left font-medium">Stav</th>
                              <th className="px-4 py-3 text-right font-medium">Akce</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[color:rgb(var(--nodu-text-rgb)/0.06)]">
                            {pendingApplications.map(({ application, contractor }) => {
                              const approvalPending = pendingCrewAction === `approve-application:${application.id}`;
                              const rejectionPending = pendingCrewAction === `reject-application:${application.id}`;

                              return (
                              <tr key={application.id} className="bg-white">
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    <div className="av h-7 w-7 text-[10px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                                    <span className="text-xs font-medium text-[color:var(--nodu-text)]">{contractor.name}</span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-xs font-semibold text-[color:var(--nodu-text-soft)]">
                                  {application.plannedFrom && application.plannedTo ? `${application.plannedFrom} - ${application.plannedTo}` : '-'}
                                </td>
                                <td className="px-4 py-3">
                                  <span className="rounded-full border border-[color:rgb(var(--nodu-text-rgb)/0.16)] bg-[color:rgb(var(--nodu-text-rgb)/0.08)] px-2.5 py-1 text-[10px] font-semibold text-[color:var(--nodu-text-soft)]">
                                    Ceka na schvaleni
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right">
                                  {canManageEvents && (
                                    <div className="flex justify-end gap-1.5">
                                      <Button
                                        size="sm"
                                        className="h-8 text-[11px]"
                                        onClick={() => void handleApproveApplication(application.id)}
                                        disabled={anyCrewActionPending}
                                        aria-busy={approvalPending || undefined}
                                      >
                                        Schvalit
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 border-[#e8b4a3] text-[11px] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39]"
                                        onClick={() => void handleRejectApplication(application.id)}
                                        disabled={anyCrewActionPending}
                                        aria-busy={rejectionPending || undefined}
                                      >
                                        Zamitnout
                                      </Button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      ) : (
                        <div className="rounded-[24px] border border-dashed border-[color:var(--nodu-border)] bg-white px-4 py-10 text-center text-sm text-[color:var(--nodu-text-soft)]">
                          Zadne dalsi prihlasky ke schvaleni.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {canManageEvents && withdrawalRequests.length > 0 && (
                  <div>
                    <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
                      <Users size={16} className="text-[color:var(--nodu-text-soft)]" />
                      Zadosti o odhlaseni ({withdrawalRequests.length})
                    </h3>
                    <div className="overflow-hidden rounded-[24px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)]">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr className="border-b border-[color:var(--nodu-border)] text-[10px] uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                            <th className="px-4 py-3 text-left font-medium">Jmeno</th>
                            <th className="px-4 py-3 text-left font-medium">Stav</th>
                            <th className="px-4 py-3 text-right font-medium">Akce</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[color:rgb(var(--nodu-text-rgb)/0.06)]">
                          {withdrawalRequests.map(({ application, contractor }) => {
                            const approvalPending = pendingCrewAction === `approve-withdrawal:${application.id}`;
                            const rejectionPending = pendingCrewAction === `reject-withdrawal:${application.id}`;

                            return (
                            <tr key={application.id} className="bg-white">
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <div className="av h-7 w-7 text-[10px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                                  <span className="text-xs font-medium text-[color:var(--nodu-text)]">{contractor.name}</span>
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <span className="rounded-full border border-[color:rgb(var(--nodu-text-rgb)/0.16)] bg-[color:rgb(var(--nodu-text-rgb)/0.08)] px-2.5 py-1 text-[10px] font-semibold text-[color:var(--nodu-text-soft)]">
                                  Ceka na schvaleni odhlaseni
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    className="h-8 text-[11px]"
                                    onClick={() => void handleApproveWithdrawal(application.id)}
                                    disabled={anyCrewActionPending}
                                    aria-busy={approvalPending || undefined}
                                  >
                                    Schvalit odhlaseni
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 border-[#e8b4a3] text-[11px] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39]"
                                    onClick={() => void handleRejectWithdrawal(application.id)}
                                    disabled={anyCrewActionPending}
                                    aria-busy={rejectionPending || undefined}
                                  >
                                    Zamitnout
                                  </Button>
                                </div>
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {isCrewRole ? (
                  <div className="rounded-[22px] border border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] p-4">
                    <h4 className="mb-3 text-[10px] font-bold uppercase tracking-wider text-[color:var(--nodu-success-text)]">Predpokladany zisk</h4>
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs">
                        <span className="text-[color:var(--nodu-success-text)]">Moje hodiny</span>
                        <span className="font-bold text-[color:var(--nodu-text)]">{myHours.toFixed(1)}h</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-[color:var(--nodu-success-text)]">Hodinova sazba</span>
                        <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(currentContractor?.rate ?? 0)}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-[color:var(--nodu-success-text)]">Cestovne</span>
                        <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(myTravelCost)}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-[color:var(--nodu-success-text)]">Jídlo</span>
                        <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(myMealAllowance)}</span>
                      </div>
                      <div className="mt-2 flex justify-between border-t border-[color:var(--nodu-success-border)] pt-2 text-sm">
                        <span className="font-bold text-[color:var(--nodu-success-text)]">Odhad celkem</span>
                        <span className="font-black text-[color:var(--nodu-text)]">{formatCurrency(myProjectedProfit)}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rounded-[22px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-4">
                      <h4 className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                        <FileText size={12} className="text-[color:var(--nodu-text-soft)]" />
                        Schvalovani faktur
                      </h4>
                      {eventApprovalDocuments.length > 0 ? (
                        <div className="overflow-hidden rounded-[16px] border border-[color:rgb(var(--nodu-text-rgb)/0.08)] bg-white">
                          <table className="w-full table-fixed border-collapse text-left">
                            <thead>
                              <tr className="border-b border-[color:rgb(var(--nodu-text-rgb)/0.08)] text-[9px] uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                                <th className="w-[72%] px-3 py-2 font-medium">Dokument</th>
                                <th className="w-[28%] px-3 py-2 text-right font-medium">Stav</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[color:rgb(var(--nodu-text-rgb)/0.06)]">
                              {eventApprovalDocuments.map((document) => (
                                <tr key={document.id}>
                                  <td className="min-w-0 px-3 py-2">
                                    <div className="truncate text-[11px] font-semibold text-[color:var(--nodu-text)]">{document.documentName}</div>
                                    <div className="mt-0.5 truncate text-[10px] text-[color:var(--nodu-text-soft)]">
                                      {document.invoiceNumber || '-'} · {document.comment.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || event.name}
                                    </div>
                                    <div className="mt-1 truncate text-[10px] font-semibold text-[color:var(--nodu-text)]">
                                      {getApprovalDocumentPersonLabel(document)}
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <StatusBadge status={getApprovalDocumentBadgeStatus(document)} />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="rounded-[16px] border border-dashed border-[color:var(--nodu-border)] bg-white px-3 py-6 text-center text-xs text-[color:var(--nodu-text-soft)]">
                          K teto akci zatim neni sparovany zadny schvalovaci dokument.
                        </div>
                      )}
                    </div>

                    <div className="rounded-[22px] border border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] p-4">
                      <h4 className="mb-3 text-[10px] font-bold uppercase tracking-wider text-[color:var(--nodu-success-text)]">Financni souhrn</h4>
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs">
                          <span className="text-[color:var(--nodu-success-text)]">Celkem hodiny</span>
                          <span className="font-bold text-[color:var(--nodu-text)]">{totalHours.toFixed(1)}h</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-[color:var(--nodu-success-text)]">Naklady na crew</span>
                          <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(totalCrewCost)}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-[color:var(--nodu-success-text)]">Cestovne</span>
                          <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(totalTravelCost)}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-[color:var(--nodu-success-text)]">Uctenky</span>
                          <span className="font-bold text-[color:var(--nodu-text)]">{formatCurrency(totalReceiptCost)}</span>
                        </div>
                        <div className="mt-2 flex justify-between border-t border-[color:var(--nodu-success-border)] pt-2 text-sm">
                          <span className="font-bold text-[color:var(--nodu-success-text)]">Celkove naklady</span>
                          <span className="font-black text-[color:var(--nodu-text)]">{formatCurrency(totalCrewCost + totalTravelCost + totalReceiptCost)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-[22px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-4">
                      <h4 className="mb-3 text-[10px] font-bold uppercase tracking-wider text-[color:var(--nodu-text-soft)]">Statistiky akce</h4>
                      <div className="space-y-3">
                        <div>
                          <div className="mb-1 flex justify-between text-[11px]">
                            <span className="text-[color:var(--nodu-text-soft)]">Obsazenost</span>
                            <span className="font-semibold text-[color:var(--nodu-text)]">{event.filled}/{event.needed}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[color:rgb(var(--nodu-text-rgb)/0.08)]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, Math.round((event.filled / event.needed) * 100))}%`,
                                backgroundColor: event.filled >= event.needed ? 'var(--nodu-success-text)' : 'var(--nodu-warning-text)',
                              }}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-xl border border-[color:var(--nodu-border)] bg-white p-2 text-center">
                            <div className="text-[9px] uppercase text-[color:var(--nodu-text-soft)]">Dny</div>
                            <div className="text-sm font-bold text-[color:var(--nodu-text)]">{days.length}</div>
                          </div>
                          <div className="rounded-xl border border-[color:var(--nodu-border)] bg-white p-2 text-center">
                            <div className="text-[9px] uppercase text-[color:var(--nodu-text-soft)]">Vykazy</div>
                            <div className="text-sm font-bold text-[color:var(--nodu-text)]">{eventTimelogs.length}</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div className="rounded-[22px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-4">
                  <h4 className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[color:var(--nodu-text-soft)]">
                    <Receipt size={12} className="text-[color:var(--nodu-text-soft)]" />
                    {isCrewRole ? 'Moje uctenky' : 'Uctenky'} ({visibleReceipts.length})
                  </h4>
                  <div className="space-y-2">
                    {visibleReceipts.slice(0, 4).map((receipt) => {
                      const contractor = contractors.find((item) => item.profileId === receipt.contractorProfileId);
                      return (
                        <div key={receipt.id} className="rounded-xl border border-[color:var(--nodu-border)] bg-white p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="text-xs font-semibold text-[color:var(--nodu-text)]">{receipt.title}</div>
                              <div className="text-[10px] text-[color:var(--nodu-text-soft)]">{contractor?.name || '-'} - {receipt.vendor}</div>
                            </div>
                            <div className="text-right">
                              <div className="text-xs font-bold text-[color:var(--nodu-text)]">{formatCurrency(receipt.amount)}</div>
                              <StatusBadge status={receipt.status} />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {visibleReceipts.length === 0 && (
                      <div className="rounded-xl border border-dashed border-[color:var(--nodu-border)] bg-white px-3 py-6 text-center text-xs text-[color:var(--nodu-text-soft)]">
                        {isCrewRole ? 'K teto akci zatim nemate zadane zadne uctenky.' : 'K teto akci zatim nejsou zadane zadne uctenky.'}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[color:var(--nodu-text)]">
                  <Clock size={16} className="text-[color:var(--nodu-text-soft)]" />
                  Crew pro den: {new Date(eventTab).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })}
                  {event.showDayTypes && (
                    <span className="ml-2 flex gap-1">
                      {getPhasesForDate(eventTab).map((phase) => (
                        <span key={`${eventTab}-${phase.id}`} className={`rounded px-2 py-0.5 text-[10px] font-black text-white shadow-sm ${phase.color}`}>
                          {phase.label.toUpperCase()}
                        </span>
                      ))}
                    </span>
                  )}
                </h3>
                <button className="rounded-xl border border-[color:var(--nodu-border)] bg-white px-3 py-1.5 text-xs font-medium text-[color:var(--nodu-text)] transition-colors hover:bg-[color:var(--nodu-accent-soft)] hover:text-[color:var(--nodu-accent)]">
                  Exportovat Call Sheet
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {eventTimelogs.filter((timelog) => timelog.days.some((day) => day.d === eventTab)).map((timelog) => {
                  const contractor = contractors.find((item) => item.profileId === timelog.contractorProfileId);
                  if (!contractor) return null;
                  const matchingDays = timelog.days.filter((day) => day.d === eventTab);

                  return (
                    <div key={timelog.id} className="rounded-[22px] border border-[color:var(--nodu-border)] bg-white p-4 shadow-[0_14px_34px_rgba(47,38,31,0.06)] transition-shadow hover:shadow-[0_18px_42px_rgba(47,38,31,0.1)]">
                      <div className="mb-3 flex items-center gap-3">
                        <div className="av h-10 w-10 text-xs" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                        <div>
                          <div className="flex items-center gap-1.5 text-sm font-bold text-[color:var(--nodu-text)]">
                            {contractor.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="text-[10px] text-[color:var(--nodu-text-soft)]">{contractor.phone}</span>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {matchingDays.map((day, index) => {
                          const phase = PHASE_CONFIG.find((item) => item.type === day.type);
                          const mealLabels = mealAllowanceEnabled
                            ? normalizeMealSelection(day).map((meal) => MEAL_CONFIG.find((item) => item.type === meal)?.label ?? meal)
                            : [];
                          return (
                            <div key={`${timelog.id}-${index}`} className="flex items-center justify-between rounded-xl bg-[color:var(--nodu-paper-strong)] p-2.5">
                              <div className="flex flex-col">
                                <span className="text-[9px] font-bold uppercase text-[color:var(--nodu-text-soft)]">Cas</span>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-bold text-[color:var(--nodu-text)]">{day.f} - {day.t}</span>
                                  {phase && (
                                    <span className={`rounded px-1.5 py-0.5 text-[9px] font-black text-white ${phase.color}`}>
                                      {phase.id}
                                    </span>
                                  )}
                                  {mealLabels.length > 0 && (
                                    <span className="rounded-full bg-[rgba(34,139,112,0.1)] px-2 py-0.5 text-[10px] font-semibold text-[rgb(31,112,92)]">
                                      {mealLabels.join(' + ')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-col text-right">
                                <span className="text-[9px] font-bold uppercase text-[color:var(--nodu-text-soft)]">Hodiny</span>
                                <span className="text-xs font-bold text-[color:var(--nodu-text)]">{calculateDayHours(day.f, day.t).toFixed(1)}h</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {eventTimelogs.filter((timelog) => timelog.days.some((day) => day.d === eventTab)).length === 0 && (
                  <div className="col-span-full rounded-[24px] border border-dashed border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] py-12 text-center text-sm text-[color:var(--nodu-text-soft)]">
                    Na tento den neni nikdo naplanovan.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {timelogActions.dialog}
      <EventEditModal
        role={role}
        editingEvent={editingEvent}
        onClose={() => setEditingEvent(null)}
        onChange={setEditingEvent}
      />
      <AssignCrewModal
        event={assigningEvent}
        onClose={() => setAssigningEvent(null)}
      />
    </motion.div>
  );
};

export default EventDetailView;
