import type { ReactNode } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import { ReportEditorFrame } from './ReportEditorFrame';
import type { Contractor, Event, Role, Timelog } from '../../../types';
import type { ManagerReportPage } from './ManagerReportFields';
import { approvalPeriod } from './timelog-summary-format';

type ManagerCorrectionShellProps = {
  role: Role;
  event: Event;
  contractor: Contractor;
  timelog: Timelog;
  page?: ManagerReportPage;
  reviewing?: boolean;
  revised?: boolean;
  travelOnly?: boolean;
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
  role, event, contractor, timelog, page = 'editor', reviewing = false, revised = false, travelOnly = false, reviewScope,
  titleId, onBack, onPrimary, primaryLabel, busy, primaryDisabled, beforeFields, children,
}: ManagerCorrectionShellProps) {
  const stage = reviewing ? 'review' : page;
  const title = { editor: 'Upravit výkaz', days: 'Vybrat den', costs: 'Podklady výkazu', review: 'Kontrola úprav' }[stage];
  const reports = reviewing && reviewScope ? reviewScope.reports : [timelog];
  const dates = [...new Set(reports.flatMap(report => report.days.map(day => day.d)).filter(Boolean))].sort();
  const range = approvalPeriod(dates[0] ?? event.startDate, dates[dates.length - 1] ?? event.endDate, true);
  const eventLabel = reviewing && reviewScope ? reviewScope.label : [event.job !== event.name && event.job, event.name].filter(Boolean).join(' · ');
  const count = dates.length;
  const dayUnit = count === 1 ? 'den' : count >= 2 && count <= 4 ? 'dny' : 'dní';
  const PrimaryIcon = reviewing ? Send : ArrowRight;

  return <ReportEditorFrame title={title} titleId={titleId} role={role} busy={busy} onBack={onBack}
    backLabel={stage === 'editor' ? 'Zpět na detail výkazu' : 'Zpět na úpravy'}
    actions={stage !== 'days' && <button type="button" className="report-approve" disabled={busy || primaryDisabled} onClick={onPrimary}>
      <PrimaryIcon size={15} aria-hidden="true" />
      {primaryLabel ?? (reviewing ? 'Odeslat k potvrzení Crew' : 'Zkontrolovat úpravy')}
    </button>}>
    {(stage === 'editor' || stage === 'review') && <header className="correction-person correction-heading">
      <p className="correction-event">{eventLabel}</p>
      <h3>{reviewing ? revised ? 'Úpravy po nesouhlasu' : travelOnly ? 'Změna cestovného' : 'Změna výkazu' : contractor.name}</h3>
      <p>{reviewing ? contractor.name + ' · ' + range : range + ' · ' + count + ' ' + dayUnit}</p>
    </header>}
    {beforeFields}
    {children}
  </ReportEditorFrame>;
}
