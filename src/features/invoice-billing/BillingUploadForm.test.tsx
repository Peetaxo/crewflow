import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingUploadForm } from './BillingUploadForm';
import { parseBillingStatement } from './contract';
import { readInvoicePdfFields } from './invoice-pdf-fields';
import { billingStatementFixture } from './test-fixtures';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('./read-invoice-pdf', () => ({ readInvoicePdf: read }));

const statement = parseBillingStatement(billingStatementFixture());
const pdf = (name = 'faktura.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' });
const select = (file: File) => fireEvent.change(screen.getByLabelText('Originál faktury PDF'), { target: { files: [file] } });
const submitButton = () => screen.getByRole('button', { name: 'Odeslat PDF ke kontrole' });
const numberField = () => screen.getByLabelText(/Číslo faktury/);
const issueField = () => screen.getByLabelText(/Datum vystavení/);
const dueField = () => screen.getByLabelText(/Splatnost/);
const amountField = () => screen.getByLabelText(/Celková částka v PDF/);

describe('own invoice PDF upload', () => {
  beforeEach(() => read.mockReset());

  it('shows the approved invoice instructions first and only fills reliable values after a file is chosen', async () => {
    read.mockResolvedValue(readInvoicePdfFields(['Faktura č. TEST-123', 'Vystaveno 29. 7. 2026', 'Celkem k úhradě: 2 333,33 Kč']));
    const submit = vi.fn();
    render(<BillingUploadForm statement={statement} busy={false} onCommand={submit} />);
    expect(screen.getByText('Koncový klient')).toBeVisible();
    expect(screen.getByText(/Jiná 2/)).toBeVisible();
    expect(screen.getByText(/IČO 87654321/)).toBeVisible();
    expect(screen.getByText('JOB001 · Festival · Práce na akci')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Vybrat PDF' })).toBeVisible();
    expect(screen.queryByLabelText(/Číslo faktury/)).not.toBeInTheDocument();

    const file = pdf();
    select(file);
    await waitFor(() => expect(numberField()).toHaveValue('TEST-123'));
    expect(issueField()).toHaveValue('2026-07-29');
    expect(dueField()).toHaveValue('');
    expect(amountField()).toHaveValue('2333.33');
    expect(screen.getByText('Odběratele ověřte v PDF.')).toBeVisible();
    expect(submitButton()).toBeDisabled();
    fireEvent.change(dueField(), { target: { value: '2026-08-12' } });
    fireEvent.click(submitButton());
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'upload', file, invoiceNumber: 'TEST-123', issueDate: '2026-07-29', dueDate: '2026-08-12' }));
  });

  it('ignores a replaced or unmounted read and keeps manual changes made during a read', async () => {
    let first!: (data: ReturnType<typeof readInvoicePdfFields>) => void;
    let second!: (data: ReturnType<typeof readInvoicePdfFields>) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }))
      .mockImplementationOnce(() => new Promise(() => {}));
    const result = render(<BillingUploadForm statement={statement} busy={false} onCommand={vi.fn()} />);
    select(pdf('prvni.pdf'));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    select(pdf('druhy.pdf'));
    fireEvent.change(numberField(), { target: { value: 'RUCNI-02' } });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => first(readInvoicePdfFields(['Faktura č. STARA-01', 'Splatnost: 15. 7. 2026'])));
    expect(read.mock.calls[0][1].aborted).toBe(true);
    expect(dueField()).toHaveValue('');
    await act(async () => second(readInvoicePdfFields(['Faktura č. PDF-02', 'Vystaveno: 29. 7. 2026'])));
    expect(numberField()).toHaveValue('RUCNI-02');
    expect(issueField()).toHaveValue('2026-07-29');
    select(pdf('treti.pdf'));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    result.unmount();
    expect(read.mock.calls[2][1].aborted).toBe(true);
  });

  it('keeps scan fields editable and never silently sends a known gross amount as the approved base', async () => {
    read.mockRejectedValueOnce(new Error('unreadable')).mockResolvedValueOnce(readInvoicePdfFields([
      'Faktura č. VAT-42', 'Vystaveno 1. 10. 2026', 'Splatnost 15. 10. 2026', 'Základ DPH: 2 333,33 Kč', 'Celkem k úhradě: 2 823,33 Kč',
    ]));
    const submit = vi.fn();
    render(<BillingUploadForm statement={statement} busy={false} onCommand={submit} />);
    select(pdf('scan.pdf'));
    expect(await screen.findByText(/Vyplňte údaje podle originálu/)).toBeVisible();
    expect(issueField()).toBeEnabled();
    expect(amountField()).toHaveValue('');
    select(pdf('s-dph.pdf'));
    await waitFor(() => expect(amountField()).toHaveValue('2823.33'));
    expect(screen.getByText(/Nahrání do tohoto podkladu nyní vyžaduje shodnou celkovou částku/)).toBeVisible();
    expect(submitButton()).toBeDisabled();
    fireEvent.click(submitButton());
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits the verified VAT total and explicit taxable day only after choosing the VAT path', async () => {
    read.mockResolvedValue(readInvoicePdfFields([
      'Faktura č. VAT-42', 'Vystaveno 3. 10. 2026', 'Splatnost 17. 10. 2026',
      'DUZP: 1. 10. 2026', 'Základ DPH: 2 333,33 Kč', 'Celkem k úhradě: 2 823,33 Kč',
    ]));
    const submit = vi.fn();
    const supplierSnapshot = { ...statement.supplierSnapshot, dic: 'CZ12345678' };
    render(<BillingUploadForm statement={{ ...statement, supplierSnapshot }} busy={false} onCommand={submit} />);
    select(pdf('s-dph.pdf'));
    await waitFor(() => expect(amountField()).toHaveValue('2823.33'));
    expect(submitButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Doklad s .* DPH/ }));
    const duzp = screen.getByLabelText(/Datum uskutečnění zdanitelného plnění/);
    expect(duzp).toHaveValue('2026-10-01');
    fireEvent.change(duzp, { target: { value: '2026-10-02' } });
    expect(submitButton()).toBeDisabled();
    fireEvent.change(duzp, { target: { value: '2026-10-01' } });
    fireEvent.click(submitButton());
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'upload', vat: { taxableSupplyDate: '2026-10-01', totalAmount: 2823.33 },
    }));
  });
});
