import { format, isValid, parseISO } from 'date-fns';
import { z } from 'zod';
import { KM_RATE } from '../../../data';
import type { TimelogTravelEntry } from '../../../types';

export const COMPANY_TRAVEL_MINIMUM_KM = 100;
export const COMPANY_TRAVEL_RATE = 1;
export const PERSONAL_TRAVEL_RATE = 7;

const entrySchema = z.object({
  date: z.string().refine(value => {
    const parsed = parseISO(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parsed) && format(parsed, 'yyyy-MM-dd') === value;
  }),
  vehicle: z.enum(['company', 'personal']),
  km: z.number().finite().positive().max(99999999.99).refine(value => Number(value.toFixed(2)) === value),
}).strict().transform(({ date, vehicle, km }): TimelogTravelEntry => ({ date, vehicle, km }));

export const timelogTravelSchema = z.array(entrySchema).max(1000).refine(entries =>
  new Set(entries.map(entry => `${entry.date}:${entry.vehicle}`)).size === entries.length,
);

export function sortTimelogTravel(entries: readonly TimelogTravelEntry[]) {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.vehicle.localeCompare(b.vehicle));
}

export function sameTimelogTravel(a?: readonly TimelogTravelEntry[], b?: readonly TimelogTravelEntry[]) {
  const left = sortTimelogTravel(a ?? []);
  const right = sortTimelogTravel(b ?? []);
  return left.length === right.length && left.every((entry, i) => entry.date === right[i].date
    && entry.vehicle === right[i].vehicle && entry.km === right[i].km);
}

export function timelogTravelFitsStorage(legacyKm: number, entries: readonly TimelogTravelEntry[]) {
  return Math.round(legacyKm * 100) + entries.reduce((sum, entry) => sum + Math.round(entry.km * 100), 0) <= 9_999_999_999;
}

export function parseTimelogTravel(value: unknown, legacyKm = 0): TimelogTravelEntry[] | undefined {
  if (value == null) return undefined;
  const parsed = timelogTravelSchema.safeParse(value);
  if (!parsed.success || !timelogTravelFitsStorage(legacyKm, parsed.data)) throw new Error('Zkontrolujte typ auta a kilometry zadané v jednotlivých dnech.');
  return sortTimelogTravel(parsed.data);
}

type TravelReport = { km: number; travel?: readonly TimelogTravelEntry[] };

export function calculateTimelogTravel({ km, travel = [] }: TravelReport) {
  let companyHundredths = 0;
  let personalHundredths = 0;
  for (const entry of travel) {
    const distance = Math.round(entry.km * 100);
    if (entry.vehicle === 'company') companyHundredths += distance;
    else personalHundredths += distance;
  }
  const companyKm = companyHundredths / 100;
  const personalKm = personalHundredths / 100;
  const legacyHundredths = Math.round(km * 100);
  const companyCents = companyKm >= COMPANY_TRAVEL_MINIMUM_KM ? companyHundredths * COMPANY_TRAVEL_RATE : 0;
  const personalCents = personalHundredths * PERSONAL_TRAVEL_RATE;
  const legacyCents = Math.round(legacyHundredths * KM_RATE);
  return {
    companyKm,
    personalKm,
    legacyKm: km,
    totalKm: (companyHundredths + personalHundredths + legacyHundredths) / 100,
    companyAmount: companyCents / 100,
    personalAmount: personalCents / 100,
    legacyAmount: legacyCents / 100,
    totalAmount: (companyCents + personalCents + legacyCents) / 100,
  };
}

export const timelogTravelAmount = (report: TravelReport) => calculateTimelogTravel(report).totalAmount;
