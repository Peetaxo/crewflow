import { Fragment } from 'react';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Event, Timelog } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { approvalPeriod, displayTimelogHours, displayTimelogMoney, reportDayLabel } from './timelog-summary-format';

function countLabel(n: number, one: string, few: string, many: string) {
  return `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;
}

export function ReviewPersonCard({ person, reports, scope, status, showCounts }: {
  person: string; reports: Timelog[]; scope: string; status?: Timelog['status']; showCounts?: boolean;
}) {
  const days = reports.flatMap(report => report.days);
  const dates = [...new Set(days.map(day => day.d).filter(date => Number.isFinite(+new Date(date))))].sort();
  return <header className="report-person">
    <div className="report-person-line"><h2>{person}</h2>
      {status && <span className="report-person-status" data-status={status}>{getTimelogStatusLabel(status)}</span>}
    </div>
    <p>{scope} · {approvalPeriod(dates[0], dates.at(-1) ?? dates[0], true)}</p>
    {showCounts && <div className="report-person-line report-counts">
      <span>{countLabel(dates.length, 'den', 'dny', 'dní')} · {countLabel(days.length, 'úsek', 'úseky', 'úseků')}</span>
      <strong>{displayTimelogHours(calculateTotalHours(days))}</strong>
    </div>}
  </header>;
}

type SummaryTableProps = {
  report: Timelog; event: Event; showNote: boolean; onEditDay?: (date: string) => void;
};

export function ReportSummaryTable({ report, event, showNote, onEditDay }: SummaryTableProps) {
  const days = [...report.days].sort((a, b) => a.d.localeCompare(b.d) || a.f.localeCompare(b.f));
  return <table className="report-table" aria-label="Přehled směn">
    <thead><tr>{['Den', 'Od–do', 'Fáze', 'Hodiny'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{days.map((day, index) => {
      const label = reportDayLabel(day.d);
      const meal = event.mealAllowanceEnabled ? normalizeMealSelection(day).map((m, i) => {
        const name = MEAL_CONFIG.find(item => item.type === m)?.label;
        return i === 0 ? name : name?.toLocaleLowerCase('cs-CZ');
      }).join(' + ') : '';
      const note = showNote && day.note?.trim();
      const hasDetails = Boolean(meal || note);
      return <Fragment key={day.id ?? index}>
        <tr className="report-shift-row" data-extra={hasDetails || undefined}>
          <td>{onEditDay ? <button type="button" aria-label={`Upravit den ${label}, ${day.f}–${day.t}`} onClick={() => onEditDay(day.d)}>{label}</button> : label}</td>
          <td>{day.f}–{day.t}</td>
          <td><span className="report-phase" data-phase={day.type}>{PHASE_CONFIG.find(phase => phase.type === day.type)?.label ?? '—'}</span></td>
          <td>{displayTimelogHours(calculateDayHours(day.f, day.t))}</td>
        </tr>
        {hasDetails && <tr className="report-shift-detail"><td colSpan={4}>
          {meal && <p>{meal}</p>}{note && <p>Poznámka: {note}</p>}
        </td></tr>}
      </Fragment>;
    })}</tbody>
  </table>;
}

type CostProps = { report: Timelog; event: Event; rate?: number };

export function ReportCostTotal({ report, event, rate, showWorkAmount = true, showTravelAmount = true }: CostProps & { showWorkAmount?: boolean; showTravelAmount?: boolean }) {
  const hours = calculateTotalHours(report.days);
  const travel = report.km * KM_RATE;
  const meals = calculateMealAllowance(report.days, { enabled: Boolean(event.mealAllowanceEnabled) });
  return <div className="report-costs">
    {rate !== undefined && <p><span>{displayTimelogHours(hours)} × {displayTimelogMoney(rate)}/h</span>{showWorkAmount && <strong>{displayTimelogMoney(hours * rate)}</strong>}</p>}
    {showTravelAmount && travel > 0 && <p><span>Cestovné · {report.km.toLocaleString('cs-CZ')} km</span><strong>{displayTimelogMoney(travel)}</strong></p>}
    {meals > 0 && <p><span>Stravné</span><strong>{displayTimelogMoney(meals)}</strong></p>}
    {rate !== undefined && <p className="report-price"><span>Celkem včetně náhrad</span><strong>{displayTimelogMoney(hours * rate + travel + meals)}</strong></p>}
  </div>;
}

export function ReportNote({ note }: { note: string }) {
  if (!note.trim()) return null;
  return <section className="report-note"><h3>Poznámka k celému výkazu</h3><p>{note}</p></section>;
}

export function ManagerReportSummary({ report, event, rate, showNote, onEditDay, showMileage = false, showReportNote = true }: CostProps & SummaryTableProps & { showMileage?: boolean; showReportNote?: boolean }) {
  return <section aria-label="Souhrn hodin" className="report-summary">
    <ReportSummaryTable report={report} event={event} showNote={showNote} onEditDay={onEditDay} />
    {showMileage && <p className="report-mileage"><span>Cestovné za celý výkaz</span><strong>{report.km.toLocaleString('cs-CZ')} km · {displayTimelogMoney(report.km * KM_RATE)}</strong></p>}
    <ReportCostTotal report={report} event={event} rate={rate} showWorkAmount={!showMileage} showTravelAmount={!showMileage} />
    {showNote && showReportNote && <ReportNote note={report.note} />}
  </section>;
}
