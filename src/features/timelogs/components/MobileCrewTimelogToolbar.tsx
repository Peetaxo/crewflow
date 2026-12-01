import { format } from 'date-fns';
import { cs } from 'date-fns/locale';
import { CalendarDays, ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { SelectChip, TimelogListTabs } from './MobileApprovalToolbar';

interface Props {
  inbox: boolean;
  waitingCount?: number;
  countLabel?: string;
  onTab: (tab: 'all' | 'inbox') => void;
  month: Date;
  moveMonth: (direction: 'prev' | 'next') => void;
  status: string;
  statuses: { id: string; label: string }[];
  onStatus: (status: string) => void;
}

export function MobileCrewTimelogToolbar({
  inbox, waitingCount, countLabel, onTab, month, moveMonth, status, statuses, onStatus,
}: Props) {
  const monthLabel = format(month, 'LLLL yyyy', { locale: cs });
  return <>
    <TimelogListTabs inbox={inbox} waitingCount={waitingCount} onTab={onTab} />
    {!inbox && <div className="crew-timelogs-month" role="group" aria-label="Období výkazů">
      <button type="button" aria-label="Předchozí měsíc výkazů" onClick={() => moveMonth('prev')}>
        <ChevronLeft size={18} aria-hidden="true" />
      </button>
      <span aria-live="polite">
        <CalendarDays size={16} aria-hidden="true" />{monthLabel[0].toLocaleUpperCase('cs-CZ') + monthLabel.slice(1)}
      </span>
      <button type="button" aria-label="Další měsíc výkazů" onClick={() => moveMonth('next')}>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>}
    <div className="crew-timelogs-list-heading">
      <h2>{inbox ? 'K vyřízení' : 'Výkazy'}</h2>
      <span aria-live="polite">{countLabel}</span>
      <SelectChip label="Stav výkazů" icon={<SlidersHorizontal size={13} aria-hidden="true" />}
        value={status} current={statuses.find(option => option.id === status)?.label ?? 'Vše'} onChange={onStatus}>
        {statuses.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </SelectChip>
    </div>
  </>;
}
