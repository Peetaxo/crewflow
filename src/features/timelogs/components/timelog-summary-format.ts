import type { Timelog } from '../../../types';
import { formatShortDate } from '../../../utils';

const moneyFormatter = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
export const displayTimelogMoney = (amount: number) => moneyFormatter.format(amount);
export const displayTimelogHours = (hours: number) => `${hours.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} h`;

export function timelogPeriod(timelog: Timelog) {
  const dates = [...new Set(timelog.days.map((day) => day.d).filter(Boolean))].sort();
  if (!dates.length) return 'Termín není vyplněný';
  const last = dates[dates.length - 1];
  const range = dates.length === 1 ? formatShortDate(last) : `${formatShortDate(dates[0])} – ${formatShortDate(last)}`;
  return `${range} ${last.slice(0, 4)}`;
}

const monthDate = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const yearDate = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });

export function approvalPeriod(startDate: string, endDate: string, year: boolean) {
  const from = new Date(startDate);
  const to = new Date(endDate);
  if (!Number.isFinite(from.valueOf())) return 'Termín není vyplněný';
  const fmt = year ? yearDate : monthDate;
  if (!Number.isFinite(to.valueOf()) || startDate === endDate) return fmt.format(from);
  if (from.getUTCFullYear() !== to.getUTCFullYear()) return `${yearDate.format(from)} – ${yearDate.format(to)}`;
  if (from.getUTCMonth() === to.getUTCMonth()) return `${from.getUTCDate()}.–${fmt.format(to)}`;
  return `${monthDate.format(from)} – ${fmt.format(to)}`;
}
