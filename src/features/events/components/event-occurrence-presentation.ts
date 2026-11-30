import { PHASE_CONFIG } from '../../../constants';
import type { Event, Timelog } from '../../../types';
import { parseTimeToMinutes } from '../../../utils';
import { resolveEventScheduleDay } from '../services/event-schedule';

export function getOccurrenceSchedule(event: Event, date: string) {
  const dayType = event.showDayTypes ? event.dayTypes?.[date] : undefined;
  const isFree = event.showDayTypes && event.freeDays?.includes(date);
  const slots = isFree || !event.showDayTypes ? [] : PHASE_CONFIG.flatMap((phase) =>
    (event.phaseSchedules?.[phase.type] ?? [])
      .filter((slot) => slot.dates.includes(date))
      .map((slot) => ({ from: slot.from, to: slot.to, phase: phase.label })),
  ).sort((a, b) => (parseTimeToMinutes(a.from) ?? 1440) - (parseTimeToMinutes(b.from) ?? 1440));

  const phases = [...new Set(slots.map((slot) => slot.phase))];
  const phase = isFree ? 'Volný den' : phases.join(' / ') || PHASE_CONFIG.find((item) => item.type === dayType)?.label || '';
  const times = slots.filter((slot) => slot.from || slot.to).map(({ from, to }) => ({ from, to }));
  if (!slots.length && !isFree) {
    // Respect the v2 rule that event boundaries are not recurring daily hours.
    const planned = event.scheduleVersion === 2 ? resolveEventScheduleDay(date, event) : null;
    const legacy = dayType ? event.phaseTimes?.[dayType] : undefined;
    const from = planned ? planned.f : legacy?.from || event.startTime || '';
    const to = planned ? planned.t : legacy?.to || event.endTime || '';
    if (from || to) times.push({ from, to });
  }
  return { phase, times, startMinute: parseTimeToMinutes(times[0]?.from || '') ?? 1440 };
}

export type OccurrenceSchedule = ReturnType<typeof getOccurrenceSchedule>;

type EventTimelogApprovalMeta = { label: string; className: string; dotClassName: string };

export const getEventTimelogApprovalMeta = (timelogs: Timelog[]): EventTimelogApprovalMeta => {
  if (timelogs.length === 0) {
    return {
      label: 'Časy nezadané',
      className: 'border-[color:rgb(var(--nodu-text-rgb)/0.12)] bg-[color:rgb(var(--nodu-text-rgb)/0.06)] text-[color:var(--nodu-text-soft)]',
      dotClassName: 'bg-[color:rgb(var(--nodu-text-rgb)/0.34)]',
    };
  }

  const statuses = new Set(timelogs.map((timelog) => timelog.status));
  const allApproved = timelogs.every((timelog) => ['approved', 'invoiced', 'paid'].includes(timelog.status));
  if (allApproved) {
    return {
      label: 'Časy schválené',
      className: 'border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]',
      dotClassName: 'bg-[color:var(--nodu-success-text)]',
    };
  }

  if (statuses.has('rejected')) {
    return {
      label: 'Časy k opravě',
      className: 'border-[color:var(--nodu-error-border)] bg-[color:var(--nodu-error-bg)] text-[color:var(--nodu-error-text)]',
      dotClassName: 'bg-[color:var(--nodu-error-text)]',
    };
  }

  if (statuses.has('pending_crew_confirmation')) {
    return { label: 'Čeká na crew', className: 'border-[color:var(--nodu-warning-border)] bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]', dotClassName: 'bg-[#f59e0b]' };
  }

  if (statuses.has('pending_ch')) {
    return {
      label: 'Čeká na CH',
      className: 'border-[color:var(--nodu-warning-border)] bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]',
      dotClassName: 'bg-[#f59e0b]',
    };
  }

  if (statuses.has('pending_coo')) {
    return {
      label: 'Čeká na COO',
      className: 'border-[color:var(--nodu-info-border)] bg-[color:var(--nodu-info-bg)] text-[color:var(--nodu-info-text)]',
      dotClassName: 'bg-[#2563eb]',
    };
  }

  return {
    label: 'Časy rozepsané',
    className: 'border-[color:rgb(var(--nodu-text-rgb)/0.12)] bg-[color:rgb(var(--nodu-text-rgb)/0.06)] text-[color:var(--nodu-text-soft)]',
    dotClassName: 'bg-[color:rgb(var(--nodu-text-rgb)/0.42)]',
  };
};
