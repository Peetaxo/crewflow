import { useRef, useState, type ComponentProps, type ReactNode, type Ref, type MouseEventHandler } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, CircleCheck } from 'lucide-react';
import { ROLE_SHORT_LABELS } from '../../../constants';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import type { Event, Role, Timelog } from '../../../types';
import { canSeeTimelogNote } from '../services/timelog-permissions';
import { usesBasicReview } from './timelog-summary-format';
import { ManagerReportSummary, ReviewPersonCard } from './ManagerReportSummary';
import { DisputedReportHeading, TimelogCorrectionNotice } from './TimelogCorrectionNotice';
import { ReportChangeHistory } from './ReportChangeHistory';
import './timelog-review.css';

type ReviewHeading = { person: string; event: Event; role?: Role };

export function ReviewNav({ titleRef, title = 'Detail výkazu', role, busy, onBack }: { titleRef?: Ref<HTMLHeadingElement>; title?: string; role?: Role; busy?: boolean; onBack: () => void }) {
  return <header className="report-nav"><div>
    <button data-approval-back type="button" aria-label={title === 'Detail výkazu' ? 'Zavřít kontrolu výkazu' : 'Zavřít souhrn výkazu'} disabled={busy} onClick={onBack}><ChevronLeft size={20} /></button>
    <Dialog.Title ref={titleRef} tabIndex={-1} aria-label={title === 'Detail výkazu' ? 'Kontrola výkazu' : undefined}>{title}</Dialog.Title>
    {role && <span>{ROLE_SHORT_LABELS[role]}</span>}
  </div></header>;
}

export function TimelogReviewContent({ person, event, role, busy, children, dismiss, onCloseAutoFocus }: ReviewHeading & {
  children: ReactNode; busy?: boolean;
  dismiss: () => void;
  onCloseAutoFocus?: ComponentProps<typeof Dialog.Content>['onCloseAutoFocus'];
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const swipeRef = useApprovalBackSwipe<HTMLDivElement>(dismiss, !busy);
  return <Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/30" />
    <Dialog.Content data-approval-report ref={swipeRef} className="report-screen" aria-describedby={undefined}
      aria-description={[person, event.name, event.job].filter(Boolean).join(' · ')}
      onOpenAutoFocus={e => { e.preventDefault(); heading.current?.focus({ preventScroll: true }); }}
      onEscapeKeyDown={e => { e.preventDefault(); dismiss(); }}
      onCloseAutoFocus={onCloseAutoFocus}>
      <ReviewNav titleRef={heading} role={role} busy={busy} onBack={dismiss} />
      {children}
    </Dialog.Content>
  </Dialog.Portal>;
}

export function PersonReviewTrigger({ person, event, role, busy, openRound, renderReview, row }: ReviewHeading & {
  row?: ReactNode; busy: boolean; openRound: () => boolean; renderReview: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    if (!busy && (!next || !openRound())) setOpen(next);
  };
  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger asChild><button type="button" aria-label={person} className={row ? 'flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left hover:bg-[var(--nodu-accent-soft)]'
      : 'min-h-11 rounded-md text-left hover:underline'}>{row ?? person}</button></Dialog.Trigger>
    {open && <TimelogReviewContent person={person} event={event} role={role} busy={busy} dismiss={() => changeOpen(false)}>{renderReview(() => setOpen(false))}</TimelogReviewContent>}
  </Dialog.Root>;
}

type ReviewAction = { label: string; run: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; opensEditor?: boolean };

export function ReviewActions({ approve, edit, sendBack }: { approve?: ReviewAction; edit?: ReviewAction; sendBack?: ReviewAction }) {
  if (!(approve || edit || sendBack)) return null;
  return <footer className="report-actions"><div>
    {approve && <button type="button" className="report-approve" data-report-edit={approve.opensEditor || undefined} disabled={approve.disabled} onClick={approve.run}>{approve.label}</button>}
    {(edit || sendBack) && <div className="report-secondary">
      {edit && <button type="button" data-report-edit disabled={edit.disabled} onClick={edit.run}>{edit.label}</button>}
      {sendBack && <button type="button" disabled={sendBack.disabled} onClick={sendBack.run}>{sendBack.label}</button>}
    </div>}
  </div></footer>;
}

export function ManagerReviewReport({ report, event, rate, showNote, role }: {
  role: Role; report: Timelog; event: Event; rate?: number; showNote: boolean;
}) {
  if (report.crewDisputedAt) return <TimelogCorrectionNotice report={report} event={event} rate={rate} showNote={showNote} />;
  const classic = usesBasicReview(report, event);
  return <>
    {role === 'crewhead' && report.crewConfirmationSnapshot?.confirmedAt && report.status === 'pending_ch' && <p className="report-success">
      <CircleCheck size={17} aria-hidden="true" />Potvrzeno Crew po úpravě</p>}
    <ManagerReportSummary report={report} event={event} rate={rate} showNote={showNote} showMileage={classic} showTravelDays />
    {!classic && <ReportChangeHistory report={report} showNote={showNote} />}
  </>;
}

export function TimelogReviewDetails({ person, report, event, rate, role, busy, canReadCrewNote, onEdit, onApprove, onReturn, onClose, children }: {
  person: string; report: Timelog; event: Event; rate?: number; role: Role; busy: boolean; canReadCrewNote?: boolean;
  onEdit?: () => void; onApprove?: () => void; onReturn?: () => void; onClose?: () => void; children?: ReactNode;
}) {
  const disputed = Boolean(report.crewDisputedAt);
  const edit = onEdit && { label: 'Upravit výkaz', run: onEdit, disabled: busy, opensEditor: true };
  const approve = onApprove && { label: role === 'crewhead' ? 'Schválit a poslat COO' : 'Schválit výkaz', run: onApprove, disabled: busy };
  const back = onClose && !edit && !approve && !onReturn ? { label: 'Zpět na výkazy', run: onClose, disabled: busy } : undefined;
  return <>
    <div className="report-scroll"><div className={disputed ? 'report-body report-review-body report-disputed-body' : 'report-body report-review-body'}>
      {disputed
        ? <DisputedReportHeading person={person} reports={[report]} scope={[event.job !== event.name && event.job, event.name].filter(Boolean).join(' · ')} />
        : <ReviewPersonCard person={person} scope={event.name} reports={[report]} status={report.status} showCounts={usesBasicReview(report, event)} />}
      <div><ManagerReviewReport role={role} report={report} event={event} rate={rate} showNote={canSeeTimelogNote(role) || Boolean(canReadCrewNote)} /></div>
      {children}
    </div></div>
    <ReviewActions approve={back ?? (disputed ? edit : approve)}
      edit={disputed ? undefined : edit} sendBack={onReturn && { label: 'Vrátit k opravě', run: onReturn, disabled: busy }} />
  </>;
}
