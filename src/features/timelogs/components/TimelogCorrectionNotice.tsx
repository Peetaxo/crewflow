import { KM_RATE } from '../../../data';
import type { Event, Timelog, TimelogMeal } from '../../../types';
import { calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { correctionReasons, correctionDayChanges, type CorrectionRow, type CorrectionSegment, type CorrectionValues } from '../services/timelog-change-summary';
import { getTimelogReturnReasonLabel } from '../services/timelog-status-labels';
import { correctionReviewStatus } from '../services/timelog-permissions';
import { approvalPeriod, displayTimelogHours } from './timelog-summary-format';
import './timelog-correction.css';

type Pricing = { event?: Event; rate?: number };
const formatNumber = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
const signed = (n: number) => (n > 0 ? '+' : '') + formatNumber(n);
const money = (amount: number) => {
  const value = Math.round((amount + Number.EPSILON) * 100) / 100;
  return (value > 0 ? '+' : '') + value.toLocaleString('cs-CZ', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }) + ' Kč';
};
const dateLabel = (iso: string, short = false) => {
  const date = new Date(iso + 'T12:00:00Z');
  if (!Number.isFinite(date.valueOf())) return iso;
  const weekday = date.toLocaleString('cs-CZ', { weekday: short ? 'short' : 'long', timeZone: 'UTC' });
  return weekday.charAt(0).toUpperCase() + weekday.slice(1) + ' ' + date.getUTCDate() + '. ' + (date.getUTCMonth() + 1) + '.';
};
export function CrewReportNotice({ report }: { report: Timelog }) {
  if (report.status !== 'rejected') return null;
  return <section className="correction-returned">
    <h3>Vráceno k opravě</h3>
    {report.reviewNote?.trim() && <><strong>{getTimelogReturnReasonLabel(report.returnedByRole)}</strong><p>{report.reviewNote}</p></>}
  </section>;
}

export function DisputedReportHeading({ person, scope, reports }: { person: string; scope: string; reports: Timelog[] }) {
  const dates = reports.flatMap(report => [...report.days, ...(report.crewConfirmationSnapshot?.before.days ?? [])].map(day => day.d)).sort();
  return <header className="correction-person correction-heading">
    <p className="correction-event">{scope}</p><h3>{person}</h3>
    <p>{approvalPeriod(dates[0], dates.at(-1) ?? dates[0], true)}</p>
  </header>;
}

export function TimelogCorrectionNotice({ report, event, rate, showNote = true }: { report: Timelog; showNote?: boolean } & Pricing) {
  if (!report.crewDisputedAt) return null;
  const { reason, dispute } = correctionReasons(report);
  const reviewer = correctionReviewStatus(report) === 'pending_coo' ? 'COO' : 'CH';
  return <div className="correction-blocks">
    <section className="correction-returned"><h3>Nesouhlas Crew</h3><p>{dispute}</p></section>
    <CorrectionPreview after={report} event={event} rate={rate} showAmount={false} showNote={showNote} />
    {reason && <section className="correction-read-reason"><h3>Původní důvod změn od {reviewer}</h3><p>{reason}</p></section>}
  </div>;
}

function mealCounts(values: CorrectionValues, meal: TimelogMeal) {
  return values.days.filter(day => normalizeMealSelection(day).includes(meal)).length;
}

function CorrectionAmount({ before, after, previous, event, rate }: Pricing & { before: CorrectionValues; after: CorrectionValues; previous?: CorrectionValues }) {
  const minutes = Math.round((calculateTotalHours(after.days) - calculateTotalHours(before.days)) * 60);
  const travel = (after.km - before.km) * KM_RATE;
  const mealOptions = { enabled: Boolean(event?.mealAllowanceEnabled) };
  const meals = calculateMealAllowance(after.days, mealOptions) - calculateMealAllowance(before.days, mealOptions);
  const mealChanges = (['obed', 'vecere'] as const).flatMap(meal => {
    const delta = mealCounts(after, meal) - mealCounts(before, meal);
    const n = Math.abs(delta);
    const unit = meal === 'obed' ? n === 1 ? 'oběd' : n < 5 ? 'obědy' : 'obědů' : n < 5 ? 'večeře' : 'večeří';
    return delta ? [signed(delta) + ' ' + unit] : [];
  });
  const knownRate = rate !== undefined && Number.isFinite(rate);
  const wages = knownRate ? minutes * rate / 60 : 0;
  return <section className="correction-amount" aria-label="Finanční dopad úprav">
    <h3><span>{previous ? 'Proti původnímu výkazu' : 'Změna částky'}</span><strong>{minutes && !knownRate ? 'Sazba neuvedena' : money(wages + meals + travel)}</strong></h3>
    {minutes !== 0 && <p><span>Práce · {signed(minutes)} min{knownRate && ' při ' + formatNumber(rate) + ' Kč/h'}</span><b>{knownRate ? money(wages) : '—'}</b></p>}
    {(meals !== 0 || mealOptions.enabled && mealChanges.length > 0) && <p><span>Stravné{mealChanges.length > 0 && ' · ' + mealChanges.join(' a ')}</span><b>{money(meals)}</b></p>}
    {travel !== 0 && <p><span>Cestovné · {signed(after.km - before.km)} km</span><b>{money(travel)}</b></p>}
  </section>;
}

function compactRow(row: CorrectionRow) {
  if (row.before === row.after) return row.after === '—' ? 'Původní stav obnoven' : 'Ponecháno ' + row.after;
  if (row.label === 'Čas') {
    const [oldStart, oldEnd] = row.before.split('–');
    const [start, end] = row.after.split('–');
    if (oldStart === start && end) return end + ' místo ' + oldEnd;
    if (oldEnd === end && start) return start + ' místo ' + oldStart;
    if (row.before === '—') return 'Přidán úsek ' + row.after;
    if (row.after === '—') return 'Odebrán úsek ' + row.before;
  }
  if (row.label === 'Jídlo') {
    const before = row.before.toLocaleLowerCase('cs'), after = row.after.toLocaleLowerCase('cs');
    return ['oběd', 'večeře'].flatMap(meal => {
      if (before.includes(meal) === after.includes(meal)) return [];
      const added = after.includes(meal);
      return [(added ? 'přidán' : 'odebrán') + (meal === 'večeře' ? 'a ' : ' ') + meal];
    }).join(' · ');
  }
  return row.before + ' → ' + row.after;
}

function SingleTimeChange({ segment }: { segment: CorrectionSegment }) {
  const [time] = segment.rows;
  return <div className="correction-time">
    <div><small>Původně</small><span>{time.before}</span><b>{displayTimelogHours(segment.beforeHours)}</b></div>
    <div><small>Po úpravě</small><strong>{time.after}</strong><b>{displayTimelogHours(segment.afterHours)}</b></div>
    <div><small>Rozdíl</small><b>{signed(Math.round((segment.afterHours - segment.beforeHours) * 60))} min</b></div>
  </div>;
}

export function CorrectionPreview({ before, after, event, rate, compact = false, showAmount = true, showNote = true }:
  { before?: Timelog; after: Timelog; compact?: boolean; showAmount?: boolean; showNote?: boolean } & Pricing) {
  const snapshot = before?.crewDisputedAt ? before.crewConfirmationSnapshot : after.crewConfirmationSnapshot;
  const baseline = before && !before.crewDisputedAt ? before : snapshot?.before ?? before;
  const previous = before ? (before.crewDisputedAt && snapshot ? before : undefined) : snapshot?.previousProposal;
  if (!baseline) return <section className="correction-day">
    <h4>Navržené hodnoty</h4>
    {after.days.map((day, i) => <p key={day.id ?? i}>{dateLabel(day.d, true)} · {day.f}–{day.t}
      {normalizeMealSelection(day).map(meal => meal === 'obed' ? ' · oběd' : ' · večeře')}</p>)}
    <p>Cestovné · {formatNumber(after.km)} km</p>
    <p className="correction-next">Původní hodnoty tohoto výkazu nejsou dostupné.</p>
  </section>;
  const allDays = correctionDayChanges(baseline, after, previous);
  const days = showNote ? allDays : allDays.map(day => ({ ...day, segments: day.segments
    .map(segment => ({ ...segment, rows: segment.rows.filter(row => row.label !== 'Poznámka') }))
    .filter(segment => segment.rows.length) })).filter(day => day.segments.length);
  const changes = [
    { label: 'Cestovné', before: formatNumber(baseline.km) + ' km', after: formatNumber(after.km) + ' km', visible: baseline.km !== after.km || previous && previous.km !== after.km },
    { label: 'Poznámka k výkazu', before: baseline.note || '—', after: after.note || '—', visible: showNote && (baseline.note !== after.note || previous && previous.note !== after.note) },
  ].filter(row => row.visible);
  const singleTime = !previous && !changes.length && days.length === 1 && days[0].segments.length === 1
    && days[0].segments[0].rows.length === 1 && days[0].segments[0].rows[0].label === 'Čas';
  const empty = !days.length && !changes.length;
  if (compact) return <div className="correction-compact">
    {days.map(day => <p key={day.date}><b>{dateLabel(day.date, true)}</b><span>{day.segments.map(segment =>
      segment.rows.map(compactRow).join(' · ')).join('\n')}</span></p>)}
    {changes.map(row => <p key={row.label}><b>{row.label}</b><span>{row.before} → {row.after}</span></p>)}
    {empty && <p>Vykázané hodnoty se nezměnily.</p>}
  </div>;
  return <section className={singleTime ? "correction-blocks correction-simple-review" : "correction-blocks"} aria-label="Změny ve výkazu">
    {before?.crewDisputedAt && !snapshot && <p className="correction-next">Srovnání s posledním návrhem. Původní hodnoty výkazu nejsou dostupné.</p>}
    {showAmount && !empty && !singleTime && <CorrectionAmount before={baseline} after={after} previous={previous} event={event} rate={rate} />}
    {singleTime && <h3>Změny ve výkazu</h3>}
    {days.map(day => <section key={day.date} className="correction-day" aria-label={dateLabel(day.date)}>
      {day.segments.map((segment, i) => <div key={i} className="correction-segment">
        <h4><span>{dateLabel(day.date)}{(day.segments.length > 1 || !segment.rows.some(row => row.label === 'Čas')) && ' · ' + segment.contextTime}</span>
          <small className="report-phase" data-phase={segment.type}>{segment.phase}</small></h4>
        {singleTime ? <SingleTimeChange segment={segment} /> :
          <table><thead><tr><th aria-label="Údaj" /><th>Původně</th><th>Po úpravě</th></tr></thead><tbody>
            {segment.rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.before}</td><td>{row.after}</td></tr>)}
          </tbody></table>}
      </div>)}
    </section>)}
    {changes.map(row => <section key={row.label} className="correction-day"><h4>{row.label}</h4>
      <dl className="correction-values"><div><dt>Původně</dt><dd>{row.before}</dd></div><div><dt>Po úpravě</dt><dd>{row.after}</dd></div></dl>
    </section>)}
    {empty && <p className="correction-next">Vykázané hodnoty se nezměnily.</p>}
  </section>;
}
