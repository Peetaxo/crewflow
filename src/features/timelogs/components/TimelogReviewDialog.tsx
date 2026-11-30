import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { TimelogCorrectionNotice } from './TimelogCorrectionNotice';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import StatusBadge from '../../../components/shared/StatusBadge';
import { ManagerReportSummary } from './ManagerReportSummary';
import type { Event, Role, Timelog } from '../../../types';
import { canSeeTimelogNote } from '../services/timelog-permissions';
import { timelogPeriod } from './timelog-summary-format';

type ReviewHeading = { person: string; event: Event };

export function TimelogReviewContent({ person, event, children, dismiss, onCloseAutoFocus }: ReviewHeading & {
  children: ReactNode;
  dismiss: () => void;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>['onCloseAutoFocus'];
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return <DialogContent data-approval-report closeLabel="Zavřít kontrolu výkazu"
    className="z-[91] flex h-[100dvh] w-screen max-w-none flex-col overflow-y-auto overscroll-contain rounded-none border-0 bg-[var(--nodu-paper-strong)] px-[max(1rem,calc((100vw-48rem)/2))] pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]"
    onOpenAutoFocus={e => { e.preventDefault(); heading.current?.focus({ preventScroll: true }); }}
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
        e.preventDefault();
        dismiss();
      }
    }}
    onCloseAutoFocus={onCloseAutoFocus}>
    <DialogHeader className="border-b border-[var(--nodu-border)] pb-3 pr-10 text-left">
      <DialogTitle ref={heading} tabIndex={-1}>Kontrola výkazu</DialogTitle>
      <DialogDescription>{[person, event.name, event.job].filter(Boolean).join(' · ')}</DialogDescription>
    </DialogHeader>
    {children}
  </DialogContent>;
}

export function PersonReviewTrigger({ person, event, busy, openRound, renderReview, row }: ReviewHeading & {
  row?: ReactNode; busy: boolean; openRound: () => boolean; renderReview: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    if (!busy && (!next || !openRound())) setOpen(next);
  };
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><button type="button" aria-label={person} className={row ? 'flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left hover:bg-[var(--nodu-accent-soft)]'
      : 'min-h-11 rounded-md text-left hover:underline'}>{row ?? person}</button></DialogTrigger>
    {open && <TimelogReviewContent person={person} event={event} dismiss={() => changeOpen(false)}>{renderReview(() => setOpen(false))}</TimelogReviewContent>}
  </Dialog>;
}

export function TimelogReviewDetails({ report, event, rate, role, busy, canReadCrewNote, onEdit, onApprove, onReturn, children }: {
  report: Timelog; event: Event; rate?: number; role: Role; busy: boolean; canReadCrewNote?: boolean;
  onEdit?: () => void; onApprove?: () => void; onReturn?: () => void; children?: ReactNode;
}) {
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm">{timelogPeriod(report)}</span><StatusBadge status={report.status} />
    </div>
    {children}
    <TimelogCorrectionNotice report={report} />
    <ManagerReportSummary report={report} event={event} rate={rate} showNote={canSeeTimelogNote(role) || Boolean(canReadCrewNote)} />
    {(onEdit || onReturn || onApprove) && <DialogFooter className="sticky bottom-0 mt-auto flex-wrap border-t border-[var(--nodu-border)] bg-[var(--nodu-paper-strong)] py-3">
      {onEdit && <Button variant="outline" disabled={busy} onClick={onEdit}>Upravit výkaz</Button>}
      {onReturn && <Button variant="outline" disabled={busy} onClick={onReturn}>Vrátit k opravě</Button>}
      {onApprove && <Button disabled={busy} onClick={onApprove}>{role === 'crewhead' ? 'Schválit a poslat COO' : 'Schválit výkaz'}</Button>}
    </DialogFooter>}
  </>;
}
