import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { addMonths, endOfMonth, format, isValid, parseISO, startOfMonth, subMonths } from 'date-fns';
import { cs } from 'date-fns/locale';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Button } from '../components/ui/button';
import { useAuth } from '../app/providers/useAuth';
import { useAppContext } from '../context/useAppContext';
import { KM_RATE } from '../data';
import { MEAL_CONFIG, ROLE_SHORT_LABELS } from '../constants';
import { Contractor, Event, EventId, Timelog, TimelogDay } from '../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, formatCurrency, formatShortDate, normalizeMealSelection } from '../utils';
import StatusBadge from '../components/shared/StatusBadge';
import { TimelogSummaryCard } from '../features/timelogs/components/TimelogSummaryCard';
import { crewTimelogPeriod, displayTimelogHours, timelogPeriod } from '../features/timelogs/components/timelog-summary-format';
import { getContractors, subscribeToCrewChanges } from '../features/crew/services/crew.service';
import { useEventsQuery } from '../features/events/queries/useEventsQuery';
import { useEventListDetails } from '../features/events/queries/useEventListDetails';
import { EventHoursExportButton } from '../features/events/components/EventHoursExportButton';
import { PersonReviewTrigger, TimelogReviewDetails } from '../features/timelogs/components/TimelogReviewDialog';
import { eventReportRows } from '../features/timelogs/components/event-approval-overview';
import { EventApprovalPanel } from '../features/timelogs/components/EventApprovalPanel';
import { getActiveTimelogApproval } from '../features/timelogs/services/timelog-approval-state';
import {
  getTimelogDependencies,
  type TimelogAction,
} from '../features/timelogs/services/timelogs.service';
import { useTimelogApprovalActions } from '../features/timelogs/hooks/useTimelogApprovalActions';
import { EventRoundBatchAction } from '../features/shift-workflows/EventRoundBatchAction';
import { localShiftWorkflowId } from '../features/shift-workflows/shift-workflows.local';
import { splitEventRounds } from '../features/shift-workflows/approval-inbox';
import { useSharedApprovals } from '../features/shift-workflows/useSharedApprovals';
import {
  getTimelogApprovalAssigneeName,
  isTimelogApprovalActionable,
} from '../features/timelogs/services/timelog-approval-presentation';
import { buildTimelogChangeSummary } from '../features/timelogs/services/timelog-change-summary';
import { useTimelogsQuery } from '../features/timelogs/queries/useTimelogsQuery';
import { canEditTimelog, canReviewEventReport, correctionReviewStatus, canSeeTimelogNote, canSubmitTimelog } from '../features/timelogs/services/timelog-permissions';
import { useIsMobile } from '../hooks/use-mobile';
import MobileCrewPageHeader from '../components/layout/MobileCrewPageHeader';
import { CrewTimelogRow, type CrewTimelogListMode } from '../features/timelogs/components/CrewTimelogRow';
import { MobileCrewTimelogToolbar } from '../features/timelogs/components/MobileCrewTimelogToolbar';
import { MobileApprovalToolbar } from '../features/timelogs/components/MobileApprovalToolbar';
import { MobileApprovalHistory } from '../features/timelogs/components/MobileApprovalHistory';
import { OverviewReportList } from '../features/timelogs/components/OverviewReportList';
import './approval-queue.css';

interface TimelogsViewProps {
  scope?: 'all' | 'mine';
}

type ViewMode = 'event' | 'people';

const validTimelogDates = (report: Timelog) => report.days.map(day => day.d)
  .filter(date => date && isValid(parseISO(date)));

const formatTimelogCount = (count: number) => {
  if (count === 1) return '1 výkaz';
  if (count >= 2 && count <= 4) return `${count} výkazy`;
  return `${count} výkazů`;
};

const getTimelogStatusLabel = (status: Timelog['status'], isCrewMineScope: boolean) => {
  if (status === 'pending_crew_confirmation') {
    return isCrewMineScope ? 'Čeká na tvoje potvrzení' : 'Čeká na souhlas Crew';
  }

  if (status === 'rejected') return 'Vráceno k opravě';

  return undefined;
};

const TimelogsView = ({ scope = 'all' }: TimelogsViewProps) => {
  const {
    setEditingTimelog,
    role,
    searchQuery, setSearchQuery, approvalEventId, setApprovalEventId,
    timelogFilter,
    setTimelogFilter,
  } = useAppContext();
  const { currentProfileId } = useAuth();
  const isMobile = useIsMobile();
  const timelogsQuery = useTimelogsQuery();
  const eventsQuery = useEventsQuery();
  const getEventDetail = useEventListDetails();

  const mobileApprovals = isMobile && scope === 'all' && role !== 'crew';
  const [viewMode, setViewMode] = useState<ViewMode>(scope === 'mine' || (mobileApprovals && timelogFilter !== 'inbox') ? 'people' : 'event');
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [selectedPeriod, setTimelogPeriodMode] = useState<'all' | 'month' | 'latest'>(mobileApprovals ? 'latest' : 'all');
  const [selectedTimelogMonth, setSelectedTimelogMonth] = useState('');
  const [crewInboxStatus, setCrewInboxStatus] = useState('all');

  const loadDependencies = useCallback(() => {
    const dependencies = getTimelogDependencies();
    setContractors(getContractors());
    setEvents(eventsQuery.data ?? dependencies.events);
  }, [eventsQuery.data]);

  useEffect(() => {
    loadDependencies();
  }, [eventsQuery.data, loadDependencies, timelogsQuery.data]);

  useEffect(() => (
    subscribeToCrewChanges(loadDependencies)
  ), [loadDependencies]);

  const findContractor = useCallback((contractorProfileId?: string) => (
    contractorProfileId
      ? contractors.find((contractor) => contractor.profileId === contractorProfileId) ?? null
      : null
  ), [contractors]);

  const eventsById = useMemo(() => {
    const index = new Map<EventId, Event>();
    for (const event of events) {
      index.set(event.id, event);
      if (event.supabaseId) index.set(event.supabaseId, event);
    }
    return index;
  }, [events]);
  const findEvent = useCallback((report: Timelog) => eventsById.get(report.eventSupabaseId ?? report.eid) ?? null, [eventsById]);

  const sharedApprovals = useSharedApprovals(timelogsQuery.data ?? [], events, contractors);
  const approvalProfileId = sharedApprovals.scope?.source === 'local' && currentProfileId
    ? localShiftWorkflowId('profile', currentProfileId) : currentProfileId;
  const canActOn = (report: Timelog) => isTimelogApprovalActionable(report, role, currentProfileId)
    || approvalProfileId !== currentProfileId && isTimelogApprovalActionable(report, role, approvalProfileId);
  const permittedReports = useMemo(() => {
    const reports = timelogsQuery.data ?? [];
    return role === 'coo' && scope === 'all'
      ? reports.filter(report => canReviewEventReport(report, findEvent(report), currentProfileId, true, approvalProfileId))
      : reports;
  }, [timelogsQuery.data, role, scope, findEvent, currentProfileId, approvalProfileId]);
  const timelogs = useMemo(() => {
    const safeTimelogs = permittedReports;
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeTimelogs;

    return safeTimelogs.filter((timelog) => {
      const event = findEvent(timelog);
      const contractor = findContractor(timelog.contractorProfileId);
      if (!event) return false;

      return (
        event.name.toLowerCase().includes(query)
        || event.job.toLowerCase().includes(query)
        || contractor?.name.toLowerCase().includes(query)
      );
    });
  }, [findContractor, findEvent, searchQuery, permittedReports]);

  const isCrew = role === 'crew';
  const isCrewMineScope = scope === 'mine' && isCrew;
  const mobileCrewMine = isMobile && isCrewMineScope;
  const getCrewReportDates = useCallback((report: Timelog) => {
    const dates = validTimelogDates(report);
    if (dates.length) return dates;
    const fallback = [findEvent(report)?.startDate, report.submittedAt, report.updatedAt]
      .find(date => date && isValid(parseISO(date)));
    return [fallback?.slice(0, 10) ?? format(new Date(), 'yyyy-MM-dd')];
  }, [findEvent]);
  const baseTimelogs = useMemo(() => (
    scope === 'mine'
      ? timelogs.filter((timelog) => timelog.contractorProfileId === currentProfileId)
      : timelogs
  ), [currentProfileId, scope, timelogs]);
  const monthReports = mobileApprovals ? permittedReports : baseTimelogs;
  const timelogMonthReferenceDate = useMemo(() => {
    const latest = monthReports.flatMap(mobileCrewMine ? getCrewReportDates : validTimelogDates).sort().at(-1);
    return latest ? parseISO(latest) : null;
  }, [getCrewReportDates, mobileCrewMine, monthReports]);
  const timelogPeriodMode = mobileCrewMine || (selectedPeriod === 'latest' && timelogMonthReferenceDate) ? 'month'
    : selectedPeriod === 'latest' ? 'all' : selectedPeriod;
  const selectedTimelogMonthDate = useMemo(() => {
    const reference = timelogMonthReferenceDate ?? new Date();
    const parsedDate = selectedTimelogMonth ? parseISO(selectedTimelogMonth) : reference;
    return isValid(parsedDate) ? parsedDate : reference;
  }, [selectedTimelogMonth, timelogMonthReferenceDate]);
  const selectedTimelogMonthStart = format(startOfMonth(selectedTimelogMonthDate), 'yyyy-MM-dd');
  const selectedTimelogMonthEnd = format(endOfMonth(selectedTimelogMonthDate), 'yyyy-MM-dd');
  const canFilterPeriod = isCrewMineScope || (scope === 'all' && role !== 'crew');
  const periodTimelogs = useMemo(() => (
    canFilterPeriod && timelogPeriodMode === 'month'
      ? baseTimelogs.filter(timelog => (mobileCrewMine ? getCrewReportDates(timelog) : timelog.days.map(day => day.d))
        .some(date => date >= selectedTimelogMonthStart && date <= selectedTimelogMonthEnd))
      : baseTimelogs
  ), [baseTimelogs, canFilterPeriod, getCrewReportDates, mobileCrewMine, selectedTimelogMonthEnd, selectedTimelogMonthStart, timelogPeriodMode]);
  const showingInbox = timelogFilter === 'inbox';
  const inbox = sharedApprovals.inboxFor(baseTimelogs);
  const waitingCount = searchQuery.trim() ? sharedApprovals.inboxFor(permittedReports).count : inbox.count;
  const visibleTimelogs = showingInbox ? baseTimelogs : timelogFilter === 'all'
    ? periodTimelogs
    : periodTimelogs.filter((timelog) => timelog.status === timelogFilter);
  const crewListMode: CrewTimelogListMode | undefined = mobileCrewMine ? showingInbox ? 'inbox' : 'history' : undefined;
  const filteringCrewInbox = crewListMode === 'inbox' && crewInboxStatus !== 'all';
  const filtered = showingInbox
    ? filteringCrewInbox ? inbox.legacy.filter(report => report.status === crewInboxStatus) : inbox.legacy
    : sharedApprovals.legacyOnly(visibleTimelogs);
  const crewRounds = crewListMode === 'inbox'
    ? filteringCrewInbox ? inbox.rounds.filter(group => group.round.status === crewInboxStatus) : inbox.rounds
    : crewListMode === 'history' ? sharedApprovals.groupsFor(visibleTimelogs).rounds : [];
  const crewVisibleCount = filtered.length + crewRounds.length;
  const managerEventView = scope === 'all' && !isCrew;
  const rounds = showingInbox ? inbox.rounds : managerEventView ? sharedApprovals.groupsFor(visibleTimelogs).rounds : undefined;
  const eventRounds = splitEventRounds(visibleTimelogs, managerEventView ? rounds ?? [] : [], sharedApprovals.scope?.source === 'local');
  const scopeKey = JSON.stringify([sharedApprovals.identityKey, currentProfileId, role, searchQuery, timelogFilter, viewMode, scope]);
  const [openedEvent, setOpenedEvent] = useState<{ key: string; id: EventId } | null>(null);
  const selectedEvent = openedEvent?.key === scopeKey ? openedEvent.id : null;
  const allByEvent = useMemo(() => {
    const byEvent = new Map<EventId, Timelog[]>();
    for (const report of permittedReports) {
      const key = report.eventSupabaseId ?? findEvent(report)?.supabaseId ?? report.eid;
      const list = byEvent.get(key);
      if (list) list.push(report);
      else byEvent.set(key, [report]);
    }
    return byEvent;
  }, [findEvent, permittedReports]);
  const reportsLoaded = Boolean(timelogsQuery.data) && sharedApprovals.ready !== false;
  const mobileListReady = reportsLoaded && Boolean(eventsQuery.data) && !eventsQuery.isError && !timelogsQuery.isError
    && (eventsQuery.data.length === 0 || eventsById.size > 0);
  useEffect(() => {
    if (approvalEventId == null || !reportsLoaded || !eventsQuery.data) return;
    const event = eventsById.get(approvalEventId);
    if (!event && eventsById.size < eventsQuery.data.length) return;
    const id = event?.supabaseId ?? event?.id;
    if (id != null && allByEvent.has(id)) {
      if (viewMode !== 'event') { setViewMode('event'); return; }
      setOpenedEvent({ key: scopeKey, id });
    }
    setApprovalEventId(null);
  }, [approvalEventId, reportsLoaded, eventsQuery.data, eventsById, allByEvent, scopeKey, viewMode, setApprovalEventId]);
  const empty = (mobileApprovals ? mobileListReady : reportsLoaded)
    && (crewListMode ? crewVisibleCount === 0 : showingInbox ? inbox.count === 0 : visibleTimelogs.length === 0);
  const emptyMessage = showingInbox && !filteringCrewInbox && !searchQuery.trim()
    ? 'Žádné výkazy teď nečekají na tebe.'
    : 'Žádné záznamy pro tento filtr';
  const title = scope === 'mine' ? 'Moje výkazy' : 'Schvalování';
  const showTimelogNotes = canSeeTimelogNote(role);
  const getSubmitActionLabel = (timelog: typeof baseTimelogs[number]) => {
    if (timelog.status === 'pending_crew_confirmation') return 'Potvrdit a odeslat';
    if (timelog.status === 'rejected') return 'Odeslat znovu';
    return 'Odeslat ke kontrole CH';
  };

  const filterOptions = useMemo(() => {
    const counts = {
      all: periodTimelogs.length,
      draft: periodTimelogs.filter((timelog) => timelog.status === 'draft').length,
      pending_crew_confirmation: periodTimelogs.filter((timelog) => timelog.status === 'pending_crew_confirmation').length,
      pending_ch: periodTimelogs.filter((timelog) => timelog.status === 'pending_ch').length,
      pending_coo: periodTimelogs.filter((timelog) => timelog.status === 'pending_coo').length,
      approved: periodTimelogs.filter((timelog) => timelog.status === 'approved').length,
      invoiced: periodTimelogs.filter((timelog) => timelog.status === 'invoiced').length,
      paid: periodTimelogs.filter((timelog) => timelog.status === 'paid').length,
      rejected: periodTimelogs.filter((timelog) => timelog.status === 'rejected').length,
    };

    return [
      { id: 'all', label: 'Vše', count: counts.all },
      { id: 'draft', label: 'Koncepty', count: counts.draft },
      { id: 'pending_crew_confirmation', label: isCrewMineScope ? 'K potvrzení' : 'Čeká Crew', count: counts.pending_crew_confirmation },
      { id: 'pending_ch', label: 'Čeká na kontrolu', count: counts.pending_ch },
      { id: 'pending_coo', label: 'Čeká COO', count: counts.pending_coo },
      { id: 'approved', label: 'Schváleno', count: counts.approved },
      { id: 'invoiced', label: 'Fakturováno', count: counts.invoiced },
      { id: 'paid', label: 'Zaplaceno', count: counts.paid },
      { id: 'rejected', label: 'Vráceno', count: counts.rejected },
    ];
  }, [isCrewMineScope, periodTimelogs]);
  const activeFilter = filterOptions.find((filter) => filter.id === timelogFilter) ?? filterOptions[0];

  const selectTimelogFilter = (filterId: string) => {
    if (managerEventView && filterId === 'all' && showingInbox) setViewMode('people');
    if (managerEventView && filterId === 'inbox' && !showingInbox) setViewMode('event');
    setTimelogFilter(filterId);
    setMobileFilterOpen(false);
  };

  const openCrewReport = (report: Timelog) => {
    if (!showingInbox) setSelectedTimelogMonth(selectedTimelogMonthStart);
    setEditingTimelog(report);
  };

  const moveTimelogMonth = (direction: 'prev' | 'next') => {
    const nextDate = direction === 'next'
      ? addMonths(selectedTimelogMonthDate, 1)
      : subMonths(selectedTimelogMonthDate, 1);

    setSelectedTimelogMonth(format(startOfMonth(nextDate), 'yyyy-MM-dd'));
  };

  const groups = new Map<EventId, { event: Event; eventId: EventId; timelogs: Timelog[] }>();
  function groupFor(event: Event) {
    const id = event.supabaseId ?? event.id;
    let group = groups.get(id);
    if (!group) {
      group = { event, eventId: id, timelogs: [] };
      groups.set(id, group);
    }
    return group;
  }
  for (const report of [...filtered, ...eventRounds.byReport.keys()]) {
    const event = findEvent(report);
    if (event) groupFor(event).timelogs.push(report);
  }
  if (showingInbox && selectedEvent !== null) {
    for (const event of events) {
      const key = event.supabaseId ?? event.id;
      if (selectedEvent === key && allByEvent.has(key)) groupFor(event);
    }
  }
  const queueTime = (reports: Timelog[]) => reports.reduce((latest, report) => {
    const round = eventRounds.byReport.get(report);
    if (!(round?.canAct ?? canActOn(report))) return latest;
    const queuedAt = report.status === 'pending_coo' ? getActiveTimelogApproval(report)?.requestedAt : report.submittedAt;
    return Math.max(latest, Date.parse(queuedAt ?? round?.round.updatedAt ?? '') || 1);
  }, 0);
  const groupedByEvent = [...groups.values()].map(group => {
    const actionableIds = new Set(group.timelogs.filter(report => eventRounds.byReport.get(report)?.canAct
      ?? canActOn(report)).map(report => report.id));
    const late = showingInbox && eventReportRows(allByEvent.get(group.eventId) ?? [], group.timelogs, actionableIds, () => '', false)
      .some(row => row.newInQueue);
    return { ...group, late, queuedAt: showingInbox ? queueTime(group.timelogs) : 0 };
  }).sort((a, b) => Number(b.late) - Number(a.late) || b.queuedAt - a.queuedAt
    || a.event.startDate.localeCompare(b.event.startDate) || a.event.name.localeCompare(b.event.name, 'cs'));

  const timelogActions = useTimelogApprovalActions({
    currentProfileId,
    timelogs: baseTimelogs,
    reviewSelection: sharedApprovals.reviewSelection,
    identityKey: sharedApprovals.identityKey,
  });
  const { dialog: timelogActionDialog, execute: executeTimelogAction, isPending: isTimelogActionPending } = timelogActions;

  const handleTimelogAction = useCallback((id: Timelog['id'], action: TimelogAction) => {
    executeTimelogAction([id], action);
  }, [executeTimelogAction]);

  const renderExport = (event: Event, compact = false) => {
    const id = event.supabaseId ?? event.id;
    const detail = getEventDetail(id);
    return <EventHoursExportButton compact={compact} availabilityFromDetail detail={{ ...detail, event, timelogs: allByEvent.get(id) ?? [] }} />;
  };

  const renderApprovalAssignee = (timelog: Timelog, event: Event) => {
    if (timelog.status !== 'pending_ch' && timelog.status !== 'pending_coo') return null;
    const approverName = getTimelogApprovalAssigneeName(timelog, event, contractors);
    if (!approverName) return null;

    return (
      <div className="mt-0.5 text-[11px] font-medium text-[color:var(--nodu-text-soft)]">
        Schvaluje: {approverName}
      </div>
    );
  };

  const renderReturnedReview = (timelog: Timelog) => {
    const returnedReason = timelog.reviewNote?.trim();
    if (timelog.status !== 'rejected' || !returnedReason) return null;

    return (
      <div className="mb-3 rounded-[18px] border border-[color:var(--nodu-error-border)] bg-[color:var(--nodu-error-bg)] p-3">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--nodu-error-text)]">
          Důvod vrácení
        </div>
        <div className="mt-2 rounded-[14px] bg-[color:rgb(var(--nodu-surface-rgb)/0.76)] px-3 py-2 text-xs font-medium text-[color:var(--nodu-text)]">
          {returnedReason}
        </div>
      </div>
    );
  };

  const renderTimelogDayRow = (timelogId: EventId, day: TimelogDay, index: number, mealAllowanceEnabled: boolean) => {
    const mealLabels = mealAllowanceEnabled
      ? normalizeMealSelection(day).map((meal) => MEAL_CONFIG.find((item) => item.type === meal)?.label ?? meal)
      : [];
    const dayHours = calculateDayHours(day.f, day.t);

    return (
      <div
        key={`${timelogId}-${index}-${day.d}-${day.f}-${day.t}-${day.type}-${mealLabels.join(',')}`}
        className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 sm:grid-cols-[3rem_minmax(0,1fr)_auto] rounded-[16px] bg-[color:rgb(var(--nodu-text-rgb)/0.035)] px-3 py-2 text-xs"
      >
        <span className="text-[color:var(--nodu-text-soft)]">{formatShortDate(day.d)}</span>
        <div className="min-w-0">
          <div className="font-mono font-semibold text-[color:var(--nodu-text)]">{day.f} - {day.t}</div>
          {mealLabels.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {mealLabels.map((mealLabel) => (
                <span key={`${timelogId}-${index}-${mealLabel}`} className="rounded-full bg-[rgba(34,139,112,0.1)] px-2 py-0.5 text-[11px] font-semibold text-[rgb(31,112,92)]">
                  {mealLabel}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="col-start-2 flex flex-wrap items-center gap-2 sm:col-start-auto sm:justify-end">
          <StatusBadge status={day.type} />
          <span className="min-w-[2.4rem] text-right font-semibold text-[color:var(--nodu-text-soft)]">{displayTimelogHours(dayHours)}</span>
        </div>
      </div>
    );
  };

  const shouldShowCrewConfirmedCorrection = (timelog: typeof filtered[number], changeSummary: string[]) => (
    role === 'crewhead'
    && timelog.status === 'pending_ch'
    && changeSummary.length > 0
  );

  const renderCrewConfirmedCorrectionNotice = (changeSummary: string[]) => (
    <div className="mb-3 rounded-[18px] border border-[color:rgb(var(--nodu-accent-rgb)/0.22)] bg-[color:rgb(var(--nodu-accent-rgb)/0.06)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--nodu-accent)]">
          Historie úpravy
        </div>
        <div className="rounded-full bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] px-2 py-0.5 text-[11px] font-semibold text-[color:var(--nodu-accent)]">
          Potvrzeno Crew po úpravě
        </div>
      </div>
      <div className="mt-2 space-y-1 text-xs font-medium text-[color:var(--nodu-text)]">
        {changeSummary.slice(0, 2).map((change) => (
          <div key={change}>{change}</div>
        ))}
        {changeSummary.length > 2 && (
          <div className="text-[color:var(--nodu-text-soft)]">
            + {changeSummary.length - 2} další změny v detailu
          </div>
        )}
      </div>
    </div>
  );

  const renderRowActions = (timelog: typeof filtered[number]) => (
    <div className="flex flex-wrap items-center gap-2 [&:empty]:hidden [&_button]:min-h-11">
      {role === 'crew' && timelog.status === 'pending_crew_confirmation' && <Button variant="outline" disabled={isTimelogActionPending}
        onClick={() => handleTimelogAction(timelog.id, 'dispute')}>Nesouhlasím se změnou</Button>}
      {canSubmitTimelog(timelog, role) && (
        <Button
          onClick={() => handleTimelogAction(timelog.id, 'sub')}
          disabled={isTimelogActionPending}
          size="sm"
          className="border border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] text-[11px] text-[color:var(--nodu-success-text)] shadow-[0_12px_24px_rgba(47,125,79,0.10)] hover:bg-[color:var(--nodu-success-bg-hover)] hover:shadow-[0_14px_28px_rgba(47,125,79,0.14)] hover:text-[color:var(--nodu-success-text)]"
        >
          {getSubmitActionLabel(timelog)}
        </Button>
      )}
      {timelog.status === 'pending_ch' && role === 'crewhead' && (
        <>
          <Button
            onClick={() => handleTimelogAction(timelog.id, 'ch')}
            disabled={isTimelogActionPending || Boolean(timelog.crewDisputedAt)}
            size="sm"
            className="border border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] text-[11px] text-[color:var(--nodu-success-text)] shadow-[0_12px_24px_rgba(47,125,79,0.10)] hover:bg-[color:var(--nodu-success-bg-hover)] hover:shadow-[0_14px_28px_rgba(47,125,79,0.14)] hover:text-[color:var(--nodu-success-text)]"
          >
            Schválit a poslat COO
          </Button>
          <Button
            onClick={() => handleTimelogAction(timelog.id, 'rej')}
            disabled={isTimelogActionPending}
            variant="outline"
            size="sm"
            className="border-[#e8b4a3] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39] text-[11px]"
          >
            Vrátit k opravě
          </Button>
        </>
      )}
      {timelog.status === 'pending_coo' && canActOn(timelog) && (
        <>
          <Button
            onClick={() => handleTimelogAction(timelog.id, 'coo')}
            disabled={isTimelogActionPending || Boolean(timelog.crewDisputedAt)}
            size="sm"
            className="border border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] text-[11px] text-[color:var(--nodu-success-text)] shadow-[0_12px_24px_rgba(47,125,79,0.10)] hover:bg-[color:var(--nodu-success-bg-hover)] hover:shadow-[0_14px_28px_rgba(47,125,79,0.14)] hover:text-[color:var(--nodu-success-text)]"
          >
            Schválit
          </Button>
          <Button
            onClick={() => handleTimelogAction(timelog.id, 'rej')}
            disabled={isTimelogActionPending}
            variant="outline"
            size="sm"
            className="border-[#e8b4a3] text-[#c45c39] hover:bg-[rgba(212,93,55,0.06)] hover:text-[#c45c39] text-[11px]"
          >
            Vrátit k opravě
          </Button>
        </>
      )}
      {(scope === 'mine' || !isCrew) && canEditTimelog(timelog, role, currentProfileId, findEvent(timelog)) && (
        <Button
          onClick={() => setEditingTimelog(timelog)}
          variant="outline"
          size="sm"
          className="ml-auto text-[11px]"
        >
          Upravit
        </Button>
      )}
    </div>
  );

  const openRound = (report: Timelog) => {
    const rounds = sharedApprovals.groupsFor([report]).rounds;
    if (!rounds.length || !rounds.every(round => round.complete) || !sharedApprovals.ready) return false;
    try {
      return sharedApprovals.reviewSelection([report.id]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Výkaz se mezitím změnil. Obnovte data.');
      return true;
    }
  };

  const renderReview = (report: Timelog, event: Event) => {
    const rounds = sharedApprovals.groupsFor([report]).rounds;
    if (rounds.length) return <div className="report-scroll"><div className="report-body">
      {sharedApprovals.cards([report], rounds)}
    </div></div>;
    const person = findContractor(report.contractorProfileId);
    const actionable = canActOn(report) && (!mobileApprovals || mobileListReady);
    const changes = buildTimelogChangeSummary(report);
    return <TimelogReviewDetails person={person?.name ?? 'Člen crew'} report={report} event={event} role={role} busy={isTimelogActionPending}
      canReadCrewNote={Boolean(currentProfileId && (getActiveTimelogApproval(report)?.approverProfileId === currentProfileId
        || getActiveTimelogApproval(report)?.approverProfileId === approvalProfileId))}
      rate={person?.hasKnownRate === false ? undefined : person?.rate}
      onEdit={(!mobileApprovals || mobileListReady) && canEditTimelog(report, role, currentProfileId, event) ? () => setEditingTimelog(report) : undefined}
      onReturn={actionable ? () => handleTimelogAction(report.id, 'rej') : undefined}
      onApprove={actionable && !report.crewDisputedAt ? () => handleTimelogAction(report.id, role === 'crewhead' ? 'ch' : 'coo') : undefined}>
      {renderApprovalAssignee(report, event)}
      {shouldShowCrewConfirmedCorrection(report, changes) && renderCrewConfirmedCorrectionNotice(changes)}
      {renderReturnedReview(report)}
    </TimelogReviewDetails>;
  };

  const renderOriginalTimelog = (timelog: Timelog, withinEvent = false) => {
    const contractor = findContractor(timelog.contractorProfileId);
    const event = findEvent(timelog);
    if (!crewListMode && (!event || !contractor)) return null;
    const title = event?.name ?? 'Akce není dostupná';
    const name = contractor?.name ?? 'Člen Crew';
    const hours = calculateTotalHours(timelog.days);
    const meals = calculateMealAllowance(timelog.days, { enabled: Boolean(event?.mealAllowanceEnabled) });
    const amount = contractor && contractor.hasKnownRate !== false ? hours * contractor.rate + timelog.km * KM_RATE + meals : null;
    const changes = buildTimelogChangeSummary(timelog);
    const showConfirmation = isCrewMineScope && timelog.status === 'pending_crew_confirmation' && changes.length > 0;
    const supplement = <>
      {event && renderApprovalAssignee(timelog, event)}
      {(timelog.km > 0 || meals > 0) && <p className="mt-1 text-[11px] text-[color:var(--nodu-text-soft)]">
        {timelog.km > 0 && `Cestovné ${timelog.km.toLocaleString('cs-CZ')} km`}
        {timelog.km > 0 && meals > 0 && ' · '}
        {meals > 0 && `Stravné ${formatCurrency(meals)}`}
      </p>}
    </>;
    const details = <>
      {showConfirmation && <div className="mt-2 rounded-xl border border-[color:rgb(var(--nodu-accent-rgb)/0.24)] bg-[color:rgb(var(--nodu-accent-rgb)/0.07)] p-2 text-xs">
        <div className="flex flex-wrap justify-between gap-1 font-semibold text-[color:var(--nodu-accent)]"><span>{correctionReviewStatus(timelog) === 'pending_coo' ? 'Upraveno COO' : 'Upraveno CH'}</span><span>Čeká na tvoje potvrzení</span></div>
        <div className="mt-1 space-y-1">{changes.slice(0, 2).map((change) => <div key={change}>{change}</div>)}
          {changes.length > 2 && <div>+ {changes.length - 2} další změny v detailu</div>}
        </div>
      </div>}
      {shouldShowCrewConfirmedCorrection(timelog, changes) && renderCrewConfirmedCorrectionNotice(changes)}
      {timelog.status === 'rejected' && !timelog.reviewNote?.trim() && isCrewMineScope && <div className="mt-2 rounded-xl bg-[color:var(--nodu-error-bg)] p-2 text-xs text-[color:var(--nodu-error-text)]"><div className="space-y-1"><div className="font-semibold">Důvod vrácení</div><p>Uprav výkaz a odešli ho znovu ke kontrole.</p></div></div>}
      {renderReturnedReview(timelog)}
      <details className="group/days mt-2 border-t border-[color:var(--nodu-border)]">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-[color:var(--nodu-text-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--nodu-accent)] [&::-webkit-details-marker]:hidden">
          Dny výkazu ({timelog.days.length})<ChevronDown size={14} aria-hidden="true" className="transition-transform group-open/days:rotate-180" />
        </summary>
        <div className="space-y-2 pb-2">{timelog.days.map((day, index) => renderTimelogDayRow(timelog.id, day, index, Boolean(event?.mealAllowanceEnabled)))}</div>
        {showTimelogNotes && timelog.note && <p className="pb-2 text-xs italic text-[color:var(--nodu-text-soft)]">"{timelog.note}"</p>}
      </details>
      {renderRowActions(timelog)}
    </>;

    if (crewListMode) return <CrewTimelogRow key={timelog.supabaseId ?? timelog.id}
      label={`Výkaz ${title} – ${name}`} title={title} status={timelog.status} mode={crewListMode}
      hours={hours} amount={amount} period={[crewTimelogPeriod([timelog]), event?.job].filter(Boolean).join(' · ')}
      onOpen={event && contractor ? () => openCrewReport(timelog) : undefined}>
      {event?.client && <p className="text-xs text-[var(--nodu-text-soft)]">{event.client}</p>}
      {supplement}{details}
    </CrewTimelogRow>;

    return <TimelogSummaryCard key={timelog.supabaseId ?? timelog.id}
      label={`Výkaz ${title} – ${name}`}
      person={isCrewMineScope ? undefined : { name, initials: contractor?.ii,
        nameControl: scope === 'all' && !isCrew && !withinEvent && event ? <PersonReviewTrigger
          key={JSON.stringify([scopeKey, timelog.supabaseId ?? timelog.id, event.supabaseId ?? event.id, timelog.contractorProfileId, timelog.status])}
          person={name} role={role} event={event} busy={isTimelogActionPending} openRound={() => openRound(timelog)}
          renderReview={() => renderReview(timelog, event)} /> : undefined }}
      status={<StatusBadge status={timelog.status} label={getTimelogStatusLabel(timelog.status, isCrewMineScope)} />}
      hours={hours} amount={amount}
      entries={[{ id: String(timelog.id), name: withinEvent ? undefined : title,
        job: withinEvent ? undefined : event?.job, period: timelogPeriod(timelog), client: withinEvent ? undefined : event?.client,
        supplement }]}
    >
      {details}
    </TimelogSummaryCard>;
  };

  const detailOpen = selectedEvent !== null && groupedByEvent.some(group => group.eventId === selectedEvent);
  const compactQueue = mobileApprovals && showingInbox && viewMode === 'event' && groupedByEvent.length >= 5;
  const mobileList = mobileApprovals && !detailOpen;
  if (isCrewMineScope && (timelogFilter === 'overview-earned' || timelogFilter === 'overview-pending' || timelogFilter === 'overview-missing')) {
    const reports = timelogsQuery.data ?? [];
    const loadMessage = eventsQuery.isError || timelogsQuery.isError ? 'Výkazy se nepodařilo načíst.'
      : !eventsQuery.data || !timelogsQuery.data ? 'Načítám výkazy…' : '';
    return <OverviewReportList filter={timelogFilter} events={eventsQuery.data ?? []}
      reports={reports} profileId={currentProfileId} contractor={findContractor(currentProfileId)}
      mobile={mobileCrewMine} search={searchQuery} loadMessage={loadMessage}
      onFilter={selectTimelogFilter} openReport={setEditingTimelog} onClearIncomeFilter={month => {
        setSelectedTimelogMonth(format(startOfMonth(month), 'yyyy-MM-dd'));
        setTimelogPeriodMode('month');
        selectTimelogFilter('all');
      }} />;
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} data-approval-queue-shell={mobileApprovals || mobileCrewMine || undefined}
      className={mobileCrewMine ? 'crew-timelogs' : undefined}>
      {mobileCrewMine && <MobileCrewPageHeader title={title} />}
      {mobileList && <header className="approval-list-header">
        <img src="/nodu-mark.svg" alt="" /><h1>{title}</h1><span>{ROLE_SHORT_LABELS[role]}</span>
      </header>}
      <div className={mobileCrewMine ? 'crew-timelogs-body' : mobileList ? 'approval-list-body' : undefined} data-compact={compactQueue || undefined}>
      {mobileList && <MobileApprovalToolbar role={role} inbox={showingInbox} waitingCount={mobileListReady ? waitingCount : undefined}
        onTab={selectTimelogFilter} search={searchQuery} onSearch={setSearchQuery} grouping={viewMode} onGrouping={setViewMode}
        compact={compactQueue} events={groupedByEvent.length} month={selectedTimelogMonthDate} byMonth={timelogPeriodMode === 'month'}
        onPeriod={setTimelogPeriodMode} moveMonth={moveTimelogMonth} status={timelogFilter} statuses={filterOptions} onStatus={selectTimelogFilter} />}
      {mobileCrewMine && <MobileCrewTimelogToolbar
        inbox={showingInbox} waitingCount={reportsLoaded ? waitingCount : undefined}
        countLabel={reportsLoaded ? formatTimelogCount(crewVisibleCount) : undefined}
        onTab={selectTimelogFilter} month={selectedTimelogMonthDate} moveMonth={moveTimelogMonth}
        status={showingInbox ? crewInboxStatus : activeFilter.id}
        statuses={showingInbox ? filterOptions.filter(option => option.id === 'all' || option.id === 'draft'
          || option.id === 'pending_crew_confirmation' || option.id === 'rejected') : filterOptions}
        onStatus={showingInbox ? setCrewInboxStatus : selectTimelogFilter}
      />}
      {!detailOpen && !mobileList && !mobileCrewMine && <div className="mb-6 space-y-4">
        <h1 className="pr-12 text-2xl font-semibold tracking-[-0.03em] text-[color:var(--nodu-text)]">{title}</h1>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Zobrazení výkazů" className="inline-flex max-w-full rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:var(--nodu-paper-strong)] p-1">
            {(['inbox', 'all'] as const).map(mode => {
              const active = mode === 'inbox' ? showingInbox : !showingInbox;
              return <button key={mode} type="button" aria-pressed={active} onClick={() => selectTimelogFilter(mode)}
                className={`min-h-11 rounded-[14px] px-3 text-sm font-semibold transition-colors sm:px-4 ${active
                  ? 'bg-[color:var(--nodu-accent-soft)] text-[color:var(--nodu-accent)]'
                  : 'text-[color:var(--nodu-text-soft)]'}`}>
                {mode === 'inbox' ? <>Čeká na mě <span className="ml-1 tabular-nums">{reportsLoaded ? `(${waitingCount})` : ''}</span></> : 'Všechny výkazy'}
              </button>;
            })}
          </div>

          {scope === 'all' && (
            <div className="inline-flex rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.92)] p-1 shadow-[0_12px_28px_rgba(47,38,31,0.08)]">
              <button
                aria-pressed={viewMode === 'event'}
                onClick={() => setViewMode('event')}
                className={`min-h-11 rounded-[14px] px-3.5 py-2 text-[11px] font-medium transition-all ${viewMode === 'event' ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)] shadow-[inset_0_0_0_1px_rgba(255,128,13,0.16)]' : 'text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
              >
                Po akci
              </button>
              <button
                aria-pressed={viewMode === 'people'}
                onClick={() => setViewMode('people')}
                className={`min-h-11 rounded-[14px] px-3.5 py-2 text-[11px] font-medium transition-all ${viewMode === 'people' ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)] shadow-[inset_0_0_0_1px_rgba(255,128,13,0.16)]' : 'text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
              >
                Po lidech
              </button>
            </div>
          )}
        </div>

        {scope === 'all' && !isCrew && <label className="flex min-h-11 items-center gap-2 rounded-xl border border-[var(--nodu-border)] bg-[var(--nodu-paper-strong)] px-3">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Hledat výkaz" placeholder="Akce, jméno nebo číslo zakázky" value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" />
        </label>}
        {!showingInbox && <section aria-label="Období a stav výkazů" className="space-y-3">
          {canFilterPeriod && (
            <div className="inline-flex rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.94)] p-1">
              {(['all', 'month'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={timelogPeriodMode === mode}
                  onClick={() => setTimelogPeriodMode(mode)}
                  className={`min-h-11 rounded-[14px] px-4 py-2 text-sm font-semibold ${timelogPeriodMode === mode ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)]' : 'text-[color:var(--nodu-text-soft)]'}`}
                >
                  {mode === 'all' ? 'Všechna období' : 'Po měsících'}
                </button>
              ))}
            </div>
          )}
          {canFilterPeriod && timelogPeriodMode === 'month' && (
            <div className="flex items-center justify-between rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.94)] p-1 shadow-[0_12px_28px_rgba(47,38,31,0.08)] sm:w-80">
              <button
                type="button"
                onClick={() => moveTimelogMonth('prev')}
                aria-label="Předchozí měsíc výkazů"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[14px] text-[color:var(--nodu-text-soft)] transition hover:bg-[color:rgb(var(--nodu-text-rgb)/0.06)] hover:text-[color:var(--nodu-text)]"
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <div className="text-sm font-semibold text-[color:var(--nodu-text)]">
                {format(selectedTimelogMonthDate, 'LLLL yyyy', { locale: cs })}
              </div>
              <button
                type="button"
                onClick={() => moveTimelogMonth('next')}
                aria-label="Další měsíc výkazů"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[14px] text-[color:var(--nodu-text-soft)] transition hover:bg-[color:rgb(var(--nodu-text-rgb)/0.06)] hover:text-[color:var(--nodu-text)]"
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          {isMobile ? (
            <div className="space-y-3">
              <div className="rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.94)] p-1 shadow-[0_12px_28px_rgba(47,38,31,0.08)]">
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen((open) => !open)}
                  aria-expanded={mobileFilterOpen}
                  aria-label={`Filtr výkazů: ${activeFilter.label}, ${activeFilter.count} záznamy`}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 text-left transition hover:bg-[color:rgb(var(--nodu-text-rgb)/0.04)]"
                >
                  <span className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--nodu-text-soft)]">
                    <SlidersHorizontal size={15} aria-hidden="true" />
                    Filtr
                  </span>
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-[color:var(--nodu-text)]">
                    {activeFilter.label}
                    <span className="rounded-full bg-[color:rgb(var(--nodu-accent-rgb)/0.14)] px-2 py-0.5 text-xs text-[color:var(--nodu-accent)]">
                      {activeFilter.count}
                    </span>
                  </span>
                </button>

                {mobileFilterOpen && (
                  <div className="grid grid-cols-2 gap-2 px-2 pb-2 pt-1">
                    {filterOptions.map((filter) => (
                      <button
                        key={filter.id}
                        type="button"
                        onClick={() => selectTimelogFilter(filter.id)}
                        aria-label={`${filter.label} ${filter.count}`}
                        aria-pressed={timelogFilter === filter.id}
                        className={`inline-flex min-h-11 items-center justify-between rounded-[14px] px-3 py-2 text-sm font-semibold transition-all ${timelogFilter === filter.id ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)] shadow-[inset_0_0_0_1px_rgba(255,128,13,0.16)]' : 'bg-[color:rgb(var(--nodu-text-rgb)/0.04)] text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
                      >
                        <span>{filter.label}</span>
                        <span className={`rounded-full px-1.5 py-0.5 text-xs ${timelogFilter === filter.id ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.16)]' : 'bg-[color:rgb(var(--nodu-text-rgb)/0.08)]'}`}>
                          {filter.count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex w-fit flex-wrap gap-1 rounded-[18px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.92)] p-1 shadow-[0_12px_28px_rgba(47,38,31,0.08)]">
              {filterOptions.map((filter) => (
                <button
                  key={filter.id}
                  onClick={() => setTimelogFilter(filter.id)}
                  aria-label={`${filter.label} ${filter.count}`}
                  aria-pressed={timelogFilter === filter.id}
                  className={`inline-flex items-center gap-2 rounded-[14px] px-2 py-2 text-[11px] font-medium transition-all ${timelogFilter === filter.id ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)] shadow-[inset_0_0_0_1px_rgba(255,128,13,0.16)]' : 'text-[color:var(--nodu-text-soft)] hover:text-[color:var(--nodu-text)]'}`}
                >
                  <span>{filter.label}</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${timelogFilter === filter.id ? 'bg-[color:rgb(var(--nodu-accent-rgb)/0.16)]' : 'bg-[color:rgb(var(--nodu-text-rgb)/0.08)] text-[color:var(--nodu-text-soft)]'}`}>
                    {filter.count}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>}
      </div>}

      {((!timelogsQuery.data && sharedApprovals.ready) || (timelogsQuery.isError && (mobileList || mobileCrewMine || !timelogsQuery.data))) && <p role="status" className="mb-3 text-sm text-[color:var(--nodu-text-soft)]">
        {timelogsQuery.isError ? 'Výkazy se nepodařilo načíst.' : 'Načítám výkazy…'}
      </p>}
      {mobileList && (eventsQuery.isError || (!eventsQuery.data && timelogsQuery.data)) && <p role="status" className="text-sm text-[var(--nodu-text-soft)]">
        {eventsQuery.isError ? 'Akce se nepodařilo načíst.' : 'Načítám akce…'}
      </p>}
      {!detailOpen && sharedApprovals.cards(visibleTimelogs, crewListMode ? crewRounds : managerEventView ? eventRounds.separate : rounds,
        scope === 'all' && !isCrew ? renderExport : undefined, crewListMode ? { mode: crewListMode, openReport: openCrewReport } : undefined)}

      {scope === 'all' && viewMode === 'event' ? (
        <div className={mobileList ? 'approval-event-list' : 'space-y-4'}>
          {groupedByEvent.filter(group => !detailOpen || group.eventId === selectedEvent).map((group) => {
            if (role === 'coo' || role === 'crewhead') {
              const reports = allByEvent.get(group.eventId) ?? group.timelogs;
              const detail = getEventDetail(group.eventId);
              const roster = detail.hasExplicitRoster ? detail.crewAssignments : null;
              const ready = reportsLoaded && Boolean(eventsQuery.data) && !timelogsQuery.isError && !eventsQuery.isError;
              const personName = (report: Timelog) => findContractor(report.contractorProfileId)?.name
                ?? detail.crewAssignments.find(person => person.contractorProfileId === report.contractorProfileId)?.name ?? 'Člen crew';
              const actionableIds = new Set(group.timelogs.filter(report => eventRounds.byReport.get(report)?.canAct
                ?? canActOn(report)).map(report => report.id));
              const batchReports = group.timelogs.filter(report => !report.crewDisputedAt && actionableIds.has(report.id));
              const legacyEntries = batchReports.filter(report => !eventRounds.byReport.has(report)
                && canActOn(report)).map(report => ({ report, name: personName(report) }));
              const legacyIds = legacyEntries.map(entry => entry.report.id);
              const eligibleRounds = batchReports.flatMap(report => {
                const round = eventRounds.byReport.get(report);
                return round?.canAct ? [{ group: round, report, name: personName(report) }] : [];
              });
              const batchIds = new Set([...legacyIds, ...eligibleRounds.map(entry => entry.report.id)]);
              const submittedPeople = new Set(reports.filter(report => report.status !== 'draft').map(report => report.contractorProfileId));
              const wholeEvent = ready && roster?.length && roster.every(person => person.contractorProfileId && submittedPeople.has(person.contractorProfileId))
                && reports.every(report => report.contractorProfileId && batchIds.has(report.id));
              const actionLabel = (count: number) => {
                const selection = wholeEvent && count > 1 && count === batchIds.size ? 'celou akci' : formatTimelogCount(count);
                if (mobileApprovals && count === 2 && selection !== 'celou akci') {
                  return role === 'crewhead' ? 'Předat oba výkazy COO' : 'Schválit oba výkazy';
                }
                return role === 'crewhead' ? `Předat ${selection} COO` : `Schválit ${selection} k proplacení`;
              };
              return <EventApprovalPanel key={JSON.stringify([scopeKey, group.eventId])} event={group.event} role={role} compact={compactQueue}
                open={selectedEvent === group.eventId} reports={reports} visibleReports={group.timelogs} actionableIds={actionableIds} batchIds={batchIds}
                roster={roster} reportsComplete={ready}
                includeHistory={showingInbox && !searchQuery.trim()}
                onExpandedChange={open => setOpenedEvent(open ? { key: scopeKey, id: group.eventId } : null)}
                amountFor={report => {
                  const person = findContractor(report.contractorProfileId);
                  return !person || person.hasKnownRate === false ? null : calculateTotalHours(report.days) * person.rate
                    + report.km * KM_RATE + calculateMealAllowance(report.days, { enabled: Boolean(group.event.mealAllowanceEnabled) });
                }}
                personName={personName}
                assigneeName={report => getTimelogApprovalAssigneeName(report, group.event, contractors)}
                bulkAction={<EventRoundBatchAction event={group.event} entries={eligibleRounds} legacyEntries={legacyEntries}
                  label={actionLabel(batchIds.size)} disabled={isTimelogActionPending || !ready}
                  legacyOnlyAction={legacyIds.length > 0 && <Button size="sm" className="min-h-11" disabled={isTimelogActionPending || !ready}
                    onClick={() => executeTimelogAction(legacyIds, role === 'crewhead' ? 'ch' : 'coo')}>
                    {role === 'crewhead' ? <ArrowRight size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
                    {actionLabel(legacyIds.length)}</Button>} />}
                exportAction={renderExport(group.event, mobileApprovals)}
                onOpenReview={openRound} reviewBusy={isTimelogActionPending}
                renderReview={report => renderReview(report, group.event)} />;
            }
            const totalHours = group.timelogs.reduce((sum, timelog) => sum + calculateTotalHours(timelog.days), 0);
            const totalAmount = group.timelogs.reduce((sum, timelog) => {
              const contractor = findContractor(timelog.contractorProfileId);
              if (!contractor) return sum;
              return sum + (calculateTotalHours(timelog.days) * contractor.rate) + (timelog.km * KM_RATE) + calculateMealAllowance(timelog.days, { enabled: Boolean(group.event.mealAllowanceEnabled) });
            }, 0);

            return (
              <div key={group.eventId} className="nodu-panel rounded-[20px] p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3 border-b border-[color:rgb(var(--nodu-text-rgb)/0.08)] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="jn nodu-job-badge px-2 py-1 text-sm">{group.event.job}</span>
                      <span className="text-base font-semibold text-[color:var(--nodu-text)]">{group.event.name}</span>
                    </div>
                    <div className="mt-1 text-xs text-[color:var(--nodu-text-soft)]">
                      {formatTimelogCount(group.timelogs.length)}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xl font-semibold text-[color:var(--nodu-text)]">{formatCurrency(totalAmount)}</div>
                    <div className="text-xs text-[color:var(--nodu-text-soft)]">{displayTimelogHours(totalHours)} celkem</div>
                  </div>
                </div>

                <div className="space-y-3">
                  {group.timelogs.map((timelog) => renderOriginalTimelog(timelog, true))}
                </div>
              </div>
            );
          })}

          {empty && groupedByEvent.length === 0 && (
            <div className="nodu-panel rounded-[24px] p-10 text-center text-sm text-[color:var(--nodu-text-soft)]">
              {emptyMessage}
            </div>
          )}
        </div>
      ) : mobileApprovals ? (
        <div className="approval-people-list">
          {groupedByEvent.map((group, index) => <MobileApprovalHistory key={JSON.stringify([scopeKey, group.eventId, selectedTimelogMonthStart, timelogPeriodMode])}
            reports={group.timelogs} event={group.event} role={role} countLabel={formatTimelogCount(group.timelogs.length)}
            findPerson={findContractor} isActionable={report => eventRounds.byReport.get(report)?.canAct ?? canActOn(report)}
            busy={isTimelogActionPending} openRound={openRound} renderReview={renderReview}
            collapseHistory={!searchQuery.trim() && timelogFilter === 'all'} firstGroup={index === 0} />)}
          {empty && <p className="p-6 text-center text-sm">{emptyMessage}</p>}
        </div>
      ) : managerEventView ? (
        <div className="space-y-5">
          {groupedByEvent.map(group => <section key={group.eventId} aria-label={group.event.name}>
            <div className="flex items-baseline justify-between gap-2"><h2 className="font-semibold">{group.event.name}</h2>
              <span className="text-xs text-[var(--nodu-text-soft)]">{formatTimelogCount(group.timelogs.length)}</span></div>
            <div className="approval-people-cards">{group.timelogs.map(report => {
              const person = findContractor(report.contractorProfileId);
              const name = person?.name ?? 'Člen crew';
              return <PersonReviewTrigger key={JSON.stringify([scopeKey, report.supabaseId ?? report.id, report.contractorProfileId, report.status])}
                person={name} role={role} event={group.event} busy={isTimelogActionPending} openRound={() => openRound(report)}
                row={<><span className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="rounded-xl bg-[var(--nodu-accent-soft)] p-2 text-xs font-semibold">{person?.ii}</span>
                  <span><strong className="block text-sm">{name}</strong><span className="text-xs text-[var(--nodu-text-soft)]"><StatusBadge status={report.status} /> · {timelogPeriod(report)}</span>
                    {report.crewDisputedAt && <small className="block font-semibold text-[var(--nodu-warning-text)]">Nesouhlas crew</small>}</span></span>
                  <span className="flex items-center gap-2 text-sm">{displayTimelogHours(calculateTotalHours(report.days))}<ChevronRight size={15} /></span></>}
                renderReview={() => renderReview(report, group.event)} />;
            })}</div>
          </section>)}
          {empty && <p className="p-6 text-center text-sm">{emptyMessage}</p>}
        </div>
      ) : (
        <div className={mobileCrewMine ? undefined : 'space-y-3'}>
          {filtered.map((timelog) => renderOriginalTimelog(timelog))}

          {empty && (
            <div className="nodu-panel rounded-[24px] p-10 text-center text-sm text-[color:var(--nodu-text-soft)]">
              {emptyMessage}
            </div>
          )}
        </div>
      )}
      </div>
      {timelogActionDialog}
    </motion.div>
  );
};

export default TimelogsView;
