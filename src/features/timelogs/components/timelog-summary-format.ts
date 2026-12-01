import { format, isValid, parseISO } from 'date-fns';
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

export function crewTimelogPeriod(reports: Timelog[]) {
  const dates = reports.flatMap(report => report.days.map(day => parseISO(day.d)))
    .filter(isValid)
    .sort((a, b) => a.getTime() - b.getTime());
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return 'Termín není vyplněný';
  if (first.getTime() === last.getTime()) return format(first, 'd. M.');
  if (first.getFullYear() !== last.getFullYear()) return `${format(first, 'd. M. yyyy')}–${format(last, 'd. M. yyyy')}`;
  if (first.getMonth() === last.getMonth()) return `${format(first, 'd.')}–${format(last, 'd. M.')}`;
  return `${format(first, 'd. M.')}–${format(last, 'd. M.')}`;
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
