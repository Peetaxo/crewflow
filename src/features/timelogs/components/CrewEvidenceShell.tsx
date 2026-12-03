import './crew-evidence.css';
import type { ReactNode } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import type { Event, Timelog } from '../../../types';
import { calculateTotalHours } from '../../../utils';
import type { ManagerReportPage } from './ManagerReportFields';
import { ReportEditorFrame } from './ReportEditorFrame';
import { approvalPeriod, displayTimelogHours } from './timelog-summary-format';

interface Props {
  event: Event;
  reports: Timelog[];
  scopeLabel?: string;
  page: ManagerReportPage;
  reviewing: boolean;
  backLabel?: string;
  onBack: () => void;
  onPrimary?: () => void;
  primaryLabel?: string;
  primaryDisabled?: boolean;
  busy?: boolean;
  secondaryActions?: ReactNode;
  status?: ReactNode;
  children: ReactNode;
}

export function CrewEvidenceShell({ event, reports, scopeLabel, page, reviewing, backLabel, onBack, onPrimary,
  primaryLabel, primaryDisabled, busy, secondaryActions, status, children }: Props) {
  const title = reviewing ? 'Souhrn výkazu'
    : { editor: 'Evidence hodin', days: 'Vybrat den' }[page];
  const entries = reports.flatMap(report => report.days);
  const dates = [...new Set(entries.map(entry => entry.d).filter(Boolean))].sort();
  const period = reviewing ? approvalPeriod(dates[0] ?? event.startDate, dates.at(-1) ?? event.endDate, true)
    : approvalPeriod(event.startDate, event.endDate, true);
  const PrimaryIcon = reviewing ? Send : ArrowRight;
  const actions = page !== 'days' && (onPrimary || secondaryActions || status) && <>
    {onPrimary && <button type="button" className="report-approve" disabled={busy || primaryDisabled} onClick={onPrimary}>
      <PrimaryIcon size={15} aria-hidden="true" />{primaryLabel ?? (reviewing ? 'Odeslat ke schválení' : 'Zkontrolovat výkaz')}
    </button>}
    {secondaryActions && <div className="report-secondary">{secondaryActions}</div>}
    {status && <div role="status" className="text-center text-xs text-[var(--nodu-text-soft)]">{status}</div>}
  </>;

  return <ReportEditorFrame title={title} role="crew" busy={busy} onBack={onBack} actions={actions}
    backLabel={backLabel ?? (page === 'editor' && !reviewing ? 'Zavřít evidenci' : 'Zpět na úpravy')}>
    {(reviewing || page === 'editor') && <header className="correction-person">
      {!scopeLabel && event.job && event.job !== event.name && <p className="correction-event">{event.job}</p>}
      <h3>{scopeLabel || event.name}</h3>
      <p>{period} · {displayTimelogHours(calculateTotalHours(entries))}</p>
    </header>}
    {children}
  </ReportEditorFrame>;
}
