import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event, Timelog, TimelogDay } from '../../../types';
import { useCrewOverviewSchedule } from './useCrewOverviewSchedule';

const readDetail = vi.hoisted(() => vi.fn());
vi.mock('../../events/queries/useEventListDetails', () => ({ useEventListDetails: () => readDetail }));
const event = (changes: Partial<Event> = {}): Event => ({
  id: 1, supabaseId: 'event-1', startDate: '2026-04-04', endDate: '2026-04-04', startTime: '09:00', endTime: '17:00',
  scheduleVersion: 2, name: 'Festival', city: 'Praha', job: 'FES', client: '', needed: 2, filled: 1, status: 'full', ...changes,
});
const day = (d: string, type: TimelogDay['type'] = 'provoz'): TimelogDay => ({ d, type, f: '01:00', t: '03:30' });
const draft = (days: TimelogDay[], changes: Partial<Timelog> = {}): Timelog => ({ id: 1, eid: 1, contractorProfileId: 'me',
  days, km: 0, note: '', status: 'draft', ...changes });
const mine = { crewAssignments: [{ contractorProfileId: 'me' }], hasExplicitRoster: true };
const calculate = (events: Event[], reports: Timelog[] = [], clock = '2026-04-04T10:00', profileId: string | null = 'me') =>
  renderHook(() => useCrewOverviewSchedule(events, reports, profileId, new Date(clock))).result.current;

beforeEach(() => readDetail.mockReset().mockReturnValue(mine));

describe('crew overview schedule', () => {
  it('uses the official one-day clock after evidence was edited and deduplicates manual rows', () => {
    const result = calculate([event()], [draft([day('2026-04-04'), day('2026-04-04'), day('2026-04-05')])]);
    expect(result.shifts).toHaveLength(1);
    expect(result.shifts[0]).toMatchObject({ date: '2026-04-04', time: '09:00–17:00', duration: '8 hodin' });
    expect(result.missing).toEqual([]);
  });

  it('limits the official slots to assigned dates and phases, keeping both shifts of the same phase', () => {
    const festival = event({ startDate: '2026-04-03', endDate: '2026-04-06', showDayTypes: true, freeDays: ['2026-04-06'],
      phaseSchedules: {
        instal: [{ id: 'build', dates: ['2026-04-05'], from: '06:00', to: '08:00' }],
        provoz: [{ id: 'late', dates: ['2026-04-03', '2026-04-05', '2026-04-06'], from: '16:00', to: '19:30' },
          { id: 'early', dates: ['2026-04-05'], from: '09:00', to: '15:00' }],
      } });
    const result = calculate([festival], [draft([day('2026-04-05'), day('2026-04-05'), day('2026-04-06'), day('2026-04-09')])]);
    expect(result.shifts.map(s => [s.date, s.time, s.duration])).toEqual([
      ['2026-04-05', '09:00–15:00', '6 hodin'], ['2026-04-05', '16:00–19:30', '3,5 h'],
    ]);
    expect(result.missing).toEqual([]);
  });

  it('keeps ongoing overnight shifts until the planned end and groups overdue days once per event', () => {
    const night = event({ startDate: '2026-04-01', endDate: '2026-04-04', showDayTypes: true, freeDays: ['2026-04-04'],
      phaseSchedules: { provoz: [{ id: 'night', dates: ['2026-04-01', '2026-04-02', '2026-04-03'], from: '22:30', to: '04:00' }] } });
    const report = draft([day('2026-04-02'), day('2026-04-03')]);
    const earlier = event({ id: 2, supabaseId: 'event-2', startDate: '2026-03-29', endDate: '2026-03-29' });
    const during = calculate([night, earlier], [report], '2026-04-04T03:59');
    expect(during.shifts.map(s => s.date)).toEqual(['2026-04-03']);
    expect(during.missing.map(row => row.date)).toEqual(['2026-03-29', '2026-04-02']);
    expect(during.missing[0].report).toBeUndefined();
    const ended = calculate([night], [report], '2026-04-04T04:00');
    expect(ended.shifts).toEqual([]);
    expect(ended.missing).toHaveLength(1);
    expect(ended.missing[0]).toMatchObject({ dates: ['2026-04-02', '2026-04-03'], report });
  });

  it('does not borrow ordinary multi-day event boundaries or clocks from a draft', () => {
    const result = calculate([event({ startDate: '2026-04-02', endDate: '2026-04-05' })], [draft([day('2026-04-04')])]);
    expect(result.shifts.map(s => [s.date, s.time])).toEqual([
      ['2026-04-04', 'Čas zatím neurčen'], ['2026-04-05', 'Čas zatím neurčen'],
    ]);
    expect(result.missing[0].dates).toEqual(['2026-04-02', '2026-04-03']);
  });

  it('excludes a submitted report from missing hours while keeping its personal officially scheduled shifts', () => {
    const result = calculate([event({ endDate: '2026-04-06' })], [draft([day('2026-04-04'), day('2026-04-06')], { status: 'pending_ch' })], '2026-04-05T12:00');
    expect(result.shifts.map(s => s.date)).toEqual(['2026-04-05', '2026-04-06']);
    expect(result.missing).toEqual([]);
  });

  it('keeps legacy event boundaries and historical draft membership only when no explicit roster is available', () => {
    const legacy = event({ scheduleVersion: undefined, startDate: '2026-04-01', endDate: '2026-04-06' });
    const report = draft([day('2026-04-10')]);
    readDetail.mockReturnValue({ crewAssignments: [], hasExplicitRoster: false });
    expect(calculate([legacy], [report]).shifts[0]).toMatchObject({ date: '2026-04-01', time: '09:00–17:00', duration: null });
    readDetail.mockReturnValue({ crewAssignments: [{ contractorProfileId: 'other' }], hasExplicitRoster: true });
    expect(calculate([legacy], [report])).toEqual({ shifts: [], missing: [] });
  });

  it('matches date-specific personal Grason confirmations before editable report scope', () => {
    readDetail.mockReturnValue({ ...mine, grasonConfirmations: [
      { profileId: 'me', phase: 'provoz', shiftDate: '2026-04-06' }, { profileId: 'other', phase: 'provoz', shiftDate: '2026-04-05' },
    ] });
    const result = calculate([event({ endDate: '2026-04-06' })], [draft([day('2026-04-04'), day('2026-04-05')])]);
    expect(result.shifts.map(s => s.date)).toEqual(['2026-04-06']);
  });

  it('ignores a pending application and honors an approved one without borrowing the proposed clock', () => {
    const application = { contractorProfileId: 'me', eventSupabaseId: 'event-1', plannedFrom: '05:00', plannedTo: '11:00' };
    readDetail.mockReturnValue({ crewAssignments: [], hasExplicitRoster: false, applications: [{ ...application, status: 'pending' }] });
    expect(calculate([event()]).shifts).toEqual([]);
    readDetail.mockReturnValue({ crewAssignments: [], hasExplicitRoster: false, applications: [{ ...application, status: 'approved' }] });
    expect(calculate([event()]).shifts[0].time).toBe('09:00–17:00');
  });

  it('orders same-day missing shifts by official numeric clock, including unpadded historical clocks', () => {
    const early = event({ id: 2, supabaseId: 'event-2', startTime: '8:00', endTime: '10:00' });
    expect(calculate([event(), early], [], '2026-04-04T17:00').missing.map(item => item.event.id)).toEqual([2, 1]);
  });

  it('keeps UUID mismatches and foreign or ambiguous draft identities out of historical assignments', () => {
    const events = [event(), event({ supabaseId: 'event-2' })];
    readDetail.mockReturnValue({ crewAssignments: [], hasExplicitRoster: false });
    const rows = [draft([day('2026-04-04')]), draft([day('2026-04-04')], { eventSupabaseId: 'gone' }),
      draft([day('2026-04-04')], { contractorProfileId: 'other' })];
    expect(calculate(events, rows).shifts).toEqual([]);
    expect(calculate(events, [...rows, draft([day('2026-04-04')], { eventSupabaseId: 'event-2' })]).shifts.map(s => s.event.supabaseId)).toEqual(['event-2']);
    expect(calculate(events, rows, '2026-04-04T10:00', null)).toEqual({ shifts: [], missing: [] });
  });
});
