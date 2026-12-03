import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Contractor, Event, Timelog } from '../../../types';
import { ManagerReportFields } from './ManagerReportFields';

const event = { name: 'eSalon Praha', startDate: '2026-11-20', endDate: '2026-11-21', mealAllowanceEnabled: true } as Event;
const contractor = { name: 'Anna Křížová' } as Contractor;
const original: Timelog = {
  id: 1, eid: 1, status: 'pending_ch', km: 40, note: 'Původní poznámka výkazu.',
  days: [
    { d: '2026-11-20', f: '09:00', t: '17:00', type: 'provoz' },
    { d: '2026-11-21', f: '08:00', t: '15:00', type: 'instal', meals: ['obed'] },
    { d: '2026-11-21', f: '20:00', t: '22:30', type: 'deinstal', note: 'Návrat na demontáž.' },
  ],
};
function renderFields(report = original, onChange = vi.fn()) {
  function Controlled() {
    const [timelog, setTimelog] = useState(report);
    return <ManagerReportFields originalReport={original} timelog={timelog} contractor={contractor} event={event}
      onChange={updated => { onChange(updated); setTimelog(updated); }} />;
  }
  render(<Controlled />);
  return onChange;
}

describe('ManagerReportFields', () => {
  it('lists every shift with the correct date, preserves original times during edits and removes the hint when reverted', () => {
    const changed = renderFields();
    fireEvent.click(screen.getByRole('button', { name: 'Vybrat den' }));
    expect(screen.getByRole('heading', { name: 'Listopad 2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /So 21.*08:00–15:00.*20:00–22:30.*2 úseky/ }));
    expect(screen.getByText('Celkem 9,5 h')).toBeInTheDocument();
    const evening = within(screen.getByRole('group', { name: 'Úsek 2' }));
    expect(screen.queryByText(/Původní konec/)).toBeNull();
    expect(evening.getByRole('button', { name: 'Odebrat úsek 2' })).toBeDisabled();
    fireEvent.change(evening.getByLabelText('Do'), { target: { value: '23:00' } });
    expect(screen.getByText('Celkem 10 h')).toBeInTheDocument();
    expect(screen.getByText('Původní konec večerní práce 22:30')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Předchozí den' }));
    expect(screen.queryByText(/Původní konec/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Další den' }));
    fireEvent.change(within(screen.getByRole('group', { name: 'Úsek 2' })).getByLabelText('Do'), { target: { value: '22:30' } });
    expect(screen.queryByText(/Původní konec/)).toBeNull();
    expect(changed.mock.lastCall?.[0]).toEqual(original);
    fireEvent.change(screen.getByRole('combobox', { name: 'Fáze úseku 2' }), { target: { value: 'provoz' } });
    expect(screen.getByText('Původní fáze úseku 2 · Deinstal')).toBeInTheDocument();
  });

  it('adds independent segments and days without duplicating hours, and preserves the original day when a new segment is removed', () => {
    const changed = renderFields();
    fireEvent.click(screen.getByRole('button', { name: 'Přidat časový úsek' }));
    const segment = within(screen.getByRole('group', { name: 'Úsek 2' }));
    expect(segment.getByLabelText('Od')).toHaveValue('');
    fireEvent.change(segment.getByLabelText('Od'), { target: { value: '23:00' } });
    fireEvent.change(segment.getByLabelText('Do'), { target: { value: '02:00' } });
    fireEvent.change(segment.getByLabelText('Fáze úseku 2'), { target: { value: 'deinstal' } });
    expect(segment.getByText('3 h')).toBeInTheDocument();
    expect(screen.getByText('Celkem 11 h')).toBeInTheDocument();
    expect(screen.getByText('Původní rozsah práce 09:00–17:00')).toBeInTheDocument();
    fireEvent.click(segment.getByRole('button', { name: 'Odebrat úsek 2' }));
    expect(changed.mock.lastCall?.[0]).toEqual(original);
    expect(screen.queryByText(/Původní rozsah/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Vybrat den' }));
    fireEvent.click(screen.getByRole('button', { name: 'Přidat další den' }));
    fireEvent.change(screen.getByLabelText('Datum dalšího dne'), { target: { value: '2026-11-22' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vybrat datum' }));
    expect(screen.getByRole('heading', { name: 'Neděle' })).toBeInTheDocument();
    expect(changed.mock.lastCall?.[0].days.at(-1)).toMatchObject({ d: '2026-11-22', f: '', t: '' });
  });

  it('reads locked notes against their original time and edits meal allowances and daily travel while keeping legacy travel', () => {
    const changed = renderFields();
    fireEvent.click(screen.getByRole('button', { name: 'Další den' }));
    fireEvent.change(within(screen.getByRole('group', { name: 'Úsek 2' })).getByLabelText('Do'), { target: { value: '23:00' } });
    expect(screen.getByText('20:00–22:30 · Návrat na demontáž.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Jídlo v úseku 1'), { target: { value: 'obed,vecere' } });
    fireEvent.change(screen.getByLabelText('Typ auta'), { target: { value: 'personal' } });
    fireEvent.change(screen.getByLabelText('Ujeté kilometry'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Poznámka pro Crew'), { target: { value: 'Podle předávky.' } });
    expect(changed.mock.lastCall?.[0]).toMatchObject({ km: 40, travel: [{ date: '2026-11-21', vehicle: 'personal', km: 50 }], note: original.note, reviewNote: 'Podle předávky.',
      days: [original.days[0], { ...original.days[1], meal: 'obed', meals: ['obed', 'vecere'] }, { ...original.days[2], t: '23:00' }] });
    expect(screen.getByText(/5,60 Kč\/km/)).toBeVisible();
    expect(screen.getByText(/Dříve vykázané cestovné/)).toHaveTextContent('40 km');
  });
});
