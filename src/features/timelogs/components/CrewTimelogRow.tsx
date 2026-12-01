import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import StatusBadge from '../../../components/shared/StatusBadge';
import type { TimelogStatus } from '../../../types';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';

export type CrewTimelogListMode = 'inbox' | 'history';

export function CrewTimelogRow({
  label, title, period, hours, amount, status, mode, onAction, children,
}: {
  label: string;
  title: string;
  period: string;
  hours: number;
  amount: number | null;
  status: TimelogStatus;
  mode: CrewTimelogListMode;
  onAction?: () => void;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const inbox = mode === 'inbox';
  const actionLabel = status === 'draft' ? 'Dokončit výkaz'
    : status === 'rejected' ? 'Upravit výkaz'
      : status === 'pending_crew_confirmation' ? 'Zkontrolovat změnu' : undefined;
  const showAction = inbox && actionLabel && (onAction || status === 'pending_crew_confirmation');
  const toggle = () => setExpanded(open => !open);
  const hoursLabel = displayTimelogHours(hours);
  const amountLabel = amount === null ? 'Chybí sazba' : displayTimelogMoney(amount);
  const badge = <StatusBadge status={status} label={getTimelogStatusLabel(status, { isCrewOwner: true })} />;
  const heading = <span className="crew-timelog-row-main">
    <strong>{title}</strong><span>{inbox ? hoursLabel : amountLabel}</span>
    <small>{period}</small><small>{inbox ? amountLabel : hoursLabel}</small>
  </span>;

  return <section aria-label={label} className="crew-timelog-row">
    <button type="button" className="crew-timelog-row-toggle" aria-expanded={expanded}
      aria-label={`${expanded ? 'Sbalit' : 'Otevřít'} výkaz ${title}`}
      onClick={toggle}>
      {heading}
      {!showAction && <span className="crew-timelog-row-bottom">
        {badge}<ChevronRight size={16} aria-hidden="true" className={expanded ? 'rotate-90' : undefined} />
      </span>}
    </button>
    {showAction && <div className="crew-timelog-row-bottom">
      {badge}
      <button type="button" onClick={onAction ?? toggle} aria-expanded={onAction ? undefined : expanded} className="crew-timelog-row-action">
        {actionLabel}<ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>}
    {expanded && <div className="crew-timelog-row-detail">{children}</div>}
  </section>;
}
