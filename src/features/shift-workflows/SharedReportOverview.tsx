import type { Role, Timelog } from '../../types';
import { usesBasicReview } from '../timelogs/components/timelog-summary-format';
import { ReviewPersonCard } from '../timelogs/components/ManagerReportSummary';
import { DisputedReportHeading } from '../timelogs/components/TimelogCorrectionNotice';
import { ManagerReviewReport } from '../timelogs/components/TimelogReviewDialog';
import type { ShiftEvidenceData } from './shift-evidence-loader';
import type { ShiftWorkflowRound } from './shift-workflows.model';

export function SharedReportOverview({ data, reports, round, role, canCooDecide }: {
  data: ShiftEvidenceData; reports: Timelog[]; round: ShiftWorkflowRound | null; role: Role; canCooDecide: boolean; canChDecide: boolean;
}) {
  const included = round ? reports.filter(report => round.timelogIds.includes(report.supabaseId!)) : reports;
  const events = round ? data.events.filter(event => round.eventIds.includes(event.supabaseId!)) : data.events;
  const scope = events.length === 1 ? events[0].name : `Společná evidence · ${events.length} ${events.length > 1 && events.length < 5 ? 'směny' : 'směn'}`;
  const disputed = included.some(report => report.crewDisputedAt);
  const event = events.length === 1 ? events[0] : undefined;
  return <>
    {disputed ? <DisputedReportHeading person={data.contractor.name} reports={included}
      scope={event?.job && event.job !== scope ? event.job + ' · ' + scope : scope} /> : <ReviewPersonCard person={data.contractor.name} scope={scope} reports={included} status={round?.status ?? (reports.length === 1 ? reports[0].status : undefined)}
      showCounts={events.length > 1 || (included.length === 1 && events[0] && usesBasicReview(included[0], events[0]))} />}
    {round?.note && !disputed && <p className="whitespace-pre-wrap text-sm">{round.note}</p>}
    {data.events.map(event => {
      const report = reports.find(item => item.eventSupabaseId === event.supabaseId);
      const outside = round && !round.eventIds.includes(event.supabaseId!);
      return <section key={event.supabaseId} aria-label={event.name}>
        {data.events.length > 1 && <h3 className="text-sm font-semibold">{event.name}</h3>}
        {outside && <p className="text-xs text-[var(--nodu-text-soft)]">Mimo aktuální schvalování</p>}
        {report ? <>
          <ManagerReviewReport role={role} report={report} event={event} rate={data.contractor.hasKnownRate === false ? undefined : data.contractor.rate}
            showNote={role === 'crewhead' || canCooDecide && !outside} />
        </> : <p role="alert">Výkaz této směny se nepodařilo načíst. Před odesláním obnovte data.</p>}
      </section>;
    })}
  </>;
}
