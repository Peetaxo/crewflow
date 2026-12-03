import { describe, expect, it } from 'vitest';
import type { TimelogTravelEntry } from '../../../types';
import { calculateTimelogTravel, parseTimelogTravel } from './timelog-travel';

const date = '2026-11-16';
const company = (km: number, day = date): TimelogTravelEntry => ({ date: day, vehicle: 'company', km });
const personal = (km: number, day = date): TimelogTravelEntry => ({ date: day, vehicle: 'personal', km });

describe('daily travel compensation', () => {
  it.each([[99.99, 0], [100, 100], [120, 120]])('pays every company kilometre once %s km reaches 100', (distance, expected) => {
    expect(calculateTimelogTravel({ km: 0, travel: [company(distance)] }).companyAmount).toBe(expected);
  });

  it('prices a report by vehicle and recomputes eligibility when CH changes a ride', () => {
    const before = calculateTimelogTravel({
      km: 0, travel: [company(60), company(50, '2026-11-17'), personal(40, '2026-11-18')],
    });
    const after = calculateTimelogTravel({
      km: 0, travel: [company(60), personal(70, '2026-11-17'), personal(40, '2026-11-18')],
    });
    expect(before).toMatchObject({ companyKm: 110, companyAmount: 110, personalAmount: 280, totalAmount: 390 });
    expect(after).toMatchObject({ companyKm: 60, companyAmount: 0, personalAmount: 770, totalAmount: 770 });
    expect(after.totalAmount - before.totalAmount).toBe(380);
  });

  it('preserves aggregate mileage stored before daily travel and rounds currency once', () => {
    expect(calculateTimelogTravel({ km: 12.35 })).toMatchObject({ legacyAmount: 69.16, totalAmount: 69.16 });
    expect(calculateTimelogTravel({ km: 12.35, travel: [company(99.99), personal(0.01)] }).totalAmount).toBe(69.23);
  });

  it('validates completed trips and allows one of each vehicle per date', () => {
    expect(parseTimelogTravel([personal(6), company(100)])).toEqual([company(100), personal(6)]);
    expect(() => parseTimelogTravel([company(50), company(30)])).toThrow();
    expect(() => parseTimelogTravel([personal(1.001)])).toThrow();
    expect(() => parseTimelogTravel([company(50, '2026-02-31')])).toThrow();
  });
});
