import { useLayoutEffect, useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, ChevronLeft, Send } from 'lucide-react';
import { ROLE_SHORT_LABELS } from '../../../constants';
import type { Contractor, Event, Role, Timelog } from '../../../types';
import type { ManagerReportPage } from './ManagerReportFields';
import { approvalPeriod } from './timelog-summary-format';
import './timelog-review.css';
import './manager-correction-shell.css';

type ManagerCorrectionShellProps = {
  role: Role;
  event: Event;
  contractor: Contractor;
  timelog: Timelog;
  page?: ManagerReportPage;
  reviewing?: boolean;
  reviewScope?: { label: string; reports: Timelog[] };
  titleId?: string;
  onBack: () => void;
  onPrimary: () => void;
  primaryLabel?: string;
  busy?: boolean;
  primaryDisabled?: boolean;
  beforeFields?: ReactNode;
  children: ReactNode;
};

export function ManagerCorrectionShell({
  role, event, contractor, timelog, page = 'editor', reviewing = false, reviewScope,
  titleId, onBack, onPrimary, primaryLabel, busy, primaryDisabled, beforeFields, children,
}: ManagerCorrectionShellProps) {
  const stage = reviewing ? 'review' : page;
  const title = { editor: 'Upravit výkaz', days: 'Vybrat den', costs: 'Podklady výkazu', review: 'Kontrola úprav' }[stage];
  const navHeading = useRef<HTMLHeadingElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const previousStage = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (stage === previousStage.current) return;
    previousStage.current = stage;
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    navHeading.current?.focus({ preventScroll: true });
  }, [stage]);

  const reports = reviewing && reviewScope ? reviewScope.reports : [timelog];
  const dates = [...new Set(reports.flatMap(report => report.days.map(day => day.d)).filter(Boolean))].sort();
  const range = approvalPeriod(dates[0] ?? event.startDate, dates[dates.length - 1] ?? event.endDate, true);
  const eventLabel = reviewing && reviewScope ? reviewScope.label : [event.job !== event.name && event.job, event.name].filter(Boolean).join(' · ');
  const count = dates.length;
  const dayUnit = count === 1 ? 'den' : count >= 2 && count <= 4 ? 'dny' : 'dní';
  const PrimaryIcon = reviewing ? Send : ArrowRight;

  return <>
    <header className="report-nav"><div>
      <button type="button" data-approval-back disabled={busy} onClick={onBack}
        aria-label={stage === 'editor' ? 'Zpět na detail výkazu' : 'Zpět na úpravy'}>
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <Dialog.Title {...(titleId && { id: titleId })} ref={navHeading} tabIndex={-1}>{title}</Dialog.Title>
      <span>{ROLE_SHORT_LABELS[role]}</span>
    </div></header>
    <div ref={scrollArea} className="report-scroll"><div className="report-body correction-body">
      {(stage === 'editor' || stage === 'review') && <header className="correction-person">
        <p className="correction-event">{eventLabel}</p>
        <h3>{reviewing ? 'Změna výkazu' : contractor.name}</h3>
        <p>{reviewing ? contractor.name + ' · ' + range : range + ' · ' + count + ' ' + dayUnit}</p>
      </header>}
      {beforeFields}
      {children}
    </div></div>
    {stage !== 'days' && <footer className="report-actions"><div>
      <button type="button" className="report-approve" disabled={busy || primaryDisabled} onClick={onPrimary}>
        <PrimaryIcon size={15} aria-hidden="true" />
        {primaryLabel ?? (reviewing ? 'Odeslat k potvrzení Crew' : 'Zkontrolovat úpravy')}
      </button>
    </div></footer>}
  </>;
}
