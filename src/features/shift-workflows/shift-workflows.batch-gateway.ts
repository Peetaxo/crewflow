import type { Database } from '../../lib/database.types';
import { advanceLifecycleSnapshotGeneration, runLifecycleDataMutation } from '../event-lifecycle-generation';
import { stageShiftInvoiceAttachment, type ShiftInvoiceChange, type ShiftInvoiceUploadClient } from './shift-invoice-attachment';
import type { ShiftBatchCommand } from './shift-workflows.batch-commands';
import { assertShiftBatchCommand, parseShiftBatchResult } from './shift-workflows.batch-contract';
import { canonicalUuid, ShiftWorkflowError, shiftWorkflowAmbiguous, shiftWorkflowConflict, type ShiftWorkflowScope } from './shift-workflows.contract';

type RpcName = 'save_shift_workflow_drafts_atomic' | 'submit_shift_workflow_round_atomic' | 'transition_shift_workflow_round_atomic';
type BatchRpcArgs = { [Name in RpcName]: Database['public']['Functions'][Name]['Args'] };
type InvoiceRpcArgs = { p_attachment_id: string | null };
type ShiftBatchRpcArgs = BatchRpcArgs & {
  submit_shift_workflow_invoice_atomic: BatchRpcArgs['submit_shift_workflow_round_atomic'] & InvoiceRpcArgs;
  transition_shift_workflow_invoice_atomic: BatchRpcArgs['transition_shift_workflow_round_atomic'] & InvoiceRpcArgs;
};
type RpcResponse = { data: unknown; error: { code?: string; message?: string } | null };
export interface ShiftBatchClient {
  rpc<N extends keyof ShiftBatchRpcArgs>(name: N, args: ShiftBatchRpcArgs[N]): PromiseLike<RpcResponse>;
  functions?: ShiftInvoiceUploadClient;
}
const messages: Record<string, string> = {
  timelog_travel_invalid: 'Zkontrolujte typ auta a kilometry zadané v jednotlivých dnech.',
  shift_workflow_invalid: 'Společná evidence obsahuje neplatné údaje.',
  shift_workflow_incomplete: 'Doplňte alespoň jeden záznam a platné časy ve všech odesílaných částech.',
  shift_workflow_day_invalid: 'Některý záznam dne se nepodařilo ověřit. Obnovte evidenci.',
  shift_workflow_note_required: 'Doplňte důvod a vyberte dotčenou směnu.',
  shift_workflow_round_invalid: 'Schvalovací kolo není úplné. Obnovte evidenci.',
  shift_workflow_request_conflict: 'Tentýž požadavek už obsahuje jiné údaje. Obnovte evidenci.',
};
function errorFor(error: NonNullable<RpcResponse['error']>, hasInvoiceChange: boolean) {
  if (hasInvoiceChange && (['PGRST202', '42883'].includes(error.code ?? '') || error.message === 'shift_invoice_attachment_not_eligible')) {
    return new ShiftWorkflowError('invalid', 'Přílohu teď nelze změnit. Zrušte změnu přílohy a odešlete hodiny.');
  }
  if (hasInvoiceChange && error.message === 'invoice_billing_request_reuse') return shiftWorkflowConflict();
  if (error.message === 'timelog_approver_unavailable') {
    return new ShiftWorkflowError('approver', 'Výkaz čeká na CH. Vybraný schvalovatel hodin nemá připojený účet s rolí COO.');
  }
  if (error.message === 'shift_workflow_approver_mismatch') {
    return new ShiftWorkflowError('approver', 'Pro všechny směny v kole nastavte stejného schvalovatele hodin s účtem COO.');
  }
  if (error.message === 'shift_workflow_set_invalid') {
    return new ShiftWorkflowError('conflict', 'Stav výkazu se mezitím změnil. Načtěte evidenci znovu.');
  }
  if (error.code === 'PT409' || error.code === '40001' || error.code === 'P0002') return shiftWorkflowConflict();
  if (error.message === 'timelog_travel_locked') {
    return new ShiftWorkflowError('denied', 'Změněné cestovné může Crew potvrdit nebo vrátit s důvodem.');
  }
  if (error.code === '42501') return new ShiftWorkflowError('denied', 'K tomuto kroku nemáte oprávnění.');
  return error.message && messages[error.message]
    ? new ShiftWorkflowError('invalid', messages[error.message]) : shiftWorkflowAmbiguous();
}

export function assertShiftBatchAccess(scope: ShiftWorkflowScope, command: ShiftBatchCommand) {
  const denied = () => new ShiftWorkflowError('denied', 'K této společné evidenci nemáte oprávnění.');
  if (scope.source === 'supabase' && (!canonicalUuid.safeParse(scope.userId).success || !canonicalUuid.safeParse(scope.profileId).success)) throw denied();
  if (command.kind !== 'transition' || command.action === 'confirm' || command.action === 'dispute') {
    if (scope.role !== 'crew' || scope.profileId !== command.contractorProfileId) throw denied();
  } else {
    if (scope.source === 'supabase' && command.action === 'approve' && !canonicalUuid.safeParse(command.billingQuoteId).success)
      throw new ShiftWorkflowError('invalid', 'Před schválením zkontrolujte serverový náhled fakturace.');
    const required = command.targets[0].expected_status === 'pending_ch' ? 'crewhead' : 'coo';
    if (scope.role !== required) throw denied();
  }
}

/** The caller owns its activation. It must retire it on identity, role or editor
 * session change; all queued and late work rechecks that exact activation. */
export function createShiftBatchWriter(dependencies: {
  client: ShiftBatchClient | null;
  localWrite: (scope: ShiftWorkflowScope, command: ShiftBatchCommand) => unknown | Promise<unknown>;
}) {
  return async (scope: ShiftWorkflowScope, input: ShiftBatchCommand, assertCurrent: () => void, invoice?: ShiftInvoiceChange) => {
    assertCurrent();
    const command = structuredClone(input);
    const invoiceChange = invoice && { ...invoice };
    const capturedScope = { ...scope };
    assertShiftBatchCommand(command);
    assertShiftBatchAccess(capturedScope, command);
    if (invoiceChange && (scope.source !== 'supabase' || !(command.kind === 'submit' || command.kind === 'transition' && command.action === 'confirm'))) {
      throw new ShiftWorkflowError('invalid', 'Přílohu lze změnit při odeslání nebo potvrzení výkazu.');
    }
    const ids = (command.kind === 'transition' ? command.targets : command.timelogs).map((t) => t.id);
    // Exact frozen targets are already expanded before reserving lock keys.
    return runLifecycleDataMutation(ids.map((id) => `timelog:${id}`), async () => {
      assertCurrent();
      assertShiftBatchAccess(capturedScope, command);
      advanceLifecycleSnapshotGeneration();
      try {
        if (capturedScope.source === 'local') {
          const result = await dependencies.localWrite(capturedScope, command);
          assertCurrent();
          return parseShiftBatchResult(result, command);
        }
        const client = dependencies.client;
        if (!client) throw new ShiftWorkflowError('denied', 'Pro práci s evidencí se přihlaste.');
        const attachmentId = invoiceChange?.kind === 'replace'
          ? await stageShiftInvoiceAttachment(client.functions, invoiceChange, ids, assertCurrent) : null;
        assertCurrent();
        let response: RpcResponse;
        try {
          if (command.kind === 'transition') {
            const args: BatchRpcArgs['transition_shift_workflow_round_atomic'] = {
              p_request_id: command.requestId, p_round_id: command.roundId, p_expected_round_updated_at: command.expectedRoundUpdatedAt,
              p_targets: command.targets, p_action: command.action, p_note: command.note,
              ...(command.billingQuoteId ? { p_billing_quote: command.billingQuoteId } : {}),
              ...(command.includeTravel ? { p_include_travel: true } : {}),
              p_affected_event_id: command.affectedEventId, p_corrections: command.corrections as unknown as BatchRpcArgs['transition_shift_workflow_round_atomic']['p_corrections'],
            };
            response = invoiceChange
              ? await client.rpc('transition_shift_workflow_invoice_atomic', { ...args, p_attachment_id: attachmentId })
              : await client.rpc('transition_shift_workflow_round_atomic', args);
          } else {
            const args: BatchRpcArgs['submit_shift_workflow_round_atomic'] = {
              p_request_id: command.requestId, p_round_id: command.roundId, p_workflow_id: command.workflowId,
              ...(command.timelogs.some(report => report.travel !== undefined) ? { p_include_travel: true } : {}),
              p_contractor_id: command.contractorProfileId, p_anchor_event_id: command.anchorEventId,
              p_timelogs: command.timelogs as unknown as BatchRpcArgs['submit_shift_workflow_round_atomic']['p_timelogs'],
            };
            response = invoiceChange
              ? await client.rpc('submit_shift_workflow_invoice_atomic', { ...args, p_attachment_id: attachmentId })
              : await client.rpc(command.kind === 'save' ? 'save_shift_workflow_drafts_atomic' : 'submit_shift_workflow_round_atomic', args);
          }
        } catch {
          assertCurrent();
          throw shiftWorkflowAmbiguous();
        }
        assertCurrent();
        if (response.error) throw errorFor(response.error, Boolean(invoiceChange));
        return parseShiftBatchResult(response.data, command);
      } finally {
        // Retire reads started before or during a write, even after an ambiguous
        // network failure; only a fresh scoped hydration may publish afterwards.
        advanceLifecycleSnapshotGeneration();
      }
    });
  };
}
