import type { Timelog } from '../../types';
import { calculateTimelogTravel } from '../timelogs/services/timelog-travel';
import { calculateMealAllowance, calculateTotalHours } from '../../utils';
import { displayTimelogMoney, displayTimelogHours } from '../timelogs/components/timelog-summary-format';
import type { ShiftEvidenceData } from './shift-evidence-loader';

export function ShiftEvidenceTotal({ label, reports, data }: { label: string; reports: Timelog[]; data: ShiftEvidenceData }) {
  const totals = reports.reduce((sum, report) => {
    const hours = calculateTotalHours(report.days);
    const meals = calculateMealAllowance(report.days, { enabled: Boolean(data.events.find((event) => event.supabaseId === report.eventSupabaseId)?.mealAllowanceEnabled) });
    const travel = calculateTimelogTravel(report);
    return { hours: sum.hours + hours, km: sum.km + travel.totalKm, meals: sum.meals + meals,
      amount: sum.amount + hours * data.contractor.rate + travel.totalAmount + meals };
  }, { hours: 0, km: 0, meals: 0, amount: 0 });
  return <section aria-label={label} className="rounded-2xl border border-[var(--nodu-border)] p-3 text-sm">
    <h2 className="font-semibold">{label}</h2>
    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
      <dt>Hodiny</dt><dd className="text-right">{displayTimelogHours(totals.hours)}</dd>
      <dt>Cestovné</dt><dd className="text-right">{totals.km.toLocaleString('cs-CZ')} km</dd>
      <dt>Jídlo</dt><dd className="text-right">{displayTimelogMoney(totals.meals)}</dd>
      {data.contractor.hasKnownRate !== false && <><dt>Odměna včetně cestovného a jídla</dt><dd className="text-right font-semibold">{displayTimelogMoney(totals.amount)}</dd></>}
    </dl>
  </section>;
}
