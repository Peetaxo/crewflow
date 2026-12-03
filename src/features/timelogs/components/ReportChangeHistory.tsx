import { ArrowRight, ChevronDown } from 'lucide-react';
import type { Timelog, TimelogChangeSnapshot } from '../../../types';
import { correctionDayChanges, correctionTravelChanges, displayTimelogKm } from '../services/timelog-change-summary';
import { reportDayLabel } from './timelog-summary-format';

type Values = TimelogChangeSnapshot['before'];
type HistoryRow = { date: string; label: string; before: string; after: string };

function historyRows(before: Values, after: Values, showNote: boolean): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const day of correctionDayChanges(before, after)) {
    const date = reportDayLabel(day.date);
    for (const segment of day.segments) {
      for (const row of segment.rows) {
        if (!showNote && row.label === 'Poznámka') continue;
        const range = /^(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})$/;
        const from = range.exec(row.before);
        const to = range.exec(row.after);
        if (row.label === 'Čas' && from && to) {
          if (from[1] !== to[1]) rows.push({ date, label: 'Začátek', before: from[1], after: to[1] });
          if (from[2] !== to[2]) rows.push({ date, label: 'Konec', before: from[2], after: to[2] });
        } else {
          rows.push({ date, label: row.label, before: row.before, after: row.after });
        }
      }
    }
  }
  for (const { date, trips } of correctionTravelChanges(before, after)) {
    for (const trip of trips) {
      rows.push(...trip.filter(row => row.before !== row.after).map(row => ({ ...row, date: reportDayLabel(date) })));
    }
  }
  if (before.km !== after.km) rows.push({ date: 'Výkaz', label: 'Dříve vykázané cestovné', before: displayTimelogKm(before.km), after: displayTimelogKm(after.km) });
  if (showNote && before.note.trim() !== after.note.trim()) rows.push({ date: 'Výkaz', label: 'Poznámka', before: before.note || '—', after: after.note || '—' });
  return rows;
}

export function ReportChangeHistory({ report, showNote }: { report: Timelog; showNote: boolean }) {
  const snapshot = report.crewConfirmationSnapshot;
  // Older records have only the original values. Once a proposal leaves confirmation,
  // the current report can include subsequent crew edits and is no longer its saved outcome.
  const legacyProposal = !snapshot?.revisions && snapshot && report.status === 'pending_crew_confirmation';
  const revisions = snapshot?.revisions ?? (legacyProposal ? [{ before: snapshot.before, after: report }] : []);
  const rows = revisions.flatMap(revision => historyRows(revision.before, revision.after, showNote));
  return <details className="report-history">
    <summary>Historie úprav<ChevronDown size={16} aria-hidden="true" /></summary>
    {legacyProposal && rows.length > 0 && <p className="report-no-changes">Původní výkaz a aktuální návrh</p>}
    {rows.length ? <ul>{rows.map((row, i) => <li key={i}>
      <span>{row.date}</span><span>{row.label}</span><b>{row.before}</b><ArrowRight size={12} aria-label="změněno na" /><b>{row.after}</b>
    </li>)}</ul> : <p className="report-no-changes">Žádné zaznamenané úpravy.</p>}
  </details>;
}
