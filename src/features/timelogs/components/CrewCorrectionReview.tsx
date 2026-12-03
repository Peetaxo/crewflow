import { correctionReasons } from '../services/timelog-change-summary';
import type { ReactNode } from 'react';
import type { Contractor, Event, Timelog } from '../../../types';
import { correctionReviewStatus } from '../services/timelog-permissions';
import { CorrectionPreview } from './TimelogCorrectionNotice';
import { ReportEditorFrame } from './ReportEditorFrame';
import { approvalPeriod } from './timelog-summary-format';

interface Props {
  parts: { event: Event; report: Timelog }[];
  contractor: Contractor;
  disputing: boolean;
  onDisputing: (next: boolean) => void;
  reason: string;
  onReason: (value: string) => void;
  onConfirm?: () => void;
  onDispute: () => void;
  busy: boolean;
  locked?: boolean;
  canDispute?: boolean;
  affectedEventField?: ReactNode;
  onBack: () => void;
  children?: ReactNode;
}

export function CrewCorrectionReview({ parts, contractor, disputing, onDisputing, reason, onReason, onConfirm, onDispute,
  busy, locked = busy, canDispute = true, affectedEventField, onBack, children }: Props) {
  const { event, report } = parts[0];
  const dates = parts.flatMap(part => [...(part.report.crewConfirmationSnapshot?.before.days ?? []), ...part.report.days].map(day => day.d)).sort();
  const revised = parts.some(part => part.report.crewConfirmationSnapshot?.previousProposal);
  const reviewer = correctionReviewStatus(report) === 'pending_coo' ? 'COO' : 'CH';
  const reasons = [...new Set(parts.map(part => correctionReasons(part.report).reason).filter(Boolean))];
  const scope = parts.length === 1 ? [event.job !== event.name && event.job, event.name].filter(Boolean).join(' · ') : 'Společná evidence';
  const period = approvalPeriod(dates[0] ?? event.startDate, dates.at(-1) ?? event.endDate, true);
  return <ReportEditorFrame role="crew" title={disputing ? 'Nesouhlas se změnou' : 'Potvrzení změn'}
    busy={busy} onBack={onBack} backLabel={disputing ? 'Zpět na potvrzení změn' : 'Zavřít výkaz'}
    actions={onConfirm && <>
      <button type="button" className="report-approve" disabled={locked || disputing && (!reason.trim() || !canDispute)}
        onClick={disputing ? onDispute : onConfirm}>{disputing ? 'Odeslat nesouhlas' : parts.length > 1 ? 'Potvrdit a odeslat celé kolo' : 'Potvrdit a odeslat'}</button>
      <div className="report-secondary"><button type="button" disabled={locked} onClick={() => onDisputing(!disputing)}>
        {disputing ? 'Zrušit nesouhlas' : 'Nesouhlasím se změnou'}
      </button></div>
    </>}>
    <header className="correction-person correction-heading">
      <p className="correction-event">{scope}</p>
      <h3>{disputing ? 'Důvod nesouhlasu' : (revised ? 'Nový návrh od ' : 'Změny od ') + reviewer}</h3>
      <p>{contractor.name} · {period}</p>
    </header>
    {disputing && <h3 className="correction-subheading">Změny navržené {reviewer}</h3>}
    {parts.map(({ report: part, event: partEvent }) => <section key={part.supabaseId || part.id} aria-label={partEvent.name}>
      {parts.length > 1 && <h3 className="correction-subheading">{partEvent.name}</h3>}
      <CorrectionPreview after={part} event={partEvent} rate={contractor.hasKnownRate === false ? undefined : contractor.rate} compact={disputing} />
    </section>)}
    {disputing ? <>
      {affectedEventField}
      <label className="correction-reason correction-disagreement-reason"><span>Důvod pro {reviewer}<small>Povinné</small></span>
        <textarea required value={reason} aria-label="Důvod nesouhlasu" disabled={locked} onChange={e => onReason(e.target.value)} />
      </label>
      <p className="correction-next">Důvod uvidí {reviewer} u tohoto výkazu.</p>
    </> : reasons.map(note => <section className="correction-read-reason" key={note}><h3>Důvod změn od {reviewer}</h3><p>{note}</p></section>)}
    {children}
  </ReportEditorFrame>;
}
