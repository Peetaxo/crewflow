import { useCrewOverviewSchedule } from '../features/crew/queries/useCrewOverviewSchedule';
import { useCrewClock } from '../features/crew/queries/useCrewClock';
import { useOpenMissingHours } from '../features/timelogs/hooks/useOpenMissingHours';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, ClipboardPenLine, Clock3, MessageCircle, Undo2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { format, isSameMonth, isValid, parseISO } from 'date-fns';
import { cs } from 'date-fns/locale';
import { useAuth } from '../app/providers/useAuth';
import { useAppContext } from '../context/useAppContext';
import type { Event, Timelog } from '../types';
import { calculateDayHours, parseTimeToMinutes } from '../utils';
import { useEventListDetails } from '../features/events/queries/useEventListDetails';
import { useEventsQuery } from '../features/events/queries/useEventsQuery';
import ShiftCard from '../components/shared/ShiftCard';
import { useTimelogsQuery } from '../features/timelogs/queries/useTimelogsQuery';
import { getProjects, subscribeToProjectChanges } from '../features/projects/services/projects.service';
import { getContractors, subscribeToCrewChanges } from '../features/crew/services/crew.service';
import { categorizeCrewTimelogs, resolveAssignedDayDisplay, resolveNextShiftDisplay, resolveShiftProject } from '../features/crew/services/crew-shift-display';
import { findCrewTimelogEvent } from '../features/crew/services/crew-presentation';
import { crewIncomeDays } from '../features/crew/services/crew-overview-income';
import CrewIncomeChart from '../features/crew/components/CrewIncomeChart';
import MobileSettingsButton from '../components/layout/MobileSettingsButton';
import MobileCrewPageHeader from '../components/layout/MobileCrewPageHeader';
import { buildTimelogChangeSummary } from '../features/timelogs/services/timelog-change-summary';
import { displayTimelogMoney } from '../features/timelogs/components/timelog-summary-format';

type CrewOverviewTimelogTab = 'drafts' | 'processing' | 'invoiced';
const csDate = (value: string, pattern: string) => format(parseISO(value), pattern, { locale: cs });

function shiftTimes(start?: string, end?: string) {
  if (!start || parseTimeToMinutes(start) === null) return { time: 'Čas zatím neurčen', duration: null };
  if (!end || parseTimeToMinutes(end) === null) return { time: start, duration: null };
  const hours = calculateDayHours(start, end);
  const noun = hours === 1 ? 'hodina' : Number.isInteger(hours) && hours >= 2 && hours <= 4 ? 'hodiny' : Number.isInteger(hours) ? 'hodin' : 'h';
  return { time: `${start}–${end}`, duration: `${hours.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${noun}` };
}

function upcomingShifts(timelog: Timelog, event: Event, today: string) {
  if (event.scheduleVersion !== 2) {
    const display = resolveNextShiftDisplay(timelog, event, today);
    if (!display || !isValid(parseISO(display.date))) return [];
    return [{ ...display, ...shiftTimes(display.time, event.endTime ?? timelog.days[0]?.t), key: String(timelog.id), event }];
  }
  return timelog.days.flatMap((day, index) => {
    const display = resolveAssignedDayDisplay(day, today);
    return display ? [{ ...display, ...shiftTimes(day.f, day.t), key: `${timelog.id}-${day.id ?? index}`, event }] : [];
  });
}

function actionDate(report: Timelog, event?: Event) {
  const dates = report.days.map(day => day.d).filter(date => date && isValid(parseISO(date))).sort();
  const from = dates[0] || event?.startDate;
  const to = dates.at(-1) || event?.endDate;
  if (!from || !isValid(parseISO(from))) return '';
  if (!to || from === to || !isValid(parseISO(to))) return csDate(from, 'd. M.');
  return `${csDate(from, 'd. M.')}–${csDate(to, 'd. M.')}`;
}

function actionTitle(report: Timelog) {
  if (report.status === 'rejected') return '1 výkaz k opravě';
  if (report.crewDisputedAt) return 'Nesouhlas s úpravou';
  return '1 výkaz k potvrzení';
}

type MissingHoursTask = ReturnType<typeof useCrewOverviewSchedule>['missing'][number];

function CrewMissingHours({ tasks, onOpen, onShowAll }: {
  tasks: MissingHoursTask[];
  onOpen: (item: MissingHoursTask) => void;
  onShowAll: () => void;
}) {
  if (!tasks.length) return null;
  return (
    <section className="crew-missing-hours" aria-label="Zapsat hodiny" data-single={tasks.length === 1 || undefined}>
      {tasks.length > 1 && <h2><ClipboardPenLine size={19} />Zapsat hodiny</h2>}
      {tasks.slice(0, 2).map(item => {
        const single = tasks.length === 1;
        const dates = item.dates.map(date => csDate(date, 'd. M.')).join(', ');
        const detail = [dates, item.event.job].filter(Boolean).join(' · ');
        return <button type="button" key={item.key} onClick={() => onOpen(item)}>
          {single && <ClipboardPenLine size={21} />}
          <span><strong>{single ? 'Zapsat hodiny' : item.event.name}</strong>
            <small>{single ? `${item.event.name} · ${detail}` : detail}</small></span>
          <ChevronRight size={17} />
        </button>;
      })}
      {tasks.length > 2 && <button className="crew-missing-all" type="button" onClick={onShowAll}>
        Zobrazit všechny {tasks.length} k doplnění <ArrowRight size={16} />
      </button>}
    </section>
  );
}

const MyShiftsView = () => {
  const { role, searchQuery, setCurrentTab, setEditingTimelog, setEventTab, setSelectedEventId, setTimelogFilter } = useAppContext();
  const { currentProfileId } = useAuth();
  const eventsQuery = useEventsQuery();
  const readEventDetail = useEventListDetails();
  const timelogsQuery = useTimelogsQuery();
  const [contractors, setContractors] = useState(() => getContractors() ?? []);
  const [projects, setProjects] = useState(() => getProjects() ?? []);
  const [activeTab, setActiveTab] = useState<CrewOverviewTimelogTab>('drafts');
  const [reportsOpen, setReportsOpen] = useState(() => Boolean(searchQuery.trim()));
  const reportsToggle = useRef<HTMLButtonElement>(null);
  const now = useCrewClock();
  const today = format(now, 'yyyy-MM-dd');
  const isCrew = role === 'crew';
  const openMissingHours = useOpenMissingHours();

  useEffect(() => {
    const refresh = () => setContractors(getContractors() ?? []);
    refresh();
    return subscribeToCrewChanges(refresh);
  }, [eventsQuery.data, timelogsQuery.data]);
  useEffect(() => subscribeToProjectChanges(() => setProjects(getProjects() ?? [])), []);
  const events = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data]);
  const findEvent = useCallback((report: Timelog) => findCrewTimelogEvent(report, events), [events]);
  const me = currentProfileId ? contractors.find(c => c.profileId === currentProfileId) : undefined;
  const myTimelogs = useMemo(() => (timelogsQuery.data ?? []).filter(report =>
    currentProfileId && report.contractorProfileId === currentProfileId), [timelogsQuery.data, currentProfileId]);
  const categorized = useMemo(() => categorizeCrewTimelogs(myTimelogs, events, today), [myTimelogs, events, today]);
  const overview = useCrewOverviewSchedule(events, myTimelogs, isCrew ? currentProfileId : null, now);
  const managementShifts = useMemo(() => {
    if (isCrew || !currentProfileId) return [];
    const reportsByEvent = new Map<Event, Timelog[]>();
    for (const report of myTimelogs) {
      const event = findEvent(report);
      if (!event) continue;
      const reports = reportsByEvent.get(event);
      if (reports) reports.push(report);
      else reportsByEvent.set(event, [report]);
    }
    return events.flatMap(event => {
      if (event.endDate < today) return [];
      const reports = reportsByEvent.get(event) ?? [];
      const { crewAssignments, hasExplicitRoster } = readEventDetail(event.supabaseId ?? event.id);
      if (!hasExplicitRoster) {
        return reports.filter(report => report.status === 'draft').flatMap(report => upcomingShifts(report, event, today));
      }
      if (!crewAssignments.some(assignment => assignment.contractorProfileId === currentProfileId && !assignment.inferredFromTimelog)) {
        return [];
      }
      const reportShifts = (event.scheduleVersion === 2 ? reports : reports.slice(0, 1))
        .flatMap(report => upcomingShifts(report, event, today));
      if (reportShifts.length || reports.some(report => report.days.some(day => resolveAssignedDayDisplay(day, '')))) {
        return reportShifts;
      }
      if (!isValid(parseISO(event.startDate))) return [];
      const start = event.scheduleVersion === 2 ? undefined : event.startTime;
      const schedule = shiftTimes(start, event.endTime);
      const time = start && parseTimeToMinutes(start) !== null ? start : '24:00';
      return [{ ...schedule, date: event.startDate, sortKey: `${event.startDate}T${time}`,
        key: `assignment:${event.supabaseId ?? event.id}`, event }];
    }).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }, [isCrew, currentProfileId, events, findEvent, myTimelogs, readEventDetail, today]);
  const shifts = isCrew ? overview.shifts : managementShifts;
  const [firstShift, secondShift] = shifts;
  const project = resolveShiftProject(firstShift?.event, projects);
  const client = firstShift?.event.client || (project?.client === 'Bez klienta' ? null : project?.client);
  const actionable = useMemo(() => myTimelogs.filter(report =>
    report.status === 'rejected' || report.status === 'pending_crew_confirmation' || report.crewDisputedAt)
    .sort((a, b) => Number(b.status === 'rejected') - Number(a.status === 'rejected')
      || (findEvent(a)?.startDate ?? '').localeCompare(findEvent(b)?.startDate ?? '')), [myTimelogs, findEvent]);

  const priced = me && me.hasKnownRate !== false && Number.isFinite(me.rate);
  const income = useMemo(() => priced ? crewIncomeDays(myTimelogs, me, findEvent) : [], [priced, myTimelogs, me, findEvent]);
  const monthTotals = useMemo(() => {
    const month = parseISO(today);
    return income.reduce((sums, row) => {
      if (isSameMonth(row.date, month)) sums[row.earned ? 'earned' : 'pending'] += row.amount;
      return sums;
    }, { earned: 0, pending: 0 });
  }, [income, today]);
  const dataLoading = !eventsQuery.data || !timelogsQuery.data;
  const loadMessage = dataLoading && (eventsQuery.isError || timelogsQuery.isError) ? 'Přehled se nepodařilo načíst.'
    : dataLoading ? 'Načítám přehled…' : '';
  const amountUnavailable = loadMessage || (!priced && myTimelogs.length ? 'Částku nelze určit bez hodinové sazby.' : '');

  const query = searchQuery.trim().toLocaleLowerCase('cs-CZ');
  useEffect(() => { if (query) setReportsOpen(true); }, [query]);
  const filterList = (list: Timelog[]) => !query ? list : list.filter(report => {
    const event = findEvent(report);
    const project = resolveShiftProject(event, projects);
    return [event?.name, project?.id, project?.client].some(value => value?.toLocaleLowerCase('cs-CZ').includes(query));
  });
  const filteredData = { drafts: filterList(categorized.drafts), processing: filterList(categorized.processing), invoiced: filterList(categorized.invoiced) };

  const openEventDetail = (event: Event) => {
    setCurrentTab('events');
    setSelectedEventId(event.supabaseId ?? event.id);
    setEventTab('overview');
  };
  const openTimelogResolution = (report: Timelog) => {
    setTimelogFilter(report.status);
    setEditingTimelog(report);
  };
  const openCrewList = (filter: string) => {
    setCurrentTab('my-timelogs');
    setTimelogFilter(filter);
  };
  const openReports = (tab: CrewOverviewTimelogTab) => {
    if (isCrew) {
      openCrewList(tab === 'invoiced' ? 'overview-earned' : 'overview-pending');
      return;
    }
    setActiveTab(tab);
    setReportsOpen(true);
    requestAnimationFrame(() => {
      reportsToggle.current?.focus({ preventScroll: true });
      reportsToggle.current?.scrollIntoView?.({ block: 'start' });
    });
  };
  const renderNext = (shift: typeof shifts[number]) => <button className="crew-next-row" type="button" key={shift.key}
    onClick={() => openEventDetail(shift.event)} aria-label={`Další směna ${shift.event.name}, ${csDate(shift.date, 'd. M.')}, ${shift.time}`}>
    <span className="crew-date-tile" aria-hidden="true"><small>{csDate(shift.date, 'EEEEEE')}</small>{csDate(shift.date, 'd')}</span>
    <span className="crew-next-description"><small>Další směna</small><strong>{shift.event.name}</strong>
      <span>{csDate(shift.date, 'd. M.')} · {shift.time}{isCrew && shift.event.job && ` · ${shift.event.job}`}</span></span><ChevronRight size={17} aria-hidden="true" />
  </button>;

  return (
    <div className="nodu-my-shifts-shell" data-crew-overview={isCrew || undefined}>
      {role === 'crew' ? <MobileCrewPageHeader title="Přehled" /> : <header className="crew-home-header">
        <h1><img src="/nodu-mark.svg" alt="" />Přehled</h1>
        <span className="crew-home-role">{role === 'crewhead' ? 'CH' : 'COO'}</span>
        <div><MobileSettingsButton /></div>
      </header>}
      <div className="crew-shift-heading">
        <time dateTime={today}>{csDate(today, 'EEEE d. MMMM')}</time>
        <h2>{!firstShift || firstShift.date === today ? 'Dnešní směna' : firstShift.date < today ? 'Probíhající akce' : 'Nejbližší směna'}</h2>
      </div>
      <section className="nodu-my-shifts-next-card" aria-labelledby="my-shifts-next-title">
        {firstShift ? <>
          <div className="crew-shift-status"><span>Potvrzená směna</span>{project && project.id !== 'Bez projektu' && <small>{project.id}</small>}</div>
          <h3 id="my-shifts-next-title">{firstShift.event.name}</h3>
          <p className="crew-shift-place">{isCrew ? firstShift.event.address || firstShift.event.city : [project?.client, firstShift.event.address || firstShift.event.city].filter(Boolean).join(' · ')}</p>
          {isCrew && client && <p className="crew-shift-client">{client}</p>}
          <div className="crew-shift-clock"><Clock3 size={17} aria-hidden="true" /><span>
            {firstShift.date !== today && <small>{csDate(firstShift.date, 'd. M.')} · </small>}{firstShift.time}</span>
            {firstShift.duration && <span className="crew-shift-duration">{firstShift.duration}</span>}
          </div>
          <button type="button" className="crew-home-cta" onClick={() => openEventDetail(firstShift.event)}>Detail směny <ArrowRight size={17} /></button>
        </> : <>
          <h3 id="my-shifts-next-title">{loadMessage || 'Zatím žádná směna'}</h3>
          {!loadMessage && <p className="crew-shift-place">Nové možnosti najdeš v akcích.</p>}
          <button type="button" className="crew-home-cta" onClick={() => setCurrentTab('events')}>Procházet akce <ArrowRight size={17} /></button>
        </>}
      </section>
      {secondShift && renderNext(secondShift)}
      {shifts.length > 2 && <details className="crew-extra-shifts"><summary>Další naplánované směny ({shifts.length - 2})</summary>
        {shifts.slice(2).map(renderNext)}</details>}

      {isCrew && !dataLoading && <CrewMissingHours tasks={overview.missing} onOpen={openMissingHours}
        onShowAll={() => openCrewList('overview-missing')} />}

      {actionable.length > 0 && <section className="nodu-my-shifts-action-panel" aria-label="Výkazy k dořešení">
        {actionable.map(report => {
          const event = findEvent(report);
          const date = actionDate(report, event);
          const note = report.reviewNote?.trim() || buildTimelogChangeSummary(report)[0];
          return <button key={report.id} type="button" className="crew-action-row" onClick={() => openTimelogResolution(report)}>
            <span className="crew-action-title">{report.status === 'rejected' ? <Undo2 size={17} /> : <MessageCircle size={17} />}{actionTitle(report)}</span>
            <span className="crew-action-subject">{event?.name || 'Výkaz'}{date && ` · ${date}`}</span>
            {note && <small>{note}</small>}
            <ArrowRight size={17} className="crew-action-arrow" aria-hidden="true" />
          </button>;
        })}
      </section>}

      <section className="crew-month-reward" aria-labelledby="crew-month-reward-title">
        <h2 id="crew-month-reward-title">Odměna za {csDate(today, 'LLLL')}</h2>
        <div className="nodu-my-shifts-stats-grid">
          <button type="button" onClick={() => openReports('invoiced')} disabled={isCrew && !!amountUnavailable}><span>Vyděláno</span>{' '}<strong>{amountUnavailable ? '—' : displayTimelogMoney(monthTotals.earned)}</strong>{isCrew && <ChevronRight size={15} aria-hidden="true" />}</button>
          <button type="button" onClick={() => openReports('processing')} disabled={isCrew && !!amountUnavailable}><span>Ke schválení</span>{' '}<strong>{amountUnavailable ? '—' : displayTimelogMoney(monthTotals.pending)}</strong>{isCrew && <ChevronRight size={15} aria-hidden="true" />}</button>
        </div>
      </section>
      {!isCrew && <>
      <button ref={reportsToggle} type="button" className="crew-reports-toggle" aria-expanded={reportsOpen}
        aria-controls="crew-overview-reports" onClick={() => setReportsOpen(open => !open)}>
        Všechny moje výkazy <ChevronRight size={16} aria-hidden="true" />
      </button>
      <section id="crew-overview-reports" className="nodu-my-shifts-list-panel" aria-label="Výkazy" hidden={!reportsOpen}>
        {reportsOpen && <>
          <p className="mb-3 text-xs text-[color:var(--nodu-text-soft)]">Všechna období · počty výkazů</p>
          <div className="nodu-my-shifts-tabs">
            {[
              { id: 'drafts' as const, lbl: 'Rozpracované', count: categorized.drafts.length },
              { id: 'processing' as const, lbl: 'Ve zpracování', count: categorized.processing.length },
              { id: 'invoiced' as const, lbl: 'Schválené, fakturované a zaplacené', count: categorized.invoiced.length },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button" aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}
                className={`nodu-my-shifts-tab ${activeTab === tab.id ? 'nodu-my-shifts-tab--active' : ''}`}
              >
                {tab.lbl}
                {tab.count > 0 && <span>{tab.count}</span>}
              </button>
            ))}
          </div>

          {activeTab !== 'invoiced' && (
            <p className="mb-3 text-xs text-[color:var(--nodu-text-soft)]">
              {activeTab === 'processing'
                ? 'Výkazy ke kontrole CH, schválení COO, tvému potvrzení nebo opravě.'
                : 'Rozpracované výkazy před odesláním ke kontrole.'}
            </p>
          )}

          <AnimatePresence mode="wait">
            <motion.div key={activeTab} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} className="nodu-my-shifts-card-grid">
              {filteredData[activeTab].map((timelog) => {
                const event = findEvent(timelog);
                const project = resolveShiftProject(event, projects);
                if (!event || !project) return null;
                return <ShiftCard key={timelog.id} timelog={timelog} event={event} project={project} onClick={() => openEventDetail(event)} />;
              })}
              {filteredData[activeTab].length === 0 && <div className="nodu-my-shifts-empty">{searchQuery ? 'Nebyly nalezeny žádné výsledky' : 'Žádné záznamy'}</div>}
            </motion.div>
          </AnimatePresence>
        </>}
      </section>
      </>}
      <CrewIncomeChart days={income} unavailable={amountUnavailable} />
    </div>
  );
};

export default MyShiftsView;
