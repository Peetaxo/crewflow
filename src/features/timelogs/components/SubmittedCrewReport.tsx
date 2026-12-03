import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { CircleCheck } from 'lucide-react';
import type { Event, Timelog } from '../../../types';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { ManagerReportSummary } from './ManagerReportSummary';
import { ReviewActions, ReviewNav } from './TimelogReviewDialog';
import { approvalPeriod } from './timelog-summary-format';

export function SubmittedCrewReport({ parts, onClose, children, busy }: {
  parts: { report: Timelog; event: Event; rate?: number }[]; onClose: () => void; busy?: boolean; children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const submitted = parts.length > 0 && parts.every(({ report }) => report.status === 'pending_ch' || report.status === 'pending_coo');
  return <>
    <ReviewNav titleRef={heading} title="Souhrn výkazu" role="crew" busy={busy} onBack={onClose} />
    <div className="report-scroll"><div className="report-body report-receipt">
      {submitted && <p role="status" className="report-success"><CircleCheck size={20} aria-hidden="true" />Výkaz odeslán ke kontrole</p>}
      {parts.map(({ report, event, rate }) => {
        const dates = report.days.map(day => day.d).filter(Boolean).sort();
        return <section className="report-receipt-part" key={report.supabaseId ?? report.id}>
          <header className="report-person">
            <h2>{event.name}</h2>
            <p>{approvalPeriod(dates[0] ?? event.startDate, dates.at(-1) ?? event.endDate, true)}</p>
            <span className="report-person-status" data-status={report.status}>
              {report.status === 'pending_ch' ? 'Čeká na kontrolu CH' : getTimelogStatusLabel(report.status, { isCrewOwner: true })}
            </span>
          </header>
          <ManagerReportSummary report={report} event={event} rate={rate} showNote showReportNote={!submitted} />
        </section>;
      })}
      {children}
    </div></div>
    <ReviewActions approve={{ label: 'Zpět na výkazy', run: onClose, disabled: busy }} />
  </>;
}
