import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Event, Timelog, TimelogDay } from '../../../types';
import { CorrectionPreview, CrewReportNotice, TimelogCorrectionNotice } from './TimelogCorrectionNotice';

const day = (date: string, from: string, to: string, phase: TimelogDay['type']): TimelogDay =>
  ({ d: '2026-11-' + date, f: from, t: to, type: phase });
const original: Timelog = { id: 1, eid: 1, note: '', km: 0, status: 'pending_ch', days: [
  day('16', '08:00', '16:00', 'instal'), day('17', '09:00', '17:00', 'provoz'),
  { ...day('18', '08:00', '20:00', 'deinstal'), meals: ['obed'] },
] };
const proposal: Timelog = { ...original, status: 'pending_crew_confirmation', days: [
  { ...original.days[0], t: '16:30', meal: 'obed' }, { ...original.days[1], t: '16:45' },
  { ...original.days[2], meals: ['obed', 'vecere'] },
], crewConfirmationSnapshot: { before: original, changedAt: '2026-11-20T14:00:00Z' } };
const event = { mealAllowanceEnabled: true } as Event;

describe('correction detail', () => {
  it('attributes the latest reason using its own stage, independently of older approvals', () => {
    const report: Timelog = { ...original, status: 'rejected', reviewNote: 'Upřesni konec',
      approvals: [{ status: 'returned', supersededAt: null, note: 'Upřesni konec' } as NonNullable<Timelog['approvals']>[0]] };
    const view = render(<CrewReportNotice report={report} />);
    expect(screen.getByText('Důvod vrácení')).toBeVisible();
    view.rerender(<CrewReportNotice report={{ ...report, returnedByRole: 'crewhead' }} />);
    expect(screen.getByText('Důvod od CH')).toBeVisible();
    view.rerender(<CrewReportNotice report={{ ...report, returnedByRole: 'coo', approvals: [] }} />);
    expect(screen.getByText('Důvod od COO')).toBeVisible();
  });

  it('uses the real time, meals and pay in each changed day', () => {
    render(<CorrectionPreview after={proposal} event={event} rate={250} />);
    const monday = within(screen.getByRole('region', { name: 'Pondělí 16. 11.' }));
    expect(monday.getByRole('cell', { name: '08:00–16:30' })).toBeVisible();
    expect(monday.getByRole('cell', { name: 'Oběd' })).toBeVisible();
    const wednesday = within(screen.getByRole('region', { name: 'Středa 18. 11.' }));
    expect(wednesday.getByText('Oběd + večeře')).toBeVisible();
    expect(screen.getByText('+562,50 Kč')).toBeVisible();
    expect(screen.getByText('+62,50 Kč')).toBeVisible();
    expect(screen.getByText('Stravné · +1 oběd a +1 večeře')).toBeVisible();
    expect(screen.getByText('+500 Kč')).toBeVisible();
  });

  it('shows a restored time in both columns and prices the revision against the original', () => {
    const revised = { ...proposal, days: [proposal.days[0], original.days[1], proposal.days[2]],
      crewConfirmationSnapshot: { ...proposal.crewConfirmationSnapshot!, previousProposal: proposal } };
    render(<CorrectionPreview after={revised} event={event} rate={250} />);
    expect(screen.getByText('Proti původnímu výkazu')).toBeVisible();
    expect(screen.getByText('+625 Kč')).toBeVisible();
    const tuesday = within(screen.getByRole('region', { name: 'Úterý 17. 11.' }));
    expect(tuesday.getAllByRole('cell', { name: '09:00–17:00' })).toHaveLength(2);
    expect(tuesday.queryByText('09:00–16:45')).toBeNull();
  });

  it('compares multiple same-day sections independently even when legacy rows have no IDs and change order', () => {
    const morning = day('16', '07:00', '11:00', 'instal');
    const evening = day('16', '20:00', '02:00', 'deinstal');
    const before = { ...original, days: [morning, evening] };
    const after = { ...before, days: [{ ...evening, t: '02:30', meal: 'vecere' as const }, { ...morning, t: '10:30' }] };
    render(<CorrectionPreview before={before} after={after} event={event} rate={250} />);
    const dayCard = within(screen.getByRole('region', { name: 'Pondělí 16. 11.' }));
    expect(dayCard.getAllByRole('table')).toHaveLength(2);
    expect(dayCard.getByRole('row', { name: 'Čas 20:00–02:00 20:00–02:30' })).toBeVisible();
    expect(dayCard.getByRole('row', { name: 'Čas 07:00–11:00 07:00–10:30' })).toBeVisible();
    expect(screen.getByText('+250 Kč', { selector: 'b' })).toBeVisible();
  });

  it('pairs a later edited legacy section correctly when an earlier section of the same phase was removed', () => {
    const morning = day('16', '07:00', '11:00', 'provoz');
    const evening = day('16', '18:00', '22:30', 'provoz');
    const before = { ...original, days: [morning, evening] };
    const after = { ...before, days: [{ ...evening, t: '23:00' }] };
    render(<CorrectionPreview before={before} after={after} event={event} rate={250} />);
    expect(screen.getByRole('row', { name: 'Čas 18:00–22:30 18:00–23:00' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Čas 07:00–11:00 —' })).toBeVisible();
  });

  it('separates the reviewer reason from the disagreement and hides private notes for a restricted reader', () => {
    const changed = { ...proposal, note: 'Interní poznámka', reviewNote: 'Změna předávky.\nCrew: Konec byl v 17:00.',
      crewDisputedAt: '2026-11-20T15:00:00Z' };
    render(<TimelogCorrectionNotice report={changed} showNote={false} />);
    expect(screen.getByText('Konec byl v 17:00.')).toBeVisible();
    expect(screen.getByText('Změna předávky.')).toBeVisible();
    expect(screen.queryByText('Interní poznámka')).toBeNull();
  });
});

it('shows vehicle and distance changes, the full report amount, and the loss of the company bonus', () => {
  const before: Timelog = { ...original, days: original.days.map(day => ({ ...day, t: day.d === '2026-11-17' ? '17:00' : '16:00', meals: [] })), travel: [
    { date: '2026-11-16', vehicle: 'company', km: 60 },
    { date: '2026-11-17', vehicle: 'company', km: 50 },
    { date: '2026-11-18', vehicle: 'personal', km: 40 },
  ] };
  const after: Timelog = { ...before, travel: [before.travel![0], { date: '2026-11-17', vehicle: 'personal', km: 70 }, before.travel![2]] };
  render(<CorrectionPreview before={before} after={after} event={event} rate={250} />);
  const financial = within(screen.getByRole('region', { name: 'Finanční dopad úprav' }));
  expect(financial.getByText('6 390 Kč', { normalizer: value => value.replace(/\s/g, ' ') })).toBeVisible();
  expect(financial.getByText('6 770 Kč', { normalizer: value => value.replace(/\s/g, ' ') })).toBeVisible();
  expect(financial.getByText('−110 Kč')).toBeVisible();
  expect(financial.getByText('+490 Kč')).toBeVisible();
  const tuesday = within(screen.getByRole('region', { name: 'Cestovné · Úterý 17. 11.' }));
  expect(tuesday.getByRole('row', { name: 'Typ auta Firemní auto Vlastní auto' })).toBeVisible();
  expect(tuesday.getByRole('row', { name: 'Kilometry 50 km 70 km' })).toBeVisible();
  expect(screen.getByText('Bonus za řízení platí od 100 km firemním autem za akci.')).toBeVisible();
});
