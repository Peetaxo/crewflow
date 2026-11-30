import { correctionReviewStatus } from '../services/timelog-permissions';
import type { Timelog } from '../../../types';
import { buildTimelogChangeSummary } from '../services/timelog-change-summary';

export function CrewReportNotice({ report }: { report: Timelog }) {
  if (report.status !== 'rejected' && report.status !== 'pending_crew_confirmation') return null;
  const returned = report.status === 'rejected';
  const changes = returned ? [] : buildTimelogChangeSummary(report);
  const reason = report.reviewNote?.trim();
  return <section className={`nodu-mobile-timelog-change-summary${returned ? ' nodu-mobile-timelog-change-summary--returned' : ''}`}>
    <div className="nodu-mobile-timelog-change-summary-header">
      <span>{returned ? 'Vráceno k opravě' : correctionReviewStatus(report) === 'pending_coo' ? 'Upraveno COO' : 'Upraveno CH'}</span>
      <span>{returned ? 'Uprav výkaz a odešli ho znovu ke kontrole.' : 'Čeká na tvoje potvrzení'}</span>
    </div>
    {(changes.length > 0 || reason) && <div className="nodu-mobile-timelog-change-summary-list">
      {changes.map(change => <p key={change} className="nodu-mobile-timelog-change-summary-row">{change}</p>)}
      {reason && <p className="nodu-mobile-timelog-change-summary-row">{reason}</p>}
    </div>}
  </section>;
}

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
