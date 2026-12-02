import { useMemo, useState } from 'react';
import { addMonths, format, isSameMonth, parseISO, startOfMonth } from 'date-fns';
import { cs } from 'date-fns/locale';
import { ChevronRight } from 'lucide-react';
import MobileCrewPageHeader from '../../../components/layout/MobileCrewPageHeader';
import type { Contractor, Event, Timelog } from '../../../types';
import { calculateTotalHours } from '../../../utils';
import { useCrewClock } from '../../crew/queries/useCrewClock';
import { useCrewOverviewSchedule } from '../../crew/queries/useCrewOverviewSchedule';
import { crewIncomeDays } from '../../crew/services/crew-overview-income';
import { findCrewTimelogEvent } from '../../crew/services/crew-presentation';
import { useOpenMissingHours } from '../hooks/useOpenMissingHours';
import { CrewTimelogRow } from './CrewTimelogRow';
import { MobileCrewTimelogToolbar } from './MobileCrewTimelogToolbar';
import { crewTimelogPeriod } from './timelog-summary-format';

const earned = 'overview-earned';
const pending = 'overview-pending';
const missing = 'overview-missing';
type OverviewReportFilter = typeof earned | typeof pending | typeof missing;

type Props = {
  filter: OverviewReportFilter;
  events: Event[];
  reports: Timelog[];
  profileId: string | null;
  contractor: Contractor | null;
  mobile: boolean;
  search: string;
  loadMessage: string;
  onFilter: (filter: string) => void;
  onClearIncomeFilter: (month: Date) => void;
  openReport: (report: Timelog) => void;
};

const moneyFilters = [
  { id: 'all', label: 'Všechny stavy' },
  { id: earned, label: 'Vyděláno' },
  { id: pending, label: 'Ke schválení' },
];
const missingFilters = [{ id: 'inbox', label: 'Vše' }, { id: missing, label: 'Chybějící hodiny' }];

function matchesSearch(event: Event | undefined, search: string) {
  return !search || [event?.name, event?.job, event?.client].some(text => text?.toLocaleLowerCase('cs-CZ').includes(search));
}

function ListMessage({ children }: { children: string }) {
  return <p role="status" className="py-6 text-center text-sm text-[var(--nodu-text-soft)]">{children}</p>;
}

function MissingList({ events, reports, profileId, now, search, loadMessage }: Pick<Props, 'events' | 'reports' | 'profileId' | 'search' | 'loadMessage'> & { now: Date }) {
  const schedule = useCrewOverviewSchedule(events, reports, profileId, now);
  const openMissingHours = useOpenMissingHours();
  const rows = schedule.missing.filter(row => matchesSearch(row.event, search));
  if (loadMessage || !rows.length) return <ListMessage>{loadMessage || 'Žádné chybějící hodiny.'}</ListMessage>;
  return <div>{rows.map(row => <button key={row.key} type="button" className="crew-timelog-row crew-timelog-row-toggle"
    onClick={() => openMissingHours(row)}>
    <span className="crew-timelog-row-main"><strong>{row.event.name}</strong><ChevronRight size={16} aria-hidden="true" />
      <small>{[row.dates.map(date => format(parseISO(date), 'd. M. yyyy', { locale: cs })).join(', '), row.event.job].filter(Boolean).join(' · ')}</small>
      <small>Doplnit hodiny</small></span>
  </button>)}</div>;
}

export function OverviewReportList({ filter, events, reports, profileId, contractor, mobile, search, loadMessage, onFilter, openReport, onClearIncomeFilter }: Props) {
  const now = useCrewClock();
  const [pickedMonth, setPickedMonth] = useState<Date | null>(null);
  const month = pickedMonth ?? startOfMonth(now);
  const monthKey = format(month, 'yyyy-MM');
  const query = search.trim().toLocaleLowerCase('cs-CZ');
  const mine = useMemo(() => reports.filter(report => profileId && report.contractorProfileId === profileId), [profileId, reports]);
  const inbox = filter === missing;
  const priced = contractor && contractor.hasKnownRate !== false && Number.isFinite(contractor.rate);
  const contributions = useMemo(() => {
    if (filter === missing || !priced) return [];
    const start = parseISO(monthKey + '-01');
    return mine.flatMap(report => {
      const event = findCrewTimelogEvent(report, events);
      if (!matchesSearch(event, query)) return [];
      const days = crewIncomeDays([report], contractor, () => event)
        .filter(day => day.earned === (filter === earned) && isSameMonth(day.date, start));
      if (!days.length) return [];
      const monthDays = report.days.filter(day => isSameMonth(parseISO(day.d), start));
      const amount = days.reduce((sum, day) => sum + day.amount, 0);
      if (amount === 0) return [];
      const period = monthDays.length ? crewTimelogPeriod([{ ...report, days: monthDays }]) : format(days[0].date, 'd. M.');
      return [{ report, event, amount, period, hours: calculateTotalHours(monthDays), date: days[0].date }];
    }).sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [contractor, events, filter, mine, monthKey, priced, query]);
  const moneyMessage = loadMessage || (!priced && mine.length ? 'Částku nelze určit bez hodinové sazby.'
    : !contributions.length ? 'Žádné výkazy pro tento měsíc a filtr.' : '');
  return <div data-approval-queue-shell className="crew-timelogs">
    {mobile ? <MobileCrewPageHeader title="Moje výkazy" /> : <h1 className="text-2xl font-semibold">Moje výkazy</h1>}
    <div className="crew-timelogs-body">
      <MobileCrewTimelogToolbar inbox={inbox} onTab={onFilter} month={month}
        moveMonth={direction => setPickedMonth(addMonths(month, direction === 'prev' ? -1 : 1))}
        status={filter} statuses={inbox ? missingFilters : moneyFilters}
        onStatus={status => status === 'all' ? onClearIncomeFilter(month) : onFilter(status)} />
      {inbox ? <MissingList events={events} reports={mine} profileId={profileId} now={now} search={query} loadMessage={loadMessage} />
        : moneyMessage ? <ListMessage>{moneyMessage}</ListMessage> : contributions.map(({ report, event, amount, period, hours }) =>
          <CrewTimelogRow key={report.supabaseId ?? report.id} mode="history" label={`Výkaz ${event?.name ?? 'bez akce'}`}
            title={event?.name ?? 'Akce není dostupná'} period={[period, event?.job].filter(Boolean).join(' · ')}
            status={report.status} amount={amount} hours={hours} onOpen={() => openReport(report)} />)}
    </div>
  </div>;
}
