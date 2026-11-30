import { appDataSource } from '../../../lib/app-config';
import { BillingApprovalPreview } from '../../invoice-billing/BillingApprovalPreview';
import { billingUuid, type BillingQuote } from '../../invoice-billing/contract';
import { getActiveTimelogApproval, getTimelogReviewKey } from '../services/timelog-approval-state';
import type { TimelogApprovalResolutionTarget } from '../services/timelog-approval-rpc.service';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../../components/ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { ApprovalStepDialogContent } from '../components/ApprovalStepDialogContent';
import type { Timelog } from '../../../types';
import {
  updateTimelogStatuses,
  fetchTimelogsSnapshot,
  type TimelogAction,
} from '../services/timelogs.service';

interface UseTimelogApprovalActionsOptions {
  currentProfileId: string | null | undefined;
  timelogs: Timelog[];
  onSuccess?: () => void;
  /** Opens the complete shared round and consumes the action before any write. */
  reviewSelection?: (ids: number[]) => boolean;
  identityKey?: string;
}

interface PendingReturnRequest {
  action: 'rej' | 'dispute';
  ids: number[];
  expectedReviewKeys: string[];
}

interface TimelogApprovalActions {
  execute: (ids: number[], action: TimelogAction) => void;
  dialog: React.ReactNode;
  isPending: boolean;
}

const getMutationErrorMessage = (error: unknown) => (
  error instanceof Error ? error.message : 'Nepodařilo se aktualizovat výkaz.'
);

export const useTimelogApprovalActions = ({
  currentProfileId,
  timelogs,
  onSuccess,
  reviewSelection,
  identityKey,
}: UseTimelogApprovalActionsOptions): TimelogApprovalActions => {
  const [quoteRequest, setQuoteRequest] = useState<{ ids: number[]; targets: TimelogApprovalResolutionTarget[] } | null>(null);
  const [returnRequest, setReturnRequest] = useState<PendingReturnRequest | null>(null);
  const [returnNote, setReturnNote] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [isPending, setIsPending] = useState(false);
  const mountedRef = useRef(true);
  const pendingRef = useRef(false);
  const timelogsById = useMemo(() => new Map(timelogs.map((timelog) => [timelog.id, timelog])), [timelogs]);
  const activation = useMemo(() => ({ active: false, profileId: currentProfileId, identityKey }), [currentProfileId, identityKey]);
  useLayoutEffect(() => {
    activation.active = true;
    setQuoteRequest(null);
    setReturnRequest(null);
    setReturnNote('');
    setDialogError('');
    return () => { activation.active = false; };
  }, [activation]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const finishSuccessfully = useCallback(() => {
    if (!mountedRef.current) return;
    onSuccess?.();
  }, [onSuccess]);

  const runMutation = useCallback(async (
    ids: number[],
    action: TimelogAction,
    expectedReviewKeys?: string[],
    note?: string,
    keepDialogOpenOnError = false,
  ) => {
    if (!activation.active || !mountedRef.current || pendingRef.current || ids.length === 0) return;

    pendingRef.current = true;
    if (mountedRef.current) {
      setIsPending(true);
      setDialogError('');
    }

    try {
      await updateTimelogStatuses(ids, action, {
        assertCurrent: () => {
          if (!activation.active) throw new Error('Přístup k výkazu se změnil. Otevřete jej znovu.');
        },
        ...(currentProfileId ? { currentProfileId } : {}),
        ...(note ? { note } : {}),
        ...(expectedReviewKeys ? { expectedReviewKeys } : {}),
      });

      if (!mountedRef.current || !activation.active) return;
      if (keepDialogOpenOnError) {
        setReturnRequest(null);
        setReturnNote('');
      }
      finishSuccessfully();
    } catch (error) {
      if (!mountedRef.current || !activation.active) return;
      const message = getMutationErrorMessage(error);
      if (keepDialogOpenOnError) {
        setDialogError(message);
      } else {
        toast.error(message);
      }
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setIsPending(false);
    }
  }, [activation, currentProfileId, finishSuccessfully]);

  const execute = useCallback((ids: number[], action: TimelogAction) => {
    if (!activation.active || !mountedRef.current || pendingRef.current || ids.length === 0) return;
    try {
      if (reviewSelection?.(ids)) return;
    } catch (error) {
      toast.error(getMutationErrorMessage(error));
      return;
    }

    if (action === 'coo' && appDataSource === 'supabase') {
      const reports = ids.map((id) => timelogsById.get(id));
      if (reports.some((r) => !r || !billingUuid.safeParse(r.supabaseId).success || !r.updatedAt || r.status !== 'pending_coo')) {
        toast.error('Výběru chybí aktuální schválení. Obnovte data.'); return;
      }
      setQuoteRequest({ ids: [...ids], targets: reports.map((r) => {
        const a = getActiveTimelogApproval(r!);
        return { id: r!.supabaseId!, expectedUpdatedAt: r!.updatedAt!, approvalId: a?.id ?? null, approvalUpdatedAt: a?.updatedAt ?? null };
      }) });
      return;
    }

    if (action === 'sub') {
      void runMutation(ids, action);
      return;
    }

    const selected = ids.map(id => timelogsById.get(id));
    if (selected.some(report => !report)) {
      toast.error('Výběr výkazů se změnil. Otevřete výkaz znovu.');
      return;
    }
    const expectedReviewKeys = selected.map(report => getTimelogReviewKey(report!));
    const requiresReturnNote = action === 'rej' && selected.some(report => report?.status === 'pending_coo');

    if (requiresReturnNote || action === 'dispute') {
      setReturnRequest({ action: action === 'dispute' ? 'dispute' : 'rej', ids: [...ids], expectedReviewKeys });
      setReturnNote('');
      setDialogError('');
      return;
    }

    void runMutation(ids, action, expectedReviewKeys);
  }, [activation, reviewSelection, runMutation, timelogsById]);

  const closeDialog = useCallback(() => {
    if (!activation.active || !mountedRef.current || pendingRef.current) return;
    setReturnRequest(null);
    setReturnNote('');
    setDialogError('');
  }, [activation]);

  const submitReturn = useCallback(() => {
    if (!activation.active || !mountedRef.current || !returnRequest || pendingRef.current) return;

    const note = returnNote.trim();
    if (!note) {
      setDialogError(returnRequest.action === 'dispute' ? 'Napiš prosím důvod nesouhlasu.' : 'Napiš prosím důvod vrácení.');
      return;
    }

    void runMutation(returnRequest.ids, returnRequest.action, returnRequest.expectedReviewKeys, note, true);
  }, [activation, returnNote, returnRequest, runMutation]);

  const approveQuote = useCallback(async (quote: BillingQuote) => {
    if (!activation.active || !quoteRequest || pendingRef.current) throw new Error('Přístup k výkazu se změnil.');
    pendingRef.current = true; setIsPending(true);
    try {
      await updateTimelogStatuses(quoteRequest.ids, 'coo', {
        ...(currentProfileId ? { currentProfileId } : {}),
        billingApproval: { quoteId: quote.id, targets: structuredClone(quoteRequest.targets) },
        assertCurrent: () => { if (!activation.active) throw new Error('Přístup k výkazu se změnil.'); },
      });
      if (activation.active && mountedRef.current) { setQuoteRequest(null); finishSuccessfully(); }
    } finally { pendingRef.current = false; if (activation.active && mountedRef.current) setIsPending(false); }
  }, [activation, currentProfileId, finishSuccessfully, quoteRequest]);

  const isBulkReturn = (returnRequest?.ids.length ?? 0) > 1;
  const disputing = returnRequest?.action === 'dispute';
  const dialogTitle = disputing ? 'Nesouhlas s úpravou výkazu' : isBulkReturn ? 'Vrátit výkazy k opravě' : 'Vrátit výkaz k opravě';
  const confirmLabel = disputing ? 'Odeslat nesouhlas' : isBulkReturn ? 'Vrátit výkazy' : 'Vrátit výkaz';

  const dialog = (<>
    {quoteRequest && activation.active && <Dialog open onOpenChange={(open) => { if (!open && !isPending) setQuoteRequest(null); }}>
      <ApprovalStepDialogContent onBack={() => setQuoteRequest(null)} busy={isPending}
        overlayClassName="z-[100]" className="z-[101] max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>Schválení výkazů a fakturačního podkladu</DialogTitle><DialogDescription>Finální serverový náhled.</DialogDescription></DialogHeader>
        <BillingApprovalPreview timelogIds={quoteRequest.targets.map((t) => t.id)} onApprove={approveQuote} onCancel={() => setQuoteRequest(null)} onStale={() => { setQuoteRequest(null); void fetchTimelogsSnapshot().catch(() => {}); }} />
      </ApprovalStepDialogContent>
    </Dialog>}
    <Dialog
      open={Boolean(returnRequest)}
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
    >
      <ApprovalStepDialogContent onBack={closeDialog} busy={isPending}
        overlayClassName="z-[100]"
        className="z-[101] max-w-md"
        aria-busy={isPending || undefined}
      >
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>
            {disputing ? 'Schvalovatel uvidí tvůj důvod společně s původním výkazem a navrženými hodinami.' : 'Doplň, co je potřeba opravit v evidenci hodin.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label htmlFor="timelog-return-note" className="text-sm font-semibold text-[color:var(--nodu-text)]">
            {disputing ? 'Důvod nesouhlasu' : 'Důvod vrácení'}
          </label>
          <textarea
            id="timelog-return-note"
            autoFocus
            rows={4}
            value={returnNote}
            disabled={isPending}
            onChange={(event) => {
              setReturnNote(event.target.value);
              if (dialogError) setDialogError('');
            }}
            className="w-full resize-y rounded-[16px] border border-[color:var(--nodu-border)] bg-[color:rgb(var(--nodu-surface-rgb)/0.94)] px-3 py-2 text-sm text-[color:var(--nodu-text)] outline-none transition focus:border-[color:var(--nodu-accent)] focus:ring-2 focus:ring-[color:var(--nodu-accent-soft)] disabled:cursor-wait disabled:opacity-70"
          />
          {dialogError && (
            <p role="alert" className="text-sm font-medium text-[color:var(--nodu-error-text)]">
              {dialogError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeDialog} disabled={isPending}>
            Zrušit
          </Button>
          <Button type="button" onClick={submitReturn} disabled={isPending}>
            {isPending ? 'Vracím…' : confirmLabel}
          </Button>
        </DialogFooter>
      </ApprovalStepDialogContent>
    </Dialog>
  </>);

  return { execute, dialog, isPending };
};
