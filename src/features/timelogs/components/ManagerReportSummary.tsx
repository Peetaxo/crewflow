import { ChevronDown } from 'lucide-react';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Event, Timelog } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';

const dateLabel = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long' });
const rowDate = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
const parseDay = (date: string) => new Date(date + 'T12:00:00');

function periodLabel(dates: string[]) {
  if (!dates.length) return 'Termín není vyplněný';
  const first = parseDay(dates[0]);
  const last = parseDay(dates[dates.length - 1]);
  if (dates.length === 1) return dateLabel.format(first);
  if (first.getFullYear() !== last.getFullYear()) return `${first.toLocaleDateString('cs-CZ')} – ${last.toLocaleDateString('cs-CZ')}`;
  const start = first.getMonth() === last.getMonth() ? `${first.getDate()}.` : dateLabel.format(first);
  return `${start}–${dateLabel.format(last)}`;
}

function countLabel(n: number, one: string, few: string, many: string) {
  return `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;
}

export function ReviewPersonCard({ person, reports, scope, status, actionable }: {
  person: string; reports: Timelog[]; scope: string; status?: Timelog['status']; actionable: boolean;
}) {
  const days = reports.flatMap(report => report.days);
  const dates = [...new Set(days.map(day => day.d).filter(date => Number.isFinite(+parseDay(date))))].sort();
  const label = status && (actionable ? 'Ke kontrole' : getTimelogStatusLabel(status));
  return <header className="report-person">
    <div className="report-person-line"><h2>{person}</h2>{label && <span className="report-person-status">{label}</span>}</div>
    <p>{scope} · {periodLabel(dates)}</p>
    <div className="report-person-line">
      <span>{countLabel(dates.length, 'den', 'dny', 'dní')} · {countLabel(days.length, 'úsek', 'úseky', 'úseků')}</span>
      <strong>{displayTimelogHours(calculateTotalHours(days))}</strong>
    </div>
  </header>;
}

export function ManagerReportSummary({ report, event, rate, showNote, onEditDay }: {
  report: Timelog; event: Event; rate?: number; showNote: boolean; onEditDay?: (date: string) => void;
}) {
  const days = [...report.days].sort((a, b) => a.d.localeCompare(b.d) || a.f.localeCompare(b.f));
  const hours = calculateTotalHours(days);
  const travel = report.km * KM_RATE;
  const meals = calculateMealAllowance(days, { enabled: Boolean(event.mealAllowanceEnabled) });
  const total = rate === undefined ? null : hours * rate + travel + meals;
  const costs = [
    rate !== undefined && (travel || meals ? `Práce ${displayTimelogMoney(hours * rate)}` : `${displayTimelogHours(hours)} × ${displayTimelogMoney(rate)}/h`),
    travel > 0 && `Cesta ${displayTimelogMoney(travel)}`,
    meals > 0 && `Jídlo ${displayTimelogMoney(meals)}`,
  ].filter(Boolean);
  const notes = days.flatMap(day => {
    const mealLabels = event.mealAllowanceEnabled ? normalizeMealSelection(day).map(m => MEAL_CONFIG.find(item => item.type === m)?.label).join(', ') : '';
    const text = [mealLabels, showNote && day.note].filter(Boolean).join(' · ');
    return text ? [`${day.d} · ${day.f}–${day.t} · ${text}`] : [];
  });
  return <section aria-label="Souhrn hodin" className="report-summary">
    <table><thead><tr>{['Den', 'Od–do', 'Fáze', 'Hodiny'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{days.map((day, index) => {
        const date = parseDay(day.d);
        const label = Number.isFinite(+date) ? rowDate.format(date) : '—';
        const dateCell = index > 0 && days[index - 1].d === day.d ? <><span aria-hidden="true">↳</span><span className="sr-only">{label}</span></> : label;
        return <tr key={day.id ?? index} className={onEditDay ? 'report-editable-row' : undefined}>
          <td>{onEditDay ? <button type="button" aria-label={`Upravit den ${label}, ${day.f}–${day.t}`} onClick={() => onEditDay(day.d)}>{dateCell}</button> : dateCell}</td>
          <td>{day.f}–{day.t}</td><td>{PHASE_CONFIG.find(phase => phase.type === day.type)?.label ?? '—'}</td>
          <td>{displayTimelogHours(calculateDayHours(day.f, day.t))}</td>
        </tr>;
      })}</tbody></table>
    {costs.length > 0 && <p className="report-costs">{costs.join('  ·  ')}</p>}
    {total !== null && <p className="report-price"><span>Celkem včetně náhrad</span><strong>{displayTimelogMoney(total)}</strong></p>}
    <details className="report-notes"><summary>Poznámka crew a podklady<ChevronDown size={15} aria-hidden="true" /></summary>
      <div>{showNote && report.note && <p>{report.note}</p>}
        {report.km > 0 && <p>Cestovné · {report.km} km</p>}
        {notes.map((text, index) => <p key={index}>{text}</p>)}
        {!notes.length && !report.km && !(showNote && report.note) && <p>Žádné další podklady.</p>}
      </div>
    </details>
  </section>;
}
