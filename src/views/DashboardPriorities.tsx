import type { ReactNode } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { endOfISOWeek, format, parseISO } from 'date-fns';
import { cs } from 'date-fns/locale';
import type { Event, Timelog } from '../types';
import { eventOccursOnDate } from '../utils';
import { getOccurrenceSchedule } from '../features/events/components/event-occurrence-presentation';
import { eventReportRows } from '../features/timelogs/components/event-approval-overview';

interface Props {
  children?: ReactNode;
  now: Date;
  events: Event[];
  reportsByEvent: Map<Event, Timelog[]>;
  actionableIds: ReadonlySet<number>;
  eventQueueIds: ReadonlySet<number>;
  count: number;
  ready: boolean;
  openApprovals: (event?: Event) => void;
  openDay: (date: string) => void;
  openEvent: (event: Event, date?: string) => void;
}

const counted = (count: number, one: string, few: string, many: string) => `${count} ${count === 1 ? one : count >= 2 && count <= 4 ? few : many}`;
const dayNames = ['v neděli', 'v pondělí', 'v úterý', 've středu', 've čtvrtek', 'v pátek', 'v sobotu'];
const eventKey = (event: Event) => event.supabaseId ?? event.id;

export default function DashboardPriorities({ now, events, reportsByEvent, actionableIds, eventQueueIds, count, ready, openApprovals, openDay, openEvent, children }: Props) {
  const today = format(now, 'yyyy-MM-dd');
  const weekEnd = format(endOfISOWeek(now), 'yyyy-MM-dd');
  const upcoming = events.filter(event => event.endDate >= today && event.startDate && event.endDate >= event.startDate);
  const nextDate = upcoming.reduce((first, event) => {
    const next = event.startDate < today ? today : event.startDate;
    return first && first < next ? first : next;
  }, '');
  const day = upcoming.filter(event => eventOccursOnDate(event, nextDate)).map(event => {
    const schedule = getOccurrenceSchedule(event, nextDate);
    return { event, time: schedule.times[0]?.from || '', phase: schedule.phase };
  }).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.event.name.localeCompare(b.event.name, 'cs'));
  const understaffed = upcoming.filter(event => event.startDate <= weekEnd && event.filled < event.needed)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, 'cs'));
  const vacancies = understaffed.reduce((sum, event) => sum + event.needed - event.filled, 0);
  const lateEvents: { event: Event; late: number }[] = [];
  let pendingEventCount = 0;
  for (const [event, reports] of reportsByEvent) {
    const mine = reports.filter(report => actionableIds.has(report.id));
    if (!mine.length) continue;
    pendingEventCount++;
    const rows = eventReportRows(reports, mine, actionableIds, () => '', false);
    const late = rows.filter(row => row.newInQueue && eventQueueIds.has(row.report.id)).length;
    if (late) lateEvents.push({ event, late });
  }
  lateEvents.sort((a, b) => b.late - a.late || a.event.name.localeCompare(b.event.name, 'cs'));

  return <>
    <section className="dashboard-priority-approval" aria-label="Rychlý stav">
      <button type="button" className="dashboard-priority-title" aria-label="Otevřít schvalování" aria-describedby="dashboard-approval-count" onClick={() => openApprovals()}>
        <span>Schvalování</span><ArrowUpRight size={18} aria-hidden />
        <strong id="dashboard-approval-count">{ready ? counted(count, 'výkaz', 'výkazy', 'výkazů') : 'Načítání…'}</strong>
        {ready && <small>{pendingEventCount ? `${counted(pendingEventCount, 'akce', 'akce', 'akcí')} ke kontrole` : count ? 'Čeká na vás' : 'Fronta je prázdná'}</small>}
      </button>
      {lateEvents.map(({ event, late }) => <button type="button" className="dashboard-priority-late" key={eventKey(event)} onClick={() => openApprovals(event)} aria-label={`Nově odevzdané výkazy · ${event.name} · ${late}`}>
        <span>{counted(late, 'nový', 'nové', 'nových')}</span>{event.name}
      </button>)}
      {count > 0 && children && <details className="dashboard-priority-people">
        <summary>Rychlá kontrola výkazů</summary>
        <div className="nodu-management-overview-list">{children}</div>
      </details>}
    </section>
    <section className="dashboard-priority-card" aria-label="Nejbližší akce">
      <header><h2>{nextDate ? format(parseISO(nextDate), 'EEEE d. MMMM', { locale: cs }) : 'Nejbližší akce'}</h2>{nextDate && <small>{counted(day.length, 'akce', 'akce', 'akcí')}</small>}</header>
      {day.slice(0, 2).map(({ event, time, phase }) => <button key={eventKey(event)} type="button" className="dashboard-priority-agenda" onClick={() => openEvent(event, nextDate)}>
        <time>{time || '—'}</time><span>{event.name}<small>{[event.job, phase].filter(Boolean).join(' · ')}</small></span>
        <span className="dashboard-priority-capacity" data-full={event.needed > 0 && event.filled >= event.needed}>{event.filled} / {event.needed}</span>
      </button>)}
      {!nextDate && <p className="dashboard-priority-empty">Žádné nadcházející akce</p>}
      <button type="button" className="dashboard-priority-link" onClick={() => openDay(nextDate || today)}>{nextDate ? `Zobrazit ${day.length === 1 ? 'akci' : `všechny ${counted(day.length, 'akci', 'akce', 'akcí')}`} ${dayNames[parseISO(nextDate).getDay()]}` : 'Otevřít akce'}<ChevronRight size={16} aria-hidden /></button>
    </section>
    <section className="dashboard-priority-card" aria-label="Obsazení tento týden">
      <header><h2>Obsazení tento týden</h2></header>
      {vacancies ? <div className="dashboard-priority-staffing-total"><strong>{vacancies}</strong><span>{vacancies === 1 ? 'volné místo' : vacancies < 5 ? 'volná místa' : 'volných míst'} {understaffed.length === 1 ? 'v 1 akci' : `ve ${understaffed.length} akcích`}</span></div> : <p className="dashboard-priority-empty">V tomto týdnu nejsou volná místa.</p>}
      {understaffed.slice(0, 2).map(event => <button key={eventKey(event)} type="button" className="dashboard-priority-staffing" onClick={() => openEvent(event)}>
        <span>{event.name}</span><strong>{counted(event.needed - event.filled, 'volné místo', 'volná místa', 'volných míst')}</strong>
        <div className="dashboard-priority-staffing-meter" aria-hidden="true" style={{ backgroundSize: `${100 / Math.min(event.needed, 40)}% 100%` }}><i style={{ width: `${100 * event.filled / event.needed}%` }} /></div>
        <small>{event.filled} / {event.needed}</small>
      </button>)}
      <button type="button" className="dashboard-priority-link" onClick={() => openDay(today)}>Otevřít sekci Akce<ChevronRight size={16} aria-hidden /></button>
    </section>
  </>;
}
