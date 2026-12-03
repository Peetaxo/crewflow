import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useAuth } from '../app/providers/useAuth';
import { useSharedApprovals } from '../features/shift-workflows/useSharedApprovals';
import { useAppContext } from '../context/useAppContext';
import { timelogTravelAmount, calculateTimelogTravel } from '../features/timelogs/services/timelog-travel';
import { Contractor, Event, Timelog } from '../types';
import { calculateDayHours, calculateTotalHours, formatCurrency, formatShortDate } from '../utils';
import StatusBadge from '../components/shared/StatusBadge';
import {
  getTimelogDependencies,
  type TimelogAction,
} from '../features/timelogs/services/timelogs.service';
import { useTimelogsQuery } from '../features/timelogs/queries/useTimelogsQuery';
import { canEditTimelog } from '../features/timelogs/services/timelog-permissions';
import { useTimelogApprovalActions } from '../features/timelogs/hooks/useTimelogApprovalActions';
import {
  getTimelogApprovalAssigneeName,
  isTimelogApprovalActionable,
} from '../features/timelogs/services/timelog-approval-presentation';

const ApprovalsView = () => {
  const {
    role,
    searchQuery,
    setEditingTimelog,
  } = useAppContext();
  const { currentProfileId } = useAuth();
  const timelogsQuery = useTimelogsQuery();

  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [events, setEvents] = useState<Event[]>([]);

  const loadDependencies = useCallback(() => {
    const dependencies = getTimelogDependencies();
    setContractors(dependencies.contractors);
    setEvents(dependencies.events);
  }, []);

  useEffect(() => {
    loadDependencies();
  }, [loadDependencies, timelogsQuery.data]);

  const findContractor = useCallback((contractorProfileId?: string) => (
    contractorProfileId
      ? contractors.find((contractor) => contractor.profileId === contractorProfileId) ?? null
      : null
  ), [contractors]);

  const findEvent = useCallback((id: number) => (
    events.find((event) => event.id === id) ?? null
  ), [events]);

  const timelogs = useMemo(() => {
    const safeTimelogs = timelogsQuery.data ?? [];
    const query = searchQuery.trim().toLowerCase();

    if (!query) return safeTimelogs;

    return safeTimelogs.filter((timelog) => {
      const event = events.find((item) => item.id === timelog.eid);
      const contractor = findContractor(timelog.contractorProfileId);
      if (!event || !contractor) return false;

      return (
        event.name.toLowerCase().includes(query)
        || event.job.toLowerCase().includes(query)
        || contractor.name.toLowerCase().includes(query)
      );
    });
  }, [events, findContractor, searchQuery, timelogsQuery.data]);

  const isCrewHead = role === 'crewhead';
  const sharedApprovals = useSharedApprovals(timelogsQuery.data ?? [], events, contractors);
  const sharedQueue = timelogs.filter((timelog) => timelog.status === (isCrewHead ? 'pending_ch' : 'pending_coo'));
  const approvalQueue = useMemo(() => (
    sharedApprovals.legacyOnly(sharedQueue)
  ), [sharedApprovals, sharedQueue]);
  const mine = useMemo(() => (
    approvalQueue.filter((timelog) => isTimelogApprovalActionable(timelog, role, currentProfileId))
  ), [approvalQueue, currentProfileId, role]);
  const hasVisibleApprovals = isCrewHead ? mine.length > 0 : approvalQueue.length > 0;
  const waitingCount = mine.length + sharedApprovals.groupsFor(sharedQueue).rounds.filter((group) => group.canAct).length;

  const grouped = useMemo(() => {
    if (isCrewHead) return null;

    return events.reduce((acc, event) => {
      const eventTimelogs = approvalQueue.filter((timelog) => timelog.eid === event.id);
      if (eventTimelogs.length) acc.push({ event, tls: eventTimelogs });
      return acc;
    }, [] as { event: Event; tls: typeof mine }[]);
  }, [approvalQueue, events, isCrewHead]);

  const timelogActions = useTimelogApprovalActions({
    currentProfileId,
    timelogs,
    reviewSelection: sharedApprovals.reviewSelection,
    identityKey: sharedApprovals.identityKey,
  });
  const { dialog: timelogActionDialog, execute: executeTimelogAction, isPending: isTimelogActionPending } = timelogActions;

  const handleTimelogAction = useCallback((timelogId: number, action: TimelogAction) => {
    executeTimelogAction([timelogId], action);
  }, [executeTimelogAction]);

  const handleApproveAll = useCallback((ids: number[]) => {
    executeTimelogAction(ids, 'coo');
  }, [executeTimelogAction]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[var(--nodu-text)]">Schvalovani</h1>
          <p className="mt-0.5 text-xs text-[var(--nodu-text-soft)]">
            {isCrewHead ? 'CrewHead - kontrola hodin a predani COO' : 'COO - finalni schvaleni hodin'}
          </p>
        </div>
        <StatusBadge status={waitingCount ? (isCrewHead ? 'pending_ch' : 'pending_coo') : 'approved'} label={`${waitingCount} ceka`} />
      </div>

      {sharedApprovals.cards(sharedQueue)}
      {!hasVisibleApprovals && sharedApprovals.ready !== false && sharedApprovals.groupsFor(sharedQueue).rounds.length === 0 ? (
        <div className="rounded-[24px] border border-[var(--nodu-border)] bg-white p-12 text-center shadow-[0_18px_40px_rgba(var(--nodu-text-rgb),0.06)]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--nodu-success-border)] bg-[var(--nodu-success-bg)] text-xl font-semibold text-[var(--nodu-success-text)]">✓</div>
          <div className="text-sm font-medium text-[var(--nodu-text)]">Vse schvaleno</div>
          <p className="mt-1 text-xs text-[var(--nodu-text-soft)]">Zadne cekajici vykazy k vyrizeni.</p>
        </div>
      ) : isCrewHead ? (
        <div className="space-y-3">
          {mine.map((timelog) => {
            const contractor = findContractor(timelog.contractorProfileId);
            const event = findEvent(timelog.eid);
            if (!contractor || !event) return null;

            const totalHours = calculateTotalHours(timelog.days);
            const approverName = getTimelogApprovalAssigneeName(timelog, event, contractors);

            return (
              <div key={timelog.id} className="rounded-[24px] border border-[var(--nodu-border)] bg-white p-5 shadow-[0_18px_40px_rgba(var(--nodu-text-rgb),0.06)]">
                <div className="mb-4 flex items-center gap-3 border-b border-[rgba(var(--nodu-text-rgb),0.06)] pb-4">
                  <div className="av h-9 w-9 text-xs" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                  <div>
                    <div className="text-sm font-semibold text-[var(--nodu-text)]">{contractor.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="jn">{event.job}</span>
                      <span className="text-xs text-[var(--nodu-text-soft)]">{event.name}</span>
                    </div>
                    {approverName && (
                      <div className="mt-1 text-[10px] text-[var(--nodu-text-soft)]">Další schvalovatel: {approverName}</div>
                    )}
                  </div>
                  <div className="ml-auto text-right">
                    <div className="text-base font-semibold text-[var(--nodu-text)]">{totalHours.toFixed(1)}h = {formatCurrency(totalHours * contractor.rate)}</div>
                    {calculateTimelogTravel(timelog).totalKm > 0 && <div className="text-[10px] text-[var(--nodu-text-soft)]">+ {formatCurrency(timelogTravelAmount(timelog))} cestovne</div>}
                  </div>
                </div>
                <div className="mb-4 rounded-xl border border-[var(--nodu-border)] bg-[var(--nodu-paper-strong)] p-3">
                  {timelog.days.map((day, index) => (
                    <div key={index} className="flex items-center gap-4 py-1 text-xs">
                      <span className="w-20 text-[var(--nodu-text-soft)]">{formatShortDate(day.d)}</span>
                      <span className="font-mono font-semibold text-[var(--nodu-text)]">{day.f} - {day.t}</span>
                      <StatusBadge status={day.type} />
                      <span className="ml-auto text-[var(--nodu-text-soft)]">{calculateDayHours(day.f, day.t).toFixed(1)}h</span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button disabled={isTimelogActionPending} onClick={() => handleTimelogAction(timelog.id, 'ch')} className="rounded-xl border border-[var(--nodu-success-border)] bg-[var(--nodu-success-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--nodu-success-text)] shadow-[0_14px_28px_rgba(47,125,79,0.10)] hover:bg-[var(--nodu-success-bg-hover)] hover:shadow-[0_16px_32px_rgba(47,125,79,0.14)]">Schvalit a poslat COO</button>
                  <button disabled={isTimelogActionPending} onClick={() => handleTimelogAction(timelog.id, 'rej')} className="rounded-xl border border-[var(--nodu-error-border)] px-4 py-1.5 text-xs font-medium text-[var(--nodu-error-text)] hover:bg-[var(--nodu-error-bg)]">Zamitnout</button>
                  {canEditTimelog(timelog, role) && (
                    <button onClick={() => setEditingTimelog(timelog)} className="ml-auto rounded-xl border border-[var(--nodu-border)] px-4 py-1.5 text-xs font-medium text-[var(--nodu-text)] hover:bg-[var(--nodu-accent-soft)]">Upravit</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {grouped?.map((group) => {
            const actionableIds = group.tls
              .filter((timelog) => isTimelogApprovalActionable(timelog, role, currentProfileId))
              .map((timelog) => timelog.id);
            const totalHours = group.tls.reduce((sum, timelog) => sum + calculateTotalHours(timelog.days), 0);
            const totalAmount = group.tls.reduce((sum, timelog) => {
              const contractor = findContractor(timelog.contractorProfileId);
              return sum + (contractor ? calculateTotalHours(timelog.days) * contractor.rate + timelogTravelAmount(timelog) : 0);
            }, 0);

            return (
              <div key={group.event.id} className="rounded-[24px] border border-[var(--nodu-border)] bg-white p-5 shadow-[0_18px_40px_rgba(var(--nodu-text-rgb),0.06)]">
                <div className="mb-4 flex items-start justify-between border-b border-[rgba(var(--nodu-text-rgb),0.06)] pb-3">
                  <div>
                    <div className="flex items-center gap-2"><span className="jn px-2 py-1 text-sm">{group.event.job}</span><span className="text-base font-semibold text-[var(--nodu-text)]">{group.event.name}</span></div>
                    <div className="mt-1.5 text-xs text-[var(--nodu-text-soft)]">{formatShortDate(group.event.startDate)} · {group.event.city} · {group.tls.length} kontraktoru</div>
                  </div>
                  <div className="text-right"><div className="text-xl font-semibold text-[var(--nodu-text)]">{formatCurrency(totalAmount)}</div><div className="text-xs text-[var(--nodu-text-soft)]">{totalHours.toFixed(1)}h celkem</div></div>
                </div>
                <div className="space-y-1">
                  {group.tls.map((timelog) => {
                    const contractor = findContractor(timelog.contractorProfileId);
                    if (!contractor) return null;
                    const hours = calculateTotalHours(timelog.days);
                    const approverName = getTimelogApprovalAssigneeName(timelog, group.event, contractors);
                    const isActionable = isTimelogApprovalActionable(timelog, role, currentProfileId);

                    return (
                      <div key={timelog.id} className="flex items-center gap-3 border-b border-[rgba(var(--nodu-text-rgb),0.06)] py-2 last:border-0">
                        <div className="av h-6 w-6 text-[9px]" style={{ backgroundColor: contractor.bg, color: contractor.fg }}>{contractor.ii}</div>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--nodu-text)]">{contractor.name}</div>
                          {approverName && (
                            <div className="text-[10px] text-[var(--nodu-text-soft)]">
                              Schvaluje: {approverName}
                            </div>
                          )}
                        </div>
                        <div className="flex gap-1">{Array.from(new Set(timelog.days.map((day) => day.type))).map((type) => <StatusBadge key={type} status={type} />)}</div>
                        <span className="text-[10px] text-[var(--nodu-text-soft)]">{timelog.days.length} {timelog.days.length === 1 ? 'den' : 'dny'}</span>
                        <span className="ml-auto text-xs font-semibold text-[var(--nodu-text)]">{hours.toFixed(1)}h = {formatCurrency(hours * contractor.rate)}{calculateTimelogTravel(timelog).totalKm > 0 ? ` + ${formatCurrency(timelogTravelAmount(timelog))} km` : ''}</span>
                        {isActionable && (
                          <button
                            type="button"
                            aria-label={`Vrátit výkaz ${contractor.name} #${timelog.id}`}
                            disabled={isTimelogActionPending}
                            onClick={() => handleTimelogAction(timelog.id, 'rej')}
                            className="rounded-xl border border-[var(--nodu-error-border)] px-3 py-1.5 text-[11px] font-medium text-[var(--nodu-error-text)] hover:bg-[var(--nodu-error-bg)]"
                          >
                            Vrátit
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {actionableIds.length > 0 && (
                  <div className="mt-4 flex gap-2">
                    <button disabled={isTimelogActionPending} onClick={() => handleApproveAll(actionableIds)} className="rounded-xl border border-[var(--nodu-success-border)] bg-[var(--nodu-success-bg)] px-4 py-2 text-xs font-semibold text-[var(--nodu-success-text)] shadow-[0_14px_28px_rgba(47,125,79,0.10)] hover:bg-[var(--nodu-success-bg-hover)] hover:shadow-[0_16px_32px_rgba(47,125,79,0.14)]">Schvalit moje vykazy - {group.event.job} ({actionableIds.length})</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {timelogActionDialog}
    </motion.div>
  );
};

export default ApprovalsView;
