import { format, isValid, parseISO } from 'date-fns';
import type { Event, Timelog } from '../../../types';
import { formatShortDate, normalizeMealSelection } from '../../../utils';

const wholeKoruna = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const withHalere = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function displayTimelogMoney(amount: number) {
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  return (Number.isInteger(rounded) ? wholeKoruna : withHalere).format(rounded);
}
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

const rowDate = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });

export function reportDayLabel(date: string) {
  const value = new Date(date);
  if (!Number.isFinite(+value)) return '—';
  const label = rowDate.format(value);
  return label.charAt(0).toLocaleUpperCase('cs-CZ') + label.slice(1);
}

export function usesBasicReview(report: Timelog, event: Event) {
  return !report.crewDisputedAt && !report.crewConfirmationSnapshot
    && !(event.mealAllowanceEnabled && report.days.some(day => normalizeMealSelection(day).length > 0));
}
