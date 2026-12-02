import { useMemo } from 'react';
import { addDays, isMatch, parseISO } from 'date-fns';
import type { Event, GrasonEventConfirmation, Timelog, TimelogDay } from '../../../types';
import { calculateDayHours, parseTimeToMinutes } from '../../../utils';
import { useEventListDetails } from '../../events/queries/useEventListDetails';
import { buildEventScheduleDays } from '../../events/services/event-schedule';

export interface CrewMissingHours {
  key: string;
  event: Event;
  date: string;
  dates: string[];
  days: TimelogDay[];
  report?: Timelog;
}

interface CrewOverviewShift {
  key: string;
  event: Event;
  date: string;
  time: string;
  duration: string | null;
  startMinute: number;
}

type ReadDetail = ReturnType<typeof useEventListDetails>;
const validDay = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && isMatch(date, 'yyyy-MM-dd');

function reportsByEvent(events: Event[], reports: Timelog[], profileId: string) {
  const stable = new Map(events.filter(event => event.supabaseId).map(event => [event.supabaseId, event]));
  const local = new Map<number, Event | undefined>();
  for (const event of events) local.set(event.id, local.has(event.id) ? undefined : event);
  const result = new Map<Event, Timelog[]>();
  for (const report of reports) {
    if (report.contractorProfileId !== profileId) continue;
    const event = report.eventSupabaseId ? stable.get(report.eventSupabaseId) : stable.get(String(report.eid)) ?? local.get(report.eid);
    if (!event) continue;
    const group = result.get(event) ?? [];
    group.push(report);
    result.set(event, group);
  }
  return result;
}

function officialDays(event: Event, reports: Timelog[], confirmed: GrasonEventConfirmation[], confirmedMembership: boolean) {
  const legacyRange = event.scheduleVersion !== 2 && !event.showDayTypes && !confirmed.length;
  if (legacyRange) {
    return [{ d: event.startDate, f: event.startTime ?? '', t: event.endTime ?? '', type: 'instal' as const }];
  }

  // Assignment creates editable report rows for the selected dates/phases. Those
  // keys can narrow the official schedule. Evidence clocks never define a slot.
  const scope = confirmed.length ? confirmed.map(item => ({ d: item.shiftDate, type: item.phase }))
    : reports.flatMap(report => report.days);
  const byDate = new Map<string, Set<string>>();
  for (const { d, type } of scope) {
    const types = byDate.get(d) ?? new Set<string>();
    types.add(type);
    byDate.set(d, types);
  }
  const plan = buildEventScheduleDays(event);
  const singleDay = event.startDate === event.endDate;
  return plan.filter(day => {
    if (!scope.length) return confirmedMembership;
    // Unphased roster assignments cover the whole event. Only an independent
    // date-specific confirmation can narrow them; editing a report cannot.
    if (!event.showDayTypes && confirmedMembership && !confirmed.length) return true;
    const types = byDate.get(day.d);
    return Boolean(types && (!event.showDayTypes || types.has(day.type)));
  }).map(day => {
    if (!event.showDayTypes && (singleDay || event.scheduleVersion !== 2)) {
      return { ...day, f: event.startTime ?? '', t: event.endTime ?? '' };
    }
    if (event.showDayTypes && event.scheduleVersion !== 2 && !day.f && !day.t) {
      const times = event.phaseTimes?.[day.type];
      return { ...day, f: times?.from || event.startTime || '', t: times?.to || event.endTime || '' };
    }
    return day;
  });
}

function shiftEnd(endDate: string, from: number | null, to: number | null, singleDay: boolean) {
  const day = parseISO(endDate);
  if (to === null) return addDays(day, 1);
  const end = singleDay && from !== null && to < from ? addDays(day, 1) : day;
  end.setHours(Math.floor(to / 60), to % 60, 0, 0);
  return end;
}

function describeShift(event: Event, key: string, day: TimelogDay, singleDay: boolean): CrewOverviewShift {
  const from = parseTimeToMinutes(day.f);
  const to = parseTimeToMinutes(day.t);
  let time = 'Čas zatím neurčen';
  let duration: string | null = null;
  if (from !== null) {
    time = to === null ? day.f : `${day.f}–${day.t}`;
    if (to !== null && to !== from && singleDay) {
      const hours = calculateDayHours(day.f, day.t);
      const unit = hours === 1 ? 'hodina' : !Number.isInteger(hours) ? 'h' : hours >= 2 && hours <= 4 ? 'hodiny' : 'hodin';
      duration = `${hours.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${unit}`;
    }
  } else if (to !== null) time = `Do ${day.t}`;
  return { event, key, date: day.d, startMinute: from ?? 1440, time, duration };
}

export function useCrewOverviewSchedule(events: Event[], myReports: Timelog[], profileId: string | null, now: Date) {
  const readDetail = useEventListDetails();
  const nowMinute = Math.floor(now.getTime() / 60_000);
  return useMemo(() => buildSchedule(events, myReports, profileId, nowMinute * 60_000, readDetail),
    [events, myReports, profileId, nowMinute, readDetail]);
}

function buildSchedule(events: Event[], reports: Timelog[], profileId: string | null, now: number, readDetail: ReadDetail) {
  const shifts: CrewOverviewShift[] = [];
  const missing: CrewMissingHours[] = [];
  if (!profileId) return { shifts, missing };
  const grouped = reportsByEvent(events, reports, profileId);
  for (const event of events) {
    if (!validDay(event.startDate) || !validDay(event.endDate) || event.endDate < event.startDate) continue;
    const key = event.supabaseId ?? event.id;
    const ownReports = grouped.get(event) ?? [];
    const detail = readDetail(key);
    const assigned = detail.crewAssignments.some(a => a.contractorProfileId === profileId && !a.inferredFromTimelog) && detail.hasExplicitRoster;
    const confirmed = (detail.grasonConfirmations ?? []).filter(row => row.profileId === profileId);
    const approvedApplication = (detail.applications ?? []).some(a => a.contractorProfileId === profileId &&
      (!a.eventSupabaseId || a.eventSupabaseId === event.supabaseId) && (a.status === 'approved' || a.status === 'withdrawal_requested'));
    // In old snapshots only the assignment-created draft may survive. A current
    // explicit roster takes precedence over any historical membership signal.
    const confirmedMembership = assigned || approvedApplication || confirmed.length > 0;
    if (detail.hasExplicitRoster ? !assigned : !confirmedMembership && !ownReports.some(report => report.status === 'draft')) continue;
    const past: TimelogDay[] = [];
    const seen = new Set<string>();
    for (const day of officialDays(event, ownReports, confirmed, confirmedMembership)) {
      const shiftKey = `${key}:${day.d}:${day.type}:${day.f}:${day.t}`;
      if (seen.has(shiftKey)) continue;
      seen.add(shiftKey);
      const endDate = event.scheduleVersion !== 2 && !event.showDayTypes && !confirmed.length ? event.endDate : day.d;
      const singleDay = endDate === day.d;
      const end = shiftEnd(endDate, parseTimeToMinutes(day.f), parseTimeToMinutes(day.t), singleDay);
      if (end.getTime() <= now) past.push(day);
      else shifts.push(describeShift(event, shiftKey, day, singleDay));
    }
    if (past.length && ownReports.every(report => report.status === 'draft')) {
      const dates = [...new Set(past.map(day => day.d))].sort();
      missing.push({ key: `missing:${key}`, event, date: dates[0], dates, days: past, report: ownReports[0] });
    }
  }
  shifts.sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute || a.key.localeCompare(b.key));
  missing.sort((a, b) => a.date.localeCompare(b.date)
    || (parseTimeToMinutes(a.days[0].f) ?? 1440) - (parseTimeToMinutes(b.days[0].f) ?? 1440)
    || a.key.localeCompare(b.key));
  return { shifts, missing };
}
