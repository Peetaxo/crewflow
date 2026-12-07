import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useAppContext } from '../../context/useAppContext';
import { Button } from '../../components/ui/button';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import type { Timelog } from '../../types';
import { localShiftWorkflowId } from './shift-workflows.local';
import { useShiftWorkflows } from './useShiftWorkflows';
import { ShiftWorkflowError } from './shift-workflows.contract';
import { loadShiftEvidenceData, type ShiftEvidenceData } from './shift-evidence-loader';
import { createShiftEvidenceSession, type ShiftEvidenceSession } from './shift-evidence-session';
import { refreshShiftEvidence, writeShiftEvidenceBatch } from './shift-evidence-write';
import SharedTimelogEditor from './SharedTimelogEditor';
import { NewCrewEvidenceDialog } from '../timelogs/components/NewCrewEvidenceDialog';
import { ReportEditorFrame } from '../timelogs/components/ReportEditorFrame';
import { CrewBillingReport } from '../invoice-billing/CrewBillingReport';
import { useBilling } from '../invoice-billing/useBilling';

function ReportLoadingMark() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      // Reuse the bundled sign-in artwork and its animation without a network request.
      const mark = document.querySelector('.nodu-app-loading > .nodu-app-loading__mark');
      if (mark) host.current?.replaceChildren(mark.cloneNode(true));
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <div ref={host} role="status" aria-label="Načítání výkazu" className="report-loading-mark" />;
}

function EvidenceSessionHost(props: { data: ShiftEvidenceData; workflows: ReturnType<typeof useShiftWorkflows>;
  signal: AbortSignal; onClose: () => void; onReload: () => void; sessionKey: string; fromMyReports: boolean; initialDate?: string; reviewDraft?: boolean }) {
  const { setCurrentTab } = useAppContext();
  const [session, setSession] = useState<ShiftEvidenceSession | null>(null);
  const initial = useRef(props);
  // StrictMode's cleanup retires the probe session. Each setup creates a fresh
  // activation rather than reviving callbacks belonging to the disposed one.
  useLayoutEffect(() => {
    const { data, workflows, signal } = initial.current;
    const assertCurrent = () => { if (signal.aborted) throw new ShiftWorkflowError('denied', 'Přístup k evidenci se změnil.'); };
    const next = createShiftEvidenceSession({ context: data.context, role: workflows.scope.role, assertCurrent, events: data.events,
      actorUserId: workflows.scope.userId, actorProfileId: workflows.scope.source === 'local' && workflows.scope.profileId
        ? localShiftWorkflowId('profile', workflows.scope.profileId) : workflows.scope.profileId,
      write: (command, current, invoice) => writeShiftEvidenceBatch(workflows.scope, command, current, invoice),
      onSaved: () => refreshShiftEvidence(assertCurrent, workflows.reload),
    });
    if (initial.current.initialDate && data.context.activeRound?.status === 'pending_crew_confirmation'
      && !data.context.activeRound.eventIds.includes(data.openedEventId!)) next.setCohort('drafts');
    setSession(next);
    return () => next.dispose();
  }, []);
  if (!session) return null;
  const scope = props.workflows.scope;
  const actorProfileId = scope.source === 'local' && scope.profileId ? localShiftWorkflowId('profile', scope.profileId) : scope.profileId;
  return <SharedTimelogEditor source={props.workflows.scope.source} data={props.data} role={props.workflows.scope.role} session={session} editorSessionKey={props.sessionKey}
    actorProfileId={actorProfileId} actorUserId={props.workflows.scope.userId} fromMyReports={props.fromMyReports} initialDate={props.initialDate} reviewDraft={props.reviewDraft} onClose={props.onClose} onReload={props.onReload} onBackToReports={() => { props.onClose(); setCurrentTab('my-timelogs'); }} />;
}

function EvidenceLoadSession({ workflows, opened, onClose, legacy, fromMyReports, initialDate }: {
  workflows: ReturnType<typeof useShiftWorkflows>; opened: Timelog; onClose: () => void; legacy: ReactNode; fromMyReports: boolean; initialDate?: string;
}) {
  const initial = useRef({ workflows, opened, fromMyReports });
  const reviewDraft = useRef(false);
  const { setEditingTimelog } = useAppContext();
  const swipe = useApprovalBackSwipe<HTMLDivElement>(onClose);
  const [state, setState] = useState<{ data: ShiftEvidenceData; signal: AbortSignal; key: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);
  const version = useRef(0);
  useLayoutEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => { controller.abort(); request.current?.abort(); };
  }, []);
  const load = useCallback(async () => {
    if (!lifetime.current || lifetime.current.signal.aborted) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    const key = ++version.current;
    setState(null); setError(null);
    try {
      const captured = initial.current;
      const data = await loadShiftEvidenceData(captured.workflows.scope, captured.opened, captured.workflows.reload, controller.signal, captured.fromMyReports);
      if (controller.signal.aborted || lifetime.current.signal.aborted || version.current !== key) return;
      setState({ data, signal: controller.signal, key });
    } catch (cause) {
      if (!controller.signal.aborted && !lifetime.current.signal.aborted && version.current === key) {
        setError(cause instanceof ShiftWorkflowError ? cause.message : 'Evidenci se nepodařilo načíst. Zkuste to znovu.');
      }
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const refreshedLegacy = state?.data.legacy && opened.id < 0 ? state.data.legacyReport : undefined;
  useEffect(() => {
    if (refreshedLegacy) setEditingTimelog(refreshedLegacy, initialDate);
  }, [refreshedLegacy, initialDate, setEditingTimelog]);
  if (state?.data.legacy) return refreshedLegacy ? null : legacy;
  if (state && initialDate && opened.id < 0 && workflows.scope.role === 'crew'
    && state.data.context.workflowId === null && state.data.context.activeRound === null && !state.data.context.timelogs.length) {
    return <NewCrewEvidenceDialog key={state.key} opened={opened} event={state.data.events[0]} contractor={state.data.contractor}
      date={initialDate} onClose={onClose} onReload={() => { void load(); }} onReview={saved => {
        initial.current.opened = saved;
        reviewDraft.current = true;
        void load();
      }} />;
  }
  if (state) {
    const evidence = <EvidenceSessionHost key={state.key} data={state.data} signal={state.signal} workflows={workflows}
      onClose={onClose} onReload={() => { void load(); }} initialDate={initialDate} reviewDraft={reviewDraft.current} fromMyReports={fromMyReports} sessionKey={`${workflows.scopeKey}:${state.key}`} />;
    const { role, source, profileId } = workflows.scope;
    const openedEvent = state.data.openedEventId ?? state.data.context.anchorEventId;
    const approved = state.data.context.timelogs.find(report => report.eventSupabaseId === openedEvent
      && report.contractorProfileId === profileId && ['approved', 'invoiced', 'paid'].includes(report.status));
    if (source === 'supabase' && role === 'crew' && approved?.supabaseId) {
      return <CrewReportFromEvidence key={state.key} reportId={approved.supabaseId} onClose={onClose} fallback={evidence} />;
    }
    return evidence;
  }
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}><Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
    <Dialog.Content ref={swipe} data-approval-report className="report-screen" aria-describedby={undefined}
      onOpenAutoFocus={e => e.preventDefault()} onCloseAutoFocus={e => e.preventDefault()}>
      <ReportEditorFrame title="Výkaz" role={workflows.scope.role} backLabel="Zavřít výkaz" onBack={onClose}>
        {error ? <>
          <p role="alert">{error}</p>
          <Button className="self-start" onClick={() => { void load(); }}>Zkusit načíst znovu</Button>
        </> : <ReportLoadingMark />}
      </ReportEditorFrame>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

export default function SharedTimelogEntry({ legacy }: { legacy: ReactNode }) {
  const { editingTimelog, editingTimelogDate, setEditingTimelog, currentTab } = useAppContext();
  const workflows = useShiftWorkflows(Boolean(editingTimelog));
  if (!editingTimelog || !workflows.ready) return null;
  const identity = editingTimelog.supabaseId ?? `local:${editingTimelog.id}`;
  return <EvidenceLoadSession key={`${workflows.scopeKey}:${identity}:${editingTimelog.eid}:${editingTimelog.contractorProfileId}`} workflows={workflows}
    opened={editingTimelog} initialDate={editingTimelogDate} fromMyReports={currentTab === 'my-timelogs'} onClose={() => setEditingTimelog(null)} legacy={legacy} />;
}

function CrewReportFromEvidence({ reportId, onClose, fallback }: { reportId: string; onClose: () => void; fallback: ReactNode }) {
  const billing = useBilling();
  const statement = billing.query.data?.statements.find(item => item.sources.some(source => source.timelogId === reportId));
  if (statement) return <CrewBillingReport statement={statement} billing={billing} onClose={onClose} />;
  if (billing.query.isPending && !billing.query.error) return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
      <Dialog.Content className="report-screen" data-approval-report aria-describedby={undefined}>
        <ReportEditorFrame title="Souhrn výkazu" role="crew" backLabel="Zavřít výkaz" onBack={onClose}><ReportLoadingMark /></ReportEditorFrame>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
  return fallback;
}
