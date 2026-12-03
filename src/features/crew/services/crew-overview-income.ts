import { format, isValid, parseISO } from 'date-fns';
import { timelogTravelAmount } from '../../timelogs/services/timelog-travel';
import type { Contractor, Event, Timelog } from '../../../types';
import { calculateDayHours, calculateDayMealAllowance } from '../../../utils';
import { hasApprovedHours } from '../../timelogs/services/timelog-approval-state';

export type IncomePeriod = 'month' | 'quarter' | 'year';
export type IncomeDay = { date: Date; amount: number; earned: boolean };

export function crewIncomeDays(reports: Timelog[], contractor: Contractor, eventFor: (report: Timelog) => Event | undefined) {
  const result: IncomeDay[] = [];
  for (const report of reports) {
    const earned = hasApprovedHours(report);
    if (!earned && report.status !== 'pending_ch' && report.status !== 'pending_coo') continue;
    const event = eventFor(report);
    const travel = Math.round(timelogTravelAmount(report));
    if (!report.days.length) {
      const date = parseISO(event?.startDate ?? '');
      if (isValid(date)) result.push({ date, amount: travel, earned });
      continue;
    }

    // Apportion the report's rounded pay across work dates; travel belongs to its first row.
    let work = 0;
    report.days.forEach((day, index) => {
      const previousPay = Math.round(work);
      work += calculateDayHours(day.f, day.t) * contractor.rate;
      const meals = event?.mealAllowanceEnabled ? calculateDayMealAllowance(day) : 0;
      const amount = Math.round(work) - previousPay + meals + (index === 0 ? travel : 0);
      const date = parseISO(day.d);
      if (isValid(date)) result.push({ date, amount, earned });
    });
  }
  return result;
}

export function groupCrewIncome(days: IncomeDay[], period: IncomePeriod) {
  const totals = new Map<string, number>();
  const pattern = period === 'month' ? 'yyyy-MM' : period === 'quarter' ? "yyyy-'Q'Q" : 'yyyy';
  for (const day of days) {
    if (!day.earned) continue;
    const key = format(day.date, pattern);
    totals.set(key, (totals.get(key) ?? 0) + day.amount);
  }
  return Array.from(totals, ([key, total]) => ({ key, total })).sort((a, b) => a.key.localeCompare(b.key));
}
