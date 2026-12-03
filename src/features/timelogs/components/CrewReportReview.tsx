import type { Event, Timelog } from '../../../types';
import { ReportCostTotal, ReportSummaryTable } from './ManagerReportSummary';
import { ReportTravelField } from './ManagerReportFields';

interface Props {
  report: Timelog;
  event: Event;
  rate?: number;
  disabled?: boolean;
  onChange: (report: Timelog) => void;
  onEditDay: (date: string) => void;
}

export function CrewReportReview({ report, event, rate, disabled, onChange, onEditDay }: Props) {
  return <section aria-label="Souhrn hodin" className="crew-review report-summary">
    <ReportSummaryTable report={report} event={event} showNote onEditDay={disabled ? undefined : onEditDay} />
    <fieldset disabled={disabled}>
      <ReportTravelField timelog={report} onChange={onChange} />
    </fieldset>
    <ReportCostTotal report={report} event={event} rate={rate} showWorkAmount={false} />
    <label className="crew-report-note">Poznámka k celému výkazu
      <textarea disabled={disabled} value={report.note} onChange={e => onChange({ ...report, note: e.target.value })} />
    </label>
  </section>;
}
