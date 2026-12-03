import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Contractor, Event, Timelog } from '../../../types';
import { ManagerReportFields } from './ManagerReportFields';

const event: Event = { id: 1, name: 'Instalace', city: 'Praha', needed: 2, filled: 1, status: 'upcoming', client: 'NEXTLEVEL', job: 'J01', startDate: '2026-07-13', endDate: '2026-07-15',
  scheduleVersion: 2, showDayTypes: true, freeDays: ['2026-07-14'], mealAllowanceEnabled: true,
  dayTypes: { '2026-07-13': 'instal', '2026-07-15': 'deinstal' } };
const initial = { id: 1, status: 'draft', eid: 1, km: 0, note: '', days: [] } as Timelog;
const person = { name: 'Petr' } as Contractor;

it('opens an editable first interval without recording planned work, skipping free days and preserving notes across dates', () => {
  const changed = vi.fn();
  function CrewFields() {
    const [report, setReport] = useState(initial);
    return <ManagerReportFields crew timelog={report} event={event} contractor={person} onChange={next => { changed(next); setReport(next); }} />;
  }
  render(<CrewFields />);
  expect(screen.getByLabelText('Od')).toHaveValue('');
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Další den'));
  expect(screen.getByLabelText('Fáze úseku 1')).toHaveValue('deinstal');
  fireEvent.change(screen.getByLabelText('Od'), { target: { value: '19:00' } });
  fireEvent.change(screen.getByLabelText('Do'), { target: { value: '02:00' } });
  fireEvent.click(screen.getByText('Přidat časový úsek'));
  fireEvent.change(screen.getByLabelText('Poznámka ke dni'), { target: { value: 'Noční převoz' } });
  fireEvent.change(screen.getByLabelText('Jídlo v úseku 1'), { target: { value: 'vecere' } });
  expect(screen.queryByLabelText('Cestovné celkem (km)')).toBeNull();
  fireEvent.click(screen.getByLabelText('Předchozí den'));
  expect(screen.getByLabelText('Poznámka ke dni')).toHaveValue('');
  fireEvent.click(screen.getByLabelText('Další den'));
  expect(screen.getByLabelText('Poznámka ke dni')).toHaveValue('Noční převoz');
  expect(changed.mock.lastCall?.[0]).toMatchObject({ km: 0, days: [
    { d: '2026-07-15', f: '19:00', t: '02:00', note: 'Noční převoz', meals: ['vecere'] },
    { d: '2026-07-15', f: '', t: '', note: '' },
  ] });
});

it('shows a single day directly without previous/next or day selector and accepts edits to the first interval', () => {
  const changed = vi.fn();
  render(<ManagerReportFields crew timelog={initial} event={{ ...event, endDate: event.startDate }} contractor={person} onChange={changed} />);
  expect(screen.queryByRole('button', { name: 'Vybrat den' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Od'), { target: { value: '07:30' } });
  expect(changed.mock.lastCall?.[0].days).toEqual([expect.objectContaining({ f: '07:30', t: '', d: event.startDate, type: 'instal' })]);
});

it('adds the next visible interval even when the first planned interval is still empty', () => {
  const changed = vi.fn();
  render(<ManagerReportFields crew timelog={initial} event={event} contractor={person} onChange={changed} />);
  fireEvent.click(screen.getByText('Přidat časový úsek'));
  const { days } = changed.mock.lastCall![0] as Timelog;
  expect(days).toHaveLength(2);
  expect(days[0].id).not.toBe(days[1].id);
  expect(days.map(day => [day.f, day.t])).toEqual([['', ''], ['', '']]);
});

it('shows the original time only on the changed day of a report awaiting crew confirmation', () => {
  const unchanged = { d: '2026-07-13', f: '08:00', t: '16:00', type: 'instal' as const };
  const morning = { ...unchanged, d: '2026-07-15' };
  const evening = { ...morning, f: '18:00', t: '21:30' };
  const report: Timelog = { ...initial, status: 'pending_crew_confirmation',
    days: [unchanged, morning, { ...evening, t: '22:00' }],
    crewConfirmationSnapshot: { changedAt: '2026-07-16T08:00:00Z', before: { days: [unchanged, morning, evening], note: '', km: 0 } } };
  const view = render(<ManagerReportFields crew event={event} timelog={report} contractor={person} onChange={vi.fn()} />);
  expect(screen.queryByText(/Původní konec/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Další den'));
  expect(screen.getByText('Původní konec večerní práce 21:30')).toBeVisible();
  expect(screen.getAllByLabelText('Do')[1]).toHaveValue('22:00');

  view.rerender(<ManagerReportFields crew event={event} timelog={{ ...report, status: 'rejected', reviewNote: 'Zkontroluj vykázané hodiny.' }}
    contractor={person} onChange={vi.fn()} />);
  expect(screen.queryByText(/Původní konec/)).toBeNull();
});

it('retains existing interval notes and keeps day notes with the date when deleting an interval', () => {
  const d = event.startDate;
  const report: Timelog = { ...initial, days: [
    { d, f: '08:00', t: '10:00', type: 'instal', note: 'První poznámka' },
    { d, f: '14:00', t: '17:00', type: 'provoz', note: 'Druhá poznámka' },
  ] };
  const changed = vi.fn();
  function Editor() {
    const [current, setCurrent] = useState(report);
    return <ManagerReportFields crew timelog={current} event={event} contractor={person}
      onChange={next => { changed(next); setCurrent(next); }} />;
  }
  render(<Editor />);
  expect(screen.getByLabelText('Poznámka ke dni · 08:00–10:00')).toHaveValue('První poznámka');
  expect(screen.getByLabelText('Poznámka ke dni · 14:00–17:00')).toHaveValue('Druhá poznámka');
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Odebrat úsek 1' }));
  expect(screen.getByLabelText('Poznámka ke dni')).toHaveValue('První poznámka\nDruhá poznámka');
  expect(changed.mock.lastCall?.[0].days).toEqual([{ ...report.days[1], note: 'První poznámka\nDruhá poznámka' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Odebrat úsek 1' }));
  expect(changed.mock.lastCall?.[0].days[0]).toMatchObject({ d, f: '', t: '', note: 'První poznámka\nDruhá poznámka' });
});

it('records each vehicle for the selected date and keeps incomplete entries out of the report', () => {
  const changed = vi.fn();
  function Editor() {
    const [report, setReport] = useState(initial);
    return <ManagerReportFields crew timelog={report} event={event} contractor={person}
      onChange={next => { changed(next); setReport(next); }} />;
  }
  render(<Editor />);
  fireEvent.change(screen.getByLabelText('Ujeté kilometry'), { target: { value: '60,5' } });
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Další den'));
  expect(screen.getByLabelText('Ujeté kilometry')).toHaveValue('');
  fireEvent.click(screen.getByLabelText('Předchozí den'));
  expect(screen.getByLabelText('Ujeté kilometry')).toHaveValue('60,5');
  fireEvent.change(screen.getByRole('combobox', { name: 'Typ auta' }), { target: { value: 'company' } });
  fireEvent.click(screen.getByRole('button', { name: 'Přidat jízdu' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Typ auta 2' }), { target: { value: 'personal' } });
  fireEvent.change(screen.getByLabelText('Ujeté kilometry 2'), { target: { value: '12' } });
  expect(changed.mock.lastCall?.[0]).toMatchObject({ km: 0, days: [], travel: [
    { date: '2026-07-13', vehicle: 'company', km: 60.5 },
    { date: '2026-07-13', vehicle: 'personal', km: 12 },
  ] });
  fireEvent.click(screen.getByLabelText('Další den'));
  expect(screen.getByRole('combobox', { name: 'Typ auta' })).toHaveValue('');
  fireEvent.click(screen.getByLabelText('Předchozí den'));
  expect(screen.getByLabelText('Ujeté kilometry')).toHaveValue('60,5');
  fireEvent.click(screen.getByRole('button', { name: 'Odebrat jízdu 2' }));
  expect(changed.mock.lastCall?.[0].travel).toEqual([{ date: '2026-07-13', vehicle: 'company', km: 60.5 }]);
});
