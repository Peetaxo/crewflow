import type { Timelog } from '../../../types';
import { buildTimelogChangeSummary } from '../services/timelog-change-summary';

export function TimelogCorrectionNotice({ report }: { report: Timelog }) {
  if (!report.crewDisputedAt) return null;
  const note = report.reviewNote ?? '';
  const marker = /(?:^|\n)Crew: /.exec(note);
  const reason = marker ? note.slice(0, marker.index) : '';
  const dispute = marker ? note.slice(marker.index + marker[0].length) : note;
  return <section className="space-y-1 rounded-xl border border-[var(--nodu-warning-border)] bg-[var(--nodu-warning-bg)] p-3 text-sm">
    <h3 className="font-semibold">Crew nesouhlasí s úpravou</h3><p className="whitespace-pre-wrap">{dispute}</p>
    {reason && <p className="whitespace-pre-wrap">Důvod úpravy produkce · {reason}</p>}
    {buildTimelogChangeSummary(report).map(change => <p key={change} className="text-xs">{change}</p>)}
  </section>;
}

export function CorrectionPreview({ before, after, reason }: { before: Timelog; after: Timelog; reason?: string }) {
  const changes = buildTimelogChangeSummary({ ...after,
    crewConfirmationSnapshot: { changedAt: before.updatedAt ?? '', before: { days: before.days, note: before.note, km: before.km } } });
  return <section aria-label="Změny ve výkazu" className="space-y-2 rounded-xl border border-[var(--nodu-border)] p-4 text-sm">
    <h3 className="font-semibold">Změny ve výkazu</h3>
    {changes.map(change => <p key={change}>{change}</p>)}
    {reason && <p className="whitespace-pre-wrap">Důvod pro crew · {reason}</p>}
  </section>;
}
