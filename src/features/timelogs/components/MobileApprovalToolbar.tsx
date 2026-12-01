import { useState, type ReactNode } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Layers2, Search, UsersRound } from 'lucide-react';
import { format } from 'date-fns';
import { cs } from 'date-fns/locale';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import type { Role } from '../../../types';

type Grouping = 'event' | 'people';

export function SelectChip({ icon, label, current, value, children, onChange }: {
  icon: ReactNode; label: string; current: string; value: string; children: ReactNode; onChange: (value: string) => void;
}) {
  return <label className="approval-filter-chip">
    {icon}<span>{current}</span><ChevronDown size={12} aria-hidden="true" />
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>{children}</select>
  </label>;
}

export function TimelogListTabs({ inbox, waitingCount, onTab }: {
  inbox: boolean; waitingCount?: number; onTab: (tab: 'all' | 'inbox') => void;
}) {
  return <div className="approval-list-segment" role="group" aria-label="Zobrazení výkazů">
    <button type="button" aria-pressed={inbox} onClick={() => onTab('inbox')}>
      Čeká na mě{waitingCount !== undefined && ` (${waitingCount})`}
    </button>
    <button type="button" aria-pressed={!inbox} onClick={() => onTab('all')}>Všechny výkazy</button>
  </div>;
}

interface Props {
  role: Role;
  inbox: boolean;
  waitingCount?: number;
  onTab: (tab: 'all' | 'inbox') => void;
  search: string;
  onSearch: (query: string) => void;
  grouping: Grouping;
  onGrouping: (grouping: Grouping) => void;
  compact: boolean;
  events: number;
  month: Date;
  byMonth: boolean;
  onPeriod: (mode: 'all' | 'month') => void;
  moveMonth: (direction: 'prev' | 'next') => void;
  status: string;
  onStatus: (status: string) => void;
  statuses: { id: string; label: string; count: number }[];
}

export function MobileApprovalToolbar(props: Props) {
  const [monthOpen, setMonthOpen] = useState(false);
  const groupByEvent = props.grouping === 'event';
  const grouping = <SelectChip label="Seskupení výkazů" value={props.grouping}
    current={props.compact ? 'Podle akce' : groupByEvent ? 'Po akci' : 'Po lidech'}
    icon={groupByEvent ? <Layers2 size={14} /> : <UsersRound size={13} />}
    onChange={value => props.onGrouping(value as Grouping)}>
    <option value="event">Po akci</option><option value="people">Po lidech</option>
  </SelectChip>;
  const month = format(props.month, 'LLLL', { locale: cs });
  const monthLabel = month[0].toLocaleUpperCase('cs') + month.slice(1);
  const status = props.statuses.find(option => option.id === props.status);
  const chipStatus = status && status.id !== 'all' ? status.label : 'Všechny stavy';

  return <div className="approval-list-toolbar">
    <TimelogListTabs inbox={props.inbox} waitingCount={props.waitingCount} onTab={props.onTab} />
    <label className="approval-list-search"><Search size={16} aria-hidden="true" />
      <input type="search" aria-label="Hledat výkaz" placeholder="Akce, jméno nebo číslo zakázky" value={props.search}
        onChange={e => props.onSearch(e.target.value)} />
    </label>
    {props.inbox ? <div className="approval-list-grouping">
      {props.compact ? <strong>{props.events} akcí</strong> : <span>Seskupení výkazů</span>}
      {grouping}
    </div> : <>
      <p className="approval-list-scope">{props.role === 'coo' ? 'Akce, u kterých schvaluji hodiny' : 'Všechny akce'}</p>
      <section className="approval-list-chips" aria-label="Období a stav výkazů">
        <Popover open={monthOpen} onOpenChange={setMonthOpen}>
          <PopoverTrigger asChild><button type="button" className="approval-filter-chip"
            aria-label={props.byMonth ? 'Období výkazů: ' + format(props.month, 'LLLL yyyy', { locale: cs }) : 'Období výkazů: vše'}>
            <CalendarDays size={13} /><span>{props.byMonth ? monthLabel : 'Všechna období'}</span><ChevronDown size={12} />
          </button></PopoverTrigger>
          <PopoverContent align="start" className="w-60 space-y-2 p-2" aria-label="Vybrat období výkazů">
            <button className="min-h-11 w-full rounded-md px-3 text-left text-sm" type="button" aria-pressed={!props.byMonth}
              onClick={() => { props.onPeriod('all'); setMonthOpen(false); }}>Všechna období</button>
            <div className="flex items-center justify-between border-t border-[var(--nodu-border)]">
              <button type="button" className="grid h-11 w-11 place-items-center" aria-label="Předchozí měsíc výkazů"
                onClick={() => { props.moveMonth('prev'); props.onPeriod('month'); }}><ChevronLeft size={17} /></button>
              <button type="button" className="min-h-11 text-sm font-semibold" aria-pressed={props.byMonth}
                onClick={() => { props.onPeriod('month'); setMonthOpen(false); }}>{format(props.month, 'LLLL yyyy', { locale: cs })}</button>
              <button type="button" className="grid h-11 w-11 place-items-center" aria-label="Další měsíc výkazů"
                onClick={() => { props.moveMonth('next'); props.onPeriod('month'); }}><ChevronRight size={17} /></button>
            </div>
          </PopoverContent>
        </Popover>
        <SelectChip label="Stav výkazů" icon={<Check size={13} />} current={chipStatus} value={status?.id ?? 'all'} onChange={props.onStatus}>
          {props.statuses.map(option => <option key={option.id} value={option.id}>
            {option.id === 'all' ? 'Všechny stavy' : option.label} ({option.count})
          </option>)}
        </SelectChip>
        {grouping}
      </section>
    </>}
  </div>;
}
