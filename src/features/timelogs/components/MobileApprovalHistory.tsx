import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import type { Contractor, Event, Role, Timelog } from '../../../types';
import { calculateTotalHours } from '../../../utils';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { eventReportRows } from './event-approval-overview';
import { PersonReviewTrigger } from './TimelogReviewDialog';
import { displayTimelogHours } from './timelog-summary-format';

function shortReportPeriod(report: Timelog) {
  const dates = report.days.map(day => day.d).filter(Boolean).sort();
  if (!dates.length) return 'Bez termínu';
  const first = parseISO(dates[0]);
  const last = parseISO(dates[dates.length - 1]);
  if (!isValid(first) || !isValid(last)) return 'Bez termínu';
  if (+first === +last) return format(first, 'd. M.');
  const sameYear = first.getFullYear() === last.getFullYear();
  const firstFormat = sameYear && first.getMonth() === last.getMonth() ? 'd.' : sameYear ? 'd. M.' : 'd. M. yyyy';
  return format(first, firstFormat) + '–' + format(last, sameYear ? 'd. M.' : 'd. M. yyyy');
}

function moreApproved(count: number) {
  if (count === 1) return 'Další 1 schválený výkaz';
  if (count <= 4) return 'Další ' + count + ' schválené výkazy';
  return 'Dalších ' + count + ' schválených výkazů';
}

export function MobileApprovalHistory({ reports, event, role, countLabel, findPerson, isActionable, busy, openRound, renderReview,
  collapseHistory, firstGroup }: {
  reports: Timelog[]; event: Event; role: Role; countLabel: string;
  findPerson: (id?: string) => Contractor | null;
  isActionable: (report: Timelog) => boolean; busy: boolean;
  openRound: (report: Timelog) => boolean;
  renderReview: (report: Timelog, event: Event, close: () => void) => ReactNode;
  collapseHistory: boolean; firstGroup: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const personName = (report: Timelog) => findPerson(report.contractorProfileId)?.name ?? 'Člen crew';
  const mine = new Set(reports.filter(isActionable).map(report => report.id));
  const rows = eventReportRows(reports, reports, mine, personName, false);
  const approved = rows.filter(row => row.report.status === 'approved');
  const other = rows.filter(row => row.report.status !== 'approved');
  // Preserve a sample of approved reports while leaving every outstanding decision visible.
  const previewCount = other.length === 0 ? 3 : firstGroup ? 1 : 0;
  const hidden = collapseHistory ? Math.max(0, approved.length - previewCount) : 0;
  const visible = hidden && !expanded ? [...other, ...approved.slice(0, previewCount)] : rows;
  return <section aria-label={event.name}>
    <div className="approval-people-heading"><h2>{event.name}</h2><span>{countLabel}</span></div>
    <div className="approval-people-cards approval-people-rows">{visible.map(({ report, name, bucket }) => {
      const initials = findPerson(report.contractorProfileId)?.ii || name.split(/\s+/).slice(0, 2).map(word => word[0]).join('');
      let status = getTimelogStatusLabel(report.status);
      if (report.status === 'pending_ch') status = 'Čeká na CH';
      if (report.status === 'pending_coo') status = role === 'coo' && mine.has(report.id) ? 'Čeká na vás' : 'Čeká na COO';
      return <PersonReviewTrigger key={JSON.stringify([report.supabaseId ?? report.id, report.contractorProfileId, report.status])}
        person={name} role={role} event={event} busy={busy} openRound={() => openRound(report)}
        row={<><span aria-hidden="true" data-pending={bucket === 'mine' || undefined} className="approval-person-initials">{initials}</span>
          <span className="approval-person-label"><strong>{name}</strong><small>{status} · {shortReportPeriod(report)}</small>
            {report.crewDisputedAt && <small className="approval-dispute">Nesouhlas crew</small>}</span>
          <span className="approval-people-hours">{displayTimelogHours(calculateTotalHours(report.days))}<ChevronRight size={14} aria-hidden="true" /></span></>}
        renderReview={close => renderReview(report, event, close)} />;
    })}</div>
    {hidden > 0 && <button type="button" className="approval-history-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Skrýt další schválené výkazy' : moreApproved(hidden)}
    </button>}
  </section>;
}
