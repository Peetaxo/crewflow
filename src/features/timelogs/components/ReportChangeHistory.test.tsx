import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Timelog, TimelogChangeSnapshot } from '../../../types';
import { displayTimelogMoney } from './timelog-summary-format';
import { ReportChangeHistory } from './ReportChangeHistory';

const original: TimelogChangeSnapshot['before'] = {
  days: [{ d: '2026-11-16', f: '08:00', t: '16:00', type: 'instal' }], km: 0, note: 'Interní poznámka',
};
const proposed = { ...original, days: [{ ...original.days[0], t: '16:30' }], note: 'Změněná poznámka' };
const corrected = { ...proposed, days: [{ ...proposed.days[0], t: '16:15' }] };
const report: Timelog = { id: 12, eid: 4, ...corrected, status: 'pending_ch',
  crewConfirmationSnapshot: { before: original, changedAt: '2026-11-21T11:00:00Z',
    revisions: [{ before: original, after: proposed }, { before: proposed, after: corrected }] } };

describe('ReportChangeHistory', () => {
  it('preserves intermediate changes in order and excludes notes from a restricted review', () => {
    render(<ReportChangeHistory report={report} showNote={false} />);
    const toggle = screen.getByText('Historie úprav');
    expect(toggle.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(toggle);
    expect(toggle.closest('details')).toHaveAttribute('open');
    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Po 16. 11.Konec16:0016:30');
    expect(rows[1]).toHaveTextContent('Po 16. 11.Konec16:3016:15');
    expect(screen.queryByText(original.note)).toBeNull();
    expect(screen.queryByText(proposed.note)).toBeNull();
  });

  it.each(['rejected', 'pending_ch', 'pending_coo'] as const)('does not infer an old correction from a potentially resubmitted %s report', status => {
    render(<ReportChangeHistory report={{ ...report, status, crewConfirmationSnapshot: {
      before: original, changedAt: '2026-11-21T11:00:00Z',
    } }} showNote />);
    fireEvent.click(screen.getByText('Historie úprav'));
    expect(screen.getByText('Žádné zaznamenané úpravy.')).toBeVisible();
  });
});

it('retains the fractional koruny in work and travel charges', () => {
  expect(displayTimelogMoney(24.25 * 250)).toMatch(/6\s062,50\sKč/);
  expect(displayTimelogMoney(3 * 5.60)).toContain('16,80');
  expect(displayTimelogMoney(4000)).not.toContain(',00');
});
