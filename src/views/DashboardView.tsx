import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ChevronRight, UserPlus } from 'lucide-react';
import { motion } from 'framer-motion';
import { endOfMonth, format, startOfMonth } from 'date-fns';
import { cs } from 'date-fns/locale';
import { useAppContext } from '../context/useAppContext';
import { useAuth } from '../app/providers/useAuth';
import { useSharedApprovals } from '../features/shift-workflows/useSharedApprovals';
import { Contractor, Event, EventApplication, Timelog } from '../types';
import { calculateTotalHours, formatDateRange, getDatesBetween, getEventStatus } from '../utils';
import StatCard from '../components/shared/StatCard';
import StatusBadge from '../components/shared/StatusBadge';
import { useIsMobile } from '../hooks/use-mobile';
import {
  getTimelogDependencies,
} from '../features/timelogs/services/timelogs.service';
import { getPendingEventApplications } from '../features/events/services/events.service';
import { useEventsQuery } from '../features/events/queries/useEventsQuery';
import { useTimelogsQuery } from '../features/timelogs/queries/useTimelogsQuery';
import { useReceiptsQuery } from '../features/receipts/queries/useReceiptsQuery';
import { useInvoicesQuery } from '../features/invoices/queries/useInvoicesQuery';
import { getActiveTimelogApproval, getTimelogReviewKey } from '../features/timelogs/services/timelog-approval-state';
import { useTimelogApprovalActions } from '../features/timelogs/hooks/useTimelogApprovalActions';
import DashboardApprovalRow from './DashboardApprovalRow';
import DashboardPriorities from './DashboardPriorities';
import { NotificationBell } from '../features/notifications/NotificationCenter';
import { canReviewEventReport } from '../features/timelogs/services/timelog-permissions';
import { localShiftWorkflowId } from '../features/shift-workflows/shift-workflows.local';
import { splitEventRounds } from '../features/shift-workflows/approval-inbox';

type PendingCrewApplicationViewModel = {
  application: EventApplication;
  event: Event;
  contractor: Contractor;
};

const idsMatch = (left: unknown, right: unknown): boolean => (
  left != null && right != null && String(left) === String(right)
);

const applicationMatchesDashboardEvent = (application: EventApplication, event: Event): boolean => (
  idsMatch(application.eventId, event.id)
  || idsMatch(application.eventId, event.supabaseId)
  || idsMatch(application.eventSupabaseId, event.supabaseId)
  || idsMatch(application.eventSupabaseId, event.id)
);

const DashboardView = () => {
  const {
    role,
    searchQuery,
    setCurrentTab,
    setTimelogFilter,
    setSelectedEventId,
    setEventTab,
    setEditingTimelog,
    setApprovalEventId,
    setEventListDate,
    setEventsViewMode,
    setEventsFilter,
  } = useAppContext();
  const { currentProfileId } = useAuth();
  const eventsQuery = useEventsQuery();
  const timelogsQuery = useTimelogsQuery();
  const receiptsQuery = useReceiptsQuery();
  const invoicesQuery = useInvoicesQuery();
  const isMobile = useIsMobile();
  const currentDate = new Date();
  const monthStart = format(startOfMonth(currentDate), 'yyyy-MM-dd');
  const monthEnd = format(endOfMonth(currentDate), 'yyyy-MM-dd');
  const monthLabel = format(currentDate, 'LLLL yyyy', { locale: cs });

  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [events, setEvents] = useState<Event[]>([]);

  const loadData = useCallback(() => {
    const dependencies = getTimelogDependencies();
    setContractors(dependencies.contractors ?? []);
    setEvents(eventsQuery.data ?? []);
  }, [eventsQuery.data]);

  useEffect(() => {
    loadData();
  }, [eventsQuery.data, invoicesQuery.data, loadData, timelogsQuery.data, receiptsQuery.data]);

  const findContractor = useCallback((contractorProfileId?: string) => (
    contractorProfileId
      ? contractors.find((contractor) => contractor.profileId === contractorProfileId) ?? null
      : null
  ), [contractors]);

  const filteredEvents = useMemo(() => {
    const safeEvents = eventsQuery.data ?? [];
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeEvents;

    return safeEvents.filter((event) => (
      event.name.toLowerCase().includes(query) || event.job.toLowerCase().includes(query)
    ));
  }, [eventsQuery.data, searchQuery]);

  const eventsById = useMemo(() => {
    const result = new Map<string, Event>();
    for (const event of events) {
      result.set(String(event.id), event);
      if (event.supabaseId) result.set(event.supabaseId, event);
    }
    return result;
  }, [events]);
  const findTimelogEvent = useCallback((report: Timelog) => eventsById.get(report.eventSupabaseId ?? String(report.eid)), [eventsById]);
  const sharedApprovals = useSharedApprovals(timelogsQuery.data ?? [], events, contractors);
  const approvalProfileId = sharedApprovals.scope?.source === 'local' && currentProfileId
    ? localShiftWorkflowId('profile', currentProfileId) : currentProfileId;
  const reportsInScope = useMemo(() => {
    const reports = timelogsQuery.data ?? [];
    return role === 'coo' ? reports.filter(report => canReviewEventReport(report, findTimelogEvent(report), currentProfileId, true, approvalProfileId)) : reports;
  }, [timelogsQuery.data, role, findTimelogEvent, currentProfileId, approvalProfileId]);
  const timelogs = useMemo(() => {
    const safeTimelogs = reportsInScope;
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeTimelogs;

    return safeTimelogs.filter((timelog) => {
      const event = findTimelogEvent(timelog);
      const contractor = findContractor(timelog.contractorProfileId);
      if (!event || !contractor) return false;

      return (
        event.name.toLowerCase().includes(query)
        || event.job.toLowerCase().includes(query)
        || contractor.name.toLowerCase().includes(query)
      );
    });
  }, [findTimelogEvent, findContractor, searchQuery, reportsInScope]);

  const receipts = useMemo(() => {
    const safeReceipts = receiptsQuery.data ?? [];
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeReceipts;

    return safeReceipts.filter((receipt) => {
      const event = events.find((item) => item.id === receipt.eid);
      const contractor = findContractor(receipt.contractorProfileId);
      if (!event || !contractor) return false;

      return (
        receipt.title.toLowerCase().includes(query)
        || receipt.vendor.toLowerCase().includes(query)
        || receipt.job.toLowerCase().includes(query)
        || event.name.toLowerCase().includes(query)
        || contractor.name.toLowerCase().includes(query)
      );
    });
  }, [events, findContractor, receiptsQuery.data, searchQuery]);

  const filteredInvoices = useMemo(() => {
    const safeInvoices = invoicesQuery.data ?? [];
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeInvoices;

    return safeInvoices.filter((invoice) => {
      const event = invoice.eid ? events.find((item) => item.id === invoice.eid) : null;
      const contractor = findContractor(invoice.contractorProfileId);

      return (
        invoice.id.toLowerCase().includes(query)
        || invoice.job.toLowerCase().includes(query)
        || contractor?.name.toLowerCase().includes(query)
        || event?.name.toLowerCase().includes(query)
        || event?.job.toLowerCase().includes(query)
        || false
      );
    });
  }, [events, findContractor, invoicesQuery.data, searchQuery]);

  const roleLabel = role === 'crewhead' ? 'Pohled CrewHead' : 'Pohled COO';
  const reviewLabel = role === 'crewhead' ? 'Ke kontrole (CH)' : 'Ke schvaleni (COO)';

  const inbox = sharedApprovals.inboxFor(role === 'crew' ? [] : timelogs);
  const pendingForMe = searchQuery.trim() && role !== 'crew'
    ? sharedApprovals.inboxFor(reportsInScope).count
    : inbox.count;
  const emptyApprovalMessage = searchQuery.trim()
    ? 'Žádné výkazy neodpovídají hledání.'
    : 'Žádné výkazy teď nečekají na tebe.';
  const reviewScope = JSON.stringify([sharedApprovals.identityKey, currentProfileId, role]);
  const [review, setReview] = useState<{ report: Timelog; key: string; scope: string } | null>(null);
  const reviewActions = useTimelogApprovalActions({
    currentProfileId, timelogs: review ? [review.report] : [],
    identityKey: JSON.stringify([reviewScope, review?.key]),
    reviewSelection: ids => {
      const shared = sharedApprovals.reviewSelection(ids);
      if (shared) setReview(null);
      return shared;
    },
    onSuccess: (reports, action) => {
      setReview(null);
      if (action !== 'ch' && action !== 'coo') return;
      const updated = reports?.find(report => review?.report.supabaseId
        ? report.supabaseId === review.report.supabaseId : report.id === review?.report.id);
      if (updated) setEditingTimelog(updated);
    },
  });
  const visibleApprovals = inbox.legacy.slice(0, isMobile ? 3 : 4);
  const reviewIsCurrent = Boolean(review && review.scope === reviewScope
    && visibleApprovals.some(report => getTimelogReviewKey(report) === review.key));
  useLayoutEffect(() => {
    // Successful writes can remove the queue row before the service returns its committed report.
    if (review && !reviewIsCurrent && (!reviewActions.isPending || review.scope !== reviewScope)) setReview(null);
  }, [review, reviewIsCurrent, reviewActions.isPending, reviewScope]);
  const approvalRows = visibleApprovals.map(timelog => {
    const contractor = findContractor(timelog.contractorProfileId);
    const event = findTimelogEvent(timelog);
    if (!contractor || !event) return null;
    const key = getTimelogReviewKey(timelog);
    const assignedProfile = getActiveTimelogApproval(timelog)?.approverProfileId;
    return <DashboardApprovalRow
      key={JSON.stringify([reviewScope, key])}
      timelog={timelog} contractor={contractor} event={event} isMobile={isMobile}
      canReadCrewNote={Boolean(assignedProfile && (assignedProfile === currentProfileId || assignedProfile === approvalProfileId))}
      reviewed={reviewIsCurrent && review?.key === key ? review.report : null}
      onReview={report => setReview(report ? { report, key: getTimelogReviewKey(report), scope: reviewScope } : null)}
      actions={reviewActions} currentProfileId={currentProfileId} reviewSelection={sharedApprovals.reviewSelection}
    />;
  });
  const pendingInvoices = filteredInvoices.filter((invoice) => invoice.status === 'sent').length;
  const pendingReceipts = receipts.filter((receipt) => receipt.status === 'submitted' || receipt.status === 'approved').length;
  const approvedHours = timelogs
    .filter((timelog) => timelog.status === 'approved' || timelog.status === 'invoiced' || timelog.status === 'paid')
    .reduce((sum, timelog) => sum + calculateTotalHours(
      timelog.days.filter(day => day.d >= monthStart && day.d <= monthEnd),
    ), 0);
  const actionableEvents = filteredEvents.filter((event) => getEventStatus(event) !== 'past');
  const needsFilling = actionableEvents.filter((event) => event.filled < event.needed).length;
  const incompleteEvents = actionableEvents.filter((event) => (
    !event.address?.trim()
    || (!event.contactProfileId && !event.contactPerson?.trim())
  ));
  const incompleteCrewProfiles = contractors.filter((contractor) => (
    !contractor.phone?.trim()
    || !contractor.email?.trim()
    || !contractor.bank?.trim()
  ));
  const timelogsWaitingForCrew = timelogs.filter((timelog) => timelog.status === 'pending_crew_confirmation');
  const incompleteTotal = incompleteEvents.length + incompleteCrewProfiles.length + timelogsWaitingForCrew.length;
  const upcomingEvents = actionableEvents
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.name.localeCompare(b.name))
    .slice(0, 10);
  const pendingCrewApplications = useMemo<PendingCrewApplicationViewModel[]>(() => (
    getPendingEventApplications()
      .map((application) => {
        const event = actionableEvents.find((item) => applicationMatchesDashboardEvent(application, item));
        const contractor = findContractor(application.contractorProfileId);

        return event && contractor ? { application, event, contractor } : null;
      })
      .filter((item): item is PendingCrewApplicationViewModel => Boolean(item))
      .sort((a, b) => (
        a.event.startDate.localeCompare(b.event.startDate)
        || a.event.name.localeCompare(b.event.name)
        || a.contractor.name.localeCompare(b.contractor.name)
      ))
  ), [actionableEvents, findContractor]);
  const pendingApplicationEventsCount = new Set(pendingCrewApplications.map((item) => item.event.supabaseId ?? item.event.id)).size;

  const incompletePriorityItems = [
    ...incompleteEvents.slice(0, 2).map((event) => ({
      id: `event-${event.id}`,
      title: event.name,
      detail: !event.address?.trim() ? 'Chybí adresa' : 'Chybí kontakt',
      onClick: () => openEventDetail(event),
    })),
    ...timelogsWaitingForCrew.slice(0, 2).map((timelog) => {
      const event = findTimelogEvent(timelog);
      const contractor = findContractor(timelog.contractorProfileId);

      return {
        id: `timelog-${timelog.id}`,
        title: event?.name ?? 'Výkaz práce',
        detail: contractor ? `${contractor.name} čeká na potvrzení` : 'Čeká na potvrzení crew',
        onClick: () => setEditingTimelog(timelog),
      };
    }),
    ...incompleteCrewProfiles.slice(0, 2).map((contractor) => ({
      id: `crew-${contractor.profileId ?? contractor.id}`,
      title: contractor.name,
      detail: 'Chybí údaje v profilu',
      onClick: () => openTab('crew'),
    })),
  ].slice(0, 3);

  const openEventDetail = (event: Event, tab = 'overview') => {
    setCurrentTab('events');
    setSelectedEventId(event.supabaseId ?? event.id);
    setEventTab(tab);
  };

  const openTab = (tab: string) => {
    setSelectedEventId(null);
    setCurrentTab(tab);
  };

  const formatCount = (value: number, one: string, few: string, many: string) => {
    const label = value === 1 ? one : value >= 2 && value <= 4 ? few : many;
    return `${value} ${label}`;
  };

  const formatIncompleteSummary = (value: number) => {
    if (value === 1) return '1 položka vyžaduje doplnění';
    if (value >= 2 && value <= 4) return `${value} položky vyžadují doplnění`;
    return `${value} položek vyžaduje doplnění`;
  };

  const formatApplicationTimeRange = (application: EventApplication) => {
    if (application.plannedFrom && application.plannedTo) {
      return `${application.plannedFrom}-${application.plannedTo}`;
    }

    if (application.plannedFrom) return `Od ${application.plannedFrom}`;
    if (application.plannedTo) return `Do ${application.plannedTo}`;
    return 'Bez návrhu času';
  };

  const openIncompleteItems = () => {
    if (incompleteEvents.length > 0) {
      openTab('events');
      return;
    }

    if (timelogsWaitingForCrew.length > 0) {
      openTab('timelogs');
      setTimelogFilter('pending_crew_confirmation');
      return;
    }

    openTab('crew');
  };

  if (isMobile && (role === 'crewhead' || role === 'coo')) {
    const reportsByEvent = new Map<Event, Timelog[]>();
    for (const report of reportsInScope) {
      const event = findTimelogEvent(report);
      if (!event) continue;
      const group = reportsByEvent.get(event);
      if (group) group.push(report); else reportsByEvent.set(event, [report]);
    }
    const eventRounds = splitEventRounds(timelogs, inbox.rounds, sharedApprovals.scope?.source === 'local');
    const eventQueueIds = new Set([...inbox.legacy, ...eventRounds.byReport.keys()].map(report => report.id));
    const actionableIds = new Set([...inbox.legacy, ...inbox.rounds.flatMap(group => group.timelogs)].map(report => report.id));
    const openDay = (date: string) => {
      setEventListDate(date);
      setEventsViewMode('list');
      setEventsFilter('upcoming');
      openTab('events');
    };
    const openApprovals = (event?: Event) => {
      setTimelogFilter('inbox');
      setApprovalEventId(event ? event.supabaseId ?? event.id : null);
      openTab('timelogs');
    };
    return (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="nodu-management-overview-mobile dashboard-priorities">
        <header className="nodu-management-overview-header">
          <div className="dashboard-mobile-bar">
            <h1><img src="/nodu-mark.svg" alt="" />Přehled</h1>
            <span>{role === 'crewhead' ? 'CH' : 'COO'}</span>
            <NotificationBell />
          </div>
          <time dateTime={format(currentDate, 'yyyy-MM-dd')}>{format(currentDate, 'EEEE d. MMMM', { locale: cs })}</time>
          <p className="dashboard-greeting">Dobrý den</p>
        </header>
        <DashboardPriorities now={currentDate} events={filteredEvents} reportsByEvent={reportsByEvent}
          count={inbox.count} ready={Boolean(timelogsQuery.data) && sharedApprovals.ready !== false} actionableIds={actionableIds}
          eventQueueIds={eventQueueIds} openDay={openDay} openEvent={(event, date) => {
            if (date) setEventListDate(date);
            openEventDetail(event);
          }} openApprovals={openApprovals}>
          {sharedApprovals.cards(timelogs, inbox.rounds)}
          {approvalRows}
          {reviewActions.dialog}
        </DashboardPriorities>

        {pendingCrewApplications.length > 0 && (
          <details className="dashboard-priority-disclosure">
            <summary>Přihlášky crew <small>{formatCount(pendingCrewApplications.length, 'nová', 'nové', 'nových')}</small></summary>
            <section aria-label="Přihlášky crew">
            <div className="nodu-management-overview-section-header">
              <h2>Čekající přihlášky</h2>
              <button type="button" onClick={() => openEventDetail(pendingCrewApplications[0].event)}>
                Otevřít
              </button>
            </div>
            <div className="nodu-management-overview-incomplete-summary">
              <strong>{formatCount(pendingCrewApplications.length, 'přihláška čeká', 'přihlášky čekají', 'přihlášek čeká')}</strong>
              <div className="nodu-management-overview-incomplete-chips">
                <span>{formatCount(pendingApplicationEventsCount, 'akce', 'akce', 'akcí')}</span>
              </div>
            </div>
            <div className="nodu-management-overview-list nodu-management-overview-list--compact">
              {pendingCrewApplications.slice(0, 3).map(({ application, event, contractor }) => (
                <button
                  key={application.supabaseId ?? application.id}
                  type="button"
                  className="nodu-management-overview-row nodu-management-overview-row--compact"
                  onClick={() => openEventDetail(event)}
                >
                  <span className="nodu-management-overview-tile-icon"><UserPlus size={18} aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <strong>{contractor.name}</strong>
                    <span>{event.name} · {formatApplicationTimeRange(application)}</span>
                  </div>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
            </section>
          </details>
        )}

        <details className="dashboard-priority-disclosure">
          <summary>Rozpracované položky <small>{formatCount(incompleteTotal, 'položka', 'položky', 'položek')}</small></summary>
          <section aria-label="Rozpracované">
          <div className="nodu-management-overview-section-header">
            <h2>Rozpracované</h2>
            <button type="button" onClick={openIncompleteItems}>Zobrazit</button>
          </div>
          <div className="nodu-management-overview-incomplete-summary">
            <strong>{formatIncompleteSummary(incompleteTotal)}</strong>
            <div className="nodu-management-overview-incomplete-chips">
              <span>{formatCount(incompleteEvents.length, 'akce', 'akce', 'akcí')}</span>
              <span>{formatCount(incompleteCrewProfiles.length, 'crew profil', 'crew profily', 'crew profilů')}</span>
              <span>{formatCount(timelogsWaitingForCrew.length, 'výkaz', 'výkazy', 'výkazů')}</span>
            </div>
          </div>
          {incompletePriorityItems.length > 0 ? (
            <div className="nodu-management-overview-list nodu-management-overview-list--compact">
              {incompletePriorityItems.map((item) => (
                <button key={item.id} type="button" className="nodu-management-overview-row nodu-management-overview-row--compact" onClick={item.onClick}>
                  <div className="min-w-0 flex-1">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <div className="nodu-dashboard-empty">Všechno důležité je doplněné</div>
          )}
          </section>
        </details>
        <section className="nodu-management-overview-strip" aria-label="Další stav">
          <div>
            <span>Faktury</span>
            <strong>{pendingInvoices}</strong>
          </div>
          <div>
            <span>Účtenky</span>
            <strong>{pendingReceipts}</strong>
          </div>
          <div>
            <span>Hodiny</span>
            <strong>{Math.round(approvedHours)}h</strong>
          </div>
        </section>

        <p className="dashboard-period"><time dateTime={monthStart.slice(0, 7)}>{monthLabel}</time></p>
      </motion.div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="nodu-dashboard-shell">
      <div className="mb-6">
        <p className="nodu-dashboard-kicker">Pilot overview</p>
        <div className="flex items-center justify-between gap-3">
          <h1 className="nodu-dashboard-heading">Dashboard</h1>
          <NotificationBell />
        </div>
        <p className="nodu-dashboard-lead">
          {roleLabel} · <time dateTime={monthStart.slice(0, 7)}>{monthLabel}</time>
        </p>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Vykazy cekaji na me"
          value={pendingForMe}
          sub={reviewLabel}
          cls={pendingForMe ? 'bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]' : 'bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]'}
        />
        <StatCard
          label="Faktury v procesu"
          value={pendingInvoices}
          sub="Self-billing"
          cls={pendingInvoices ? 'bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]' : 'bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]'}
        />
        <StatCard
          label="Uctenky v procesu"
          value={pendingReceipts}
          sub="Cekaji na schvaleni"
          cls={pendingReceipts ? 'bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]' : 'bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]'}
        />
        <StatCard
          label="Schvalene hodiny"
          value={`${Math.round(approvedHours)}h`}
          sub="Tento mesic"
          cls="bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]"
        />
        <StatCard
          label="Akce bez obsazeni"
          value={needsFilling}
          sub="Chybi crew"
          cls={needsFilling ? 'bg-[color:var(--nodu-error-bg)] text-[color:var(--nodu-error-text)]' : 'bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="nodu-dashboard-panel rounded-[28px] p-5 lg:col-span-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="nodu-dashboard-panel-title">Ke schválení</h2>
            <button type="button" className="min-h-11 text-xs font-semibold text-[var(--nodu-accent)]" onClick={() => { setApprovalEventId(null); openTab('timelogs'); }}>Otevřít schvalování</button>
          </div>
          <div className="space-y-1">
            {sharedApprovals.cards(timelogs, inbox.rounds)}
            {approvalRows}
            {reviewActions.dialog}

            {timelogsQuery.data && sharedApprovals.ready !== false && inbox.count === 0 && (
              <div className="nodu-dashboard-empty">{emptyApprovalMessage}</div>
            )}
          </div>
        </div>

        <div className="nodu-dashboard-panel rounded-[28px] p-5 lg:col-span-2">
          <h2 className="nodu-dashboard-panel-title mb-3">Nadchazejici akce</h2>
          <div className="space-y-3">
            {upcomingEvents.map((event) => (
              <button
                key={event.id}
                onClick={() => openEventDetail(event)}
                className="nodu-dashboard-row block w-full rounded-[22px] border px-3 pb-3 pt-3 text-left transition-colors last:pb-3"
              >
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="jn nodu-job-badge">{event.job}</span>
                  <StatusBadge status={getEventStatus(event)} />
                </div>
                <div className="nodu-dashboard-row-title">{event.name}</div>
                <div className="nodu-dashboard-row-meta mt-0.5 gap-1.5">
                  {formatDateRange(event.startDate, event.endDate)} · {event.city}
                  {event.startDate !== event.endDate && (
                    <span className="nodu-event-meta-badge rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em]">
                      {getDatesBetween(event.startDate, event.endDate).length} dny
                    </span>
                  )}
                </div>
                <div className="nodu-dashboard-progress-track mt-2">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, Math.round((event.filled / event.needed) * 100))}%`,
                      backgroundColor: event.filled >= event.needed ? 'var(--nodu-success-text)' : 'var(--nodu-warning-text)',
                    }}
                  />
                </div>
                <div className="mt-1 text-[10px] text-[color:var(--nodu-text-soft)]">{event.filled}/{event.needed} crew</div>
              </button>
            ))}

            {upcomingEvents.length === 0 && (
              <div className="nodu-dashboard-empty">Zadne nadchazejici akce</div>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
};

export default DashboardView;
