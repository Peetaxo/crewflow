import { describe, expect, it, vi } from 'vitest';
import { createBillingService, makeBillingCommand } from './service';
import { billingSnapshotFixture, billingDocumentFixture, preliminaryDocumentFixture, id, version } from './test-fixtures';
const scope = { source: 'supabase' as const, userId: id(2), profileId: id(1), role: 'crew' as const };
describe('billing I/O', () => {
  it('reads preliminary documents through the new snapshot RPC', async () => {
    const fixture = billingSnapshotFixture();
    const document = preliminaryDocumentFixture();
    const rpc = vi.fn().mockResolvedValue({ data: { ...fixture, statements: [{ ...fixture.statements[0], preliminary_documents: [document] }] } });
    const snapshot = await createBillingService({ rpc }).read(scope);
    expect(snapshot.statements[0].preliminaryDocuments?.[0].id).toBe(document.id);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_invoice_billing_snapshot_with_preliminary']);
  });
  it.each(['PGRST202', '42883'])('uses the original snapshot when the new RPC is missing (%s)', async (code) => {
    const rpc = vi.fn().mockResolvedValueOnce({ error: { code } }).mockResolvedValueOnce({ data: billingSnapshotFixture() });
    const snapshot = await createBillingService({ rpc }).read(scope);
    expect(snapshot.statements[0].id).toBe(id(8));
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_invoice_billing_snapshot_with_preliminary', 'get_invoice_billing_snapshot']);
  });
  it('preserves authorization errors without attempting the original snapshot', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { code: '42501' } });
    await expect(createBillingService({ rpc }).read(scope)).rejects.toMatchObject({ kind: 'denied' });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_invoice_billing_snapshot_with_preliminary']);
  });
  it('sends the same immutable UUID and raw expected version on a retry', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ error: { code: '503' } }).mockResolvedValue({ data: { statement: billingSnapshotFixture().statements[0] } });
    const service = createBillingService({ rpc });
    const command = makeBillingCommand({ kind: 'confirm', statementId: id(8), expectedUpdatedAt: version, nonVatConfirmed: true });
    await expect(service.execute(scope, command, () => true)).rejects.toMatchObject({ kind: 'ambiguous' });
    await service.execute(scope, command, () => true);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_expected_updated_at: version, p_non_vat_confirmed: true, p_request_id: command.requestId });
    expect(Object.isFrozen(command)).toBe(true);
  });
  it('requires explicit owner non-VAT confirmation and CH-only review', async () => {
    const rpc = vi.fn(); const service = createBillingService({ rpc });
    await expect(service.execute(scope, makeBillingCommand({ kind: 'confirm', statementId: id(8), expectedUpdatedAt: version, nonVatConfirmed: false }), () => true)).rejects.toMatchObject({ kind: 'invalid' });
    await expect(service.execute({ ...scope, role: 'coo' }, makeBillingCommand({ kind: 'review', statementId: id(8), documentId: id(10), expectedUpdatedAt: version, decision: 'accept', note: '' }), () => true)).rejects.toMatchObject({ kind: 'denied' });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('sends confirmed VAT issuance through the exact, idempotent statement command', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { statement: billingSnapshotFixture().statements[0] } });
    const service = createBillingService({ rpc });
    const command = makeBillingCommand({ kind: 'confirm-vat', statementId: id(8), expectedUpdatedAt: version, expectedTotalAmount: 3025, confirmed: true });
    await service.execute(scope, command, () => true);
    expect(rpc).toHaveBeenCalledWith('confirm_invoice_billing_vat', {
      p_request_id: command.requestId, p_statement_id: id(8), p_expected_updated_at: version, p_expected_total_amount: 3025, p_confirmed: true,
    });
  });
  it.each(['PT409', '40001'])('recognizes version conflicts %s', async (code) => {
    const service = createBillingService({ rpc: vi.fn().mockResolvedValue({ error: { code } }) });
    await expect(service.read(scope)).rejects.toMatchObject({ kind: 'conflict' });
  });
  it('uploads exact immutable multipart metadata without a client path, amount or Content-Type boundary', async () => {
    const document = billingDocumentFixture(); const statement = { ...billingSnapshotFixture().statements[0], status: 'document_pending', active_document_id: document.id, updated_at: '2026-10-15T10:00:01.123456+00:00' };
    const { decision: _decision, ...registrationDocument } = document;
    const invoke = vi.fn().mockResolvedValue({ data: { statement, document: registrationDocument } });
    const service = createBillingService({ rpc: vi.fn(), functions: { invoke } });
    const file = new File(['%PDF-content'], 'original.pdf', { type: 'application/pdf' });
    vi.spyOn(file, 'slice').mockReturnValue({ arrayBuffer: async () => new TextEncoder().encode('%PDF-').buffer } as Blob);
    const command = makeBillingCommand({ kind: 'upload', statementId: id(8), expectedUpdatedAt: version, invoiceNumber: 'EXT-01', issueDate: '2026-10-15', dueDate: '2026-10-29', file });
    await service.execute(scope, command, () => true);
    const [name, options] = invoke.mock.calls[0]; expect(name).toBe('upload-invoice-document');
    expect(Object.keys(options)).toEqual(['body']);
    const body = options.body as FormData;
    expect([...body.keys()].sort()).toEqual(['dueDate', 'expectedUpdatedAt', 'file', 'invoiceNumber', 'issueDate', 'requestId', 'statementId']);
    expect(body.get('expectedUpdatedAt')).toBe(version); expect(body.get('requestId')).toBe(command.requestId);
  });

  it('passes a VAT original gross amount and DUZP explicitly for server validation', async () => {
    const document = billingDocumentFixture();
    const statement = { ...billingSnapshotFixture().statements[0], status: 'document_pending', active_document_id: document.id };
    const invoke = vi.fn().mockResolvedValue({ data: { statement, document: { ...document, total_amount: 2823.33 } } });
    const service = createBillingService({ rpc: vi.fn(), functions: { invoke } });
    const file = new File(['%PDF-content'], 'original.pdf', { type: 'application/pdf' });
    vi.spyOn(file, 'slice').mockReturnValue({ arrayBuffer: async () => new TextEncoder().encode('%PDF-').buffer } as Blob);
    await service.execute(scope, makeBillingCommand({ kind: 'upload', statementId: id(8), expectedUpdatedAt: version,
      invoiceNumber: 'EXT-01', issueDate: '2026-10-15', dueDate: '2026-10-29', file,
      vat: { taxableSupplyDate: '2026-10-01', totalAmount: 2823.33 } }), () => true);
    const body = invoke.mock.calls[0][1].body as FormData;
    expect(body.get('taxableSupplyDate')).toBe('2026-10-01');
    expect(body.get('totalAmount')).toBe('2823.33');
  });

});
