import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Event, Timelog } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';

export function ManagerReportSummary({ report, event, rate, showNote }: { report: Timelog; event: Event; rate?: number; showNote: boolean }) {
  const days = [...report.days].sort((a,b) => a.d.localeCompare(b.d) || a.f.localeCompare(b.f));
  const hours = calculateTotalHours(days);
  const travel = report.km * KM_RATE;
  const meals = calculateMealAllowance(days, { enabled: Boolean(event.mealAllowanceEnabled) });
  const money = rate === undefined ? null : hours * rate + travel + meals;
  return <section aria-label="Souhrn hodin" className="space-y-4 text-sm">
    <div className="flex justify-between gap-2 rounded-xl bg-[var(--nodu-accent-soft)] p-3">
      <span>{new Set(days.map(day => day.d)).size} dní · {days.length} úseků</span><strong>{displayTimelogHours(hours)}</strong></div>
    <table className="w-full border-collapse text-left text-xs sm:text-sm"><thead className="text-[var(--nodu-text-soft)]">
      <tr>{['Den','Od–do','Fáze','Hodiny'].map(label => <th scope="col" className="py-2 last:text-right" key={label}>{label}</th>)}</tr></thead>
      <tbody>{days.map((day,i) => <tr key={day.id ?? i} className="border-t border-[var(--nodu-border)]">
        <td className="py-2">{days[i - 1]?.d === day.d ? '↳' : new Date(day.d + 'T12:00:00').toLocaleDateString('cs-CZ',{weekday:'short',day:'numeric',month:'numeric'})}</td>
        <td className="font-medium tabular-nums">{day.f} - {day.t}</td><td>{PHASE_CONFIG.find(p => p.type === day.type)?.label}</td>
        <td className="text-right tabular-nums">{displayTimelogHours(calculateDayHours(day.f,day.t))}</td>
      </tr>)}</tbody></table>
    <p className="border-t border-[var(--nodu-border)] pt-3 text-xs">
      {rate !== undefined && <>Práce {displayTimelogMoney(hours * rate)} · </>}Cesta {displayTimelogMoney(travel)} · Jídlo {displayTimelogMoney(meals)}</p>
    {money !== null && <p className="flex justify-between gap-2 font-semibold"><span>Celkem včetně náhrad</span><span>{displayTimelogMoney(money)}</span></p>}
    <details><summary className="cursor-pointer py-2 font-medium">Poznámka crew a podklady</summary>
      <div className="space-y-1 border-t border-[var(--nodu-border)] py-2">
        {showNote && report.note && <p className="whitespace-pre-wrap">{report.note}</p>}
        {report.km > 0 && <p>Cestovné · {report.km} km</p>}
        {days.map((day,i) => {
          const mealLabels = event.mealAllowanceEnabled ? normalizeMealSelection(day).map(m => MEAL_CONFIG.find(item => item.type === m)?.label).join(', ') : '';
          return (mealLabels || showNote && day.note) && <p key={day.id ?? i}>{day.d} · {day.f}–{day.t} · {[mealLabels, showNote && day.note].filter(Boolean).join(' · ')}</p>;
        })}
      </div>
    </details>
  </section>;
}
