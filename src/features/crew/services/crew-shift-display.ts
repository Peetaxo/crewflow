import { format, isMatch } from 'date-fns';
import type { Event, Project, Timelog, TimelogDay } from '../../../types';
import { parseTimeToMinutes } from '../../../utils';

export const resolveShiftProject = (event: Event | undefined, projects: Project[]): Project | null => {
  if (!event) return null;

  const project = projects.find((item) => (
    item.id === event.job || (event.projectId != null && item.supabaseId === event.projectId)
  ));

  if (project) return project;

  return {
    id: event.job || 'Bez projektu',
    name: event.job || event.name,
    client: event.client || 'Bez klienta',
    createdAt: event.startDate,
    note: '',
  };
};

const isPastEvent = (event: Event | undefined, today: string) => (
  !event || event.endDate < today
);

export const resolveAssignedDayDisplay = (day: TimelogDay, today: string) => {
  if (day.d < today || !/^\d{4}-\d{2}-\d{2}$/.test(day.d) || !isMatch(day.d, 'yyyy-MM-dd')) return null;
  const minutes = parseTimeToMinutes(day.f);
  // Unknown clocks follow timed assignments without borrowing an event boundary.
  const sortTime = minutes === null
    ? '24:00'
    : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return { date: day.d, time: minutes === null ? 'Čas zatím neurčen' : day.f, sortKey: `${day.d}T${sortTime}` };
};

export const resolveNextShiftDisplay = (timelog: Timelog, event: Event, today = format(new Date(), 'yyyy-MM-dd')) => {
  if (event.scheduleVersion !== 2) {
    const time = event.startTime ?? timelog.days[0]?.f;
    return { date: event.startDate, time, sortKey: `${event.startDate}T${time ?? '00:00'}` };
  }
  let next: ReturnType<typeof resolveAssignedDayDisplay> = null;
  for (const day of timelog.days) {
    const display = resolveAssignedDayDisplay(day, today);
    if (display && (!next || display.sortKey < next.sortKey)) next = display;
  }
  return next;
};

export const categorizeCrewTimelogs = (timelogs: Timelog[], events: Event[], today = format(new Date(), 'yyyy-MM-dd')) => {
  const eventById = new Map<number | string, Event>(events.map((event) => [event.id, event]));
  events.forEach((event) => {
    if (event.scheduleVersion === 2 && event.supabaseId) eventById.set(event.supabaseId, event);
  });

  return {
    drafts: timelogs.filter((timelog) => timelog.status === 'draft'),
    upcoming: timelogs.filter((timelog) => {
      if (timelog.status !== 'draft') return false;
      const event = eventById.get(timelog.eid);
      if (event?.scheduleVersion === 2) {
        return !isPastEvent(event, today) && resolveNextShiftDisplay(timelog, event, today) !== null;
      }
      return !isPastEvent(event, today);
    }),
    processing: timelogs.filter((timelog) => (
      timelog.status === 'pending_ch'
      || timelog.status === 'pending_coo'
      || timelog.status === 'pending_crew_confirmation'
      || timelog.status === 'rejected'
    )),
    invoiced: timelogs.filter((timelog) => (
      timelog.status === 'approved'
      || timelog.status === 'invoiced'
      || timelog.status === 'paid'
    )),
  };
};
