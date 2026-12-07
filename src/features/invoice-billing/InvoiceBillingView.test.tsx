import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { parseBillingSnapshot, type BillingSnapshot } from './contract';
import { billingSnapshotFixture, id } from './test-fixtures';
import InvoiceBillingView from './InvoiceBillingView';
import { readInvoicePdfFields } from './invoice-pdf-fields';
const readPdf = vi.hoisted(() => vi.fn());
vi.mock('./read-invoice-pdf', () => ({ readInvoicePdf: readPdf }));
const io = vi.hoisted(() => ({ key: 'A', active: true, invoice: { id: 'invoice-1', billingStatementId: 'statement-1', billingKind: 'uploaded', supplierSnapshot: { name: 'Zmrazený dodavatel' }, customerSnapshot: { name: 'Zmrazený klient' }, job: 'JOB1', total: 100.25, hours: 1, hAmt: 100.25, kAmt: 0, mealAmt: 0, km: 0, status: 'sent', paidAt: null as string | null, pdfPath: 'original.pdf' }, role: 'crew', paid: vi.fn(), refetch: vi.fn(), success: vi.fn(), error: vi.fn(), url: vi.fn(), open: vi.fn(), snapshot: null as BillingSnapshot | null }));
const mobile = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../hooks/use-mobile', () => ({ useIsMobile: () => mobile.enabled }));
vi.mock('../../components/layout/MobileCrewPageHeader', () => ({ default: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('./useBillingActors', () => ({ useBillingActors: () => ({ data: [] }) }));
vi.mock('../timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: [] }) }));
vi.mock('./useBilling', () => ({ useBilling: () => ({ scopeKey: io.key, ready: true, scope: { role: io.role, userId: id(2), profileId: id(1), source: 'supabase' }, query: { data: io.snapshot }, capture: () => { const key = io.key; return () => io.active && key === io.key; }, execute: vi.fn(), reload: vi.fn(), saving: false }) }));
vi.mock('../invoices/queries/useInvoicesQuery', () => ({ useInvoicesQuery: () => ({ data: [{ ...io.invoice, contractorProfileId: id(1) }], refetch: io.refetch }) }));
vi.mock('../../context/useAppContext', () => ({ useAppContext: () => ({ searchQuery: '', setCurrentTab: vi.fn(), setSettingsSection: vi.fn() }) }));
vi.mock('../invoices/services/invoices.service', () => ({ approveInvoice: (...args: unknown[]) => io.paid(...args), getInvoiceDependencies: () => ({ timelogs: [], contractors: [], events: [] }) }));
vi.mock('../invoices/services/invoice-pdf.service', () => ({ getInvoicePdfDownloadUrl: (...args: unknown[]) => io.url(...args), generateInvoicePdf: vi.fn() }));
vi.mock('../invoices/services/invoice-pdf-download', () => ({ openInvoicePdfUrl: (...args: unknown[]) => io.open(...args) }));
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => io.success(...args), error: (...args: unknown[]) => io.error(...args) } }));
beforeEach(() => { mobile.enabled = false; io.role = 'crew'; io.invoice.status = 'sent'; io.invoice.paidAt = null; io.paid.mockReset(); io.refetch.mockReset(); io.success.mockReset(); io.error.mockReset(); io.key = 'A'; io.active = true; io.url.mockReset(); io.open.mockReset(); io.snapshot = parseBillingSnapshot(billingSnapshotFixture(), { source: 'supabase', role: 'crew', userId: id(2), profileId: id(1) }); });
it('separates pending statements from actual invoices and preserves original source labels', () => {
  render(<InvoiceBillingView />);
  expect(screen.getByRole('heading', { name: 'K fakturaci (1)' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Vystavené a přijaté faktury (1)' })).toBeInTheDocument();
  expect(screen.getByText('Přijatý originál PDF')).toBeInTheDocument();
  expect(screen.getByText('Zmrazený dodavatel')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /generovat PDF/i })).not.toBeInTheDocument();
});
it('does not open a late original download after owner identity changes', async () => {
  let finish!: (value: string) => void;
  io.url.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const view = render(<InvoiceBillingView />);
  fireEvent.click(screen.getByRole('button', { name: 'Stáhnout originál PDF' }));
  io.key = 'B'; view.rerender(<InvoiceBillingView />);
  await act(async () => finish('https://private/old-owner.pdf'));
  expect(io.open).not.toHaveBeenCalled();
});

it('opens the approved summary from the compact Crew list and keeps doklady out of K vyřízení', () => {
  mobile.enabled = true;
  render(<InvoiceBillingView scope="mine" />);
  expect(screen.getByRole('button', { name: 'K vyřízení' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('K úhradě')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Festival.*K fakturaci/i }));
  expect(screen.getByRole('dialog', { name: 'Souhrn výkazu' })).toBeVisible();
  expect(screen.getByRole('table', { name: 'Přehled směn' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Vystavit fakturu za mě' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Vystavit fakturu za mě' }));
  expect(screen.getByRole('dialog', { name: 'Vystavit fakturu za mě' })).toBeVisible();
  expect(screen.getByRole('radio', { name: 'Jsem plátce DPH' })).toBeVisible();
  expect(screen.getByText('Schválená částka výkazu')).toBeVisible();
  const issue = within(screen.getByRole('contentinfo')).getByRole('button', { name: 'Potvrdit a vystavit fakturu' });
  expect(issue).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Nejsem plátce DPH' }));
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(screen.getByText('Celkem k fakturaci')).toBeVisible();
  fireEvent.click(screen.getByText('Úplné fakturační údaje'));
  expect(screen.getByText(/Účet 123\/0100/)).toBeVisible();
  expect(screen.getByText('JOB001 · Festival')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Souhlasím/ }));
  expect(issue).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Změnit režim DPH' }));
  expect(issue).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Nejsem plátce DPH' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Zpět na souhrn výkazu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zavřít výkaz' }));
  fireEvent.click(screen.getByRole('button', { name: 'Doklady' }));
  expect(screen.getAllByText('K úhradě')[0]).toBeVisible();
});

it('shows only missing PDF fields in the Crew review and submits through the screen footer', async () => {
  readPdf.mockResolvedValue(readInvoicePdfFields([
    'Faktura č. TEST-123', 'Vystaveno: 29. 7. 2026', 'Odběratel', 'Koncový klient', 'Jiná 2', '602 00 Brno', 'IČO: 87654321',
    'Položky', 'JOB001 Práce na akci', 'Celkem k úhradě: 2 333,33 Kč',
  ]));
  render(<InvoiceBillingView scope="mine" />);
  fireEvent.click(screen.getByRole('button', { name: /Festival.*K fakturaci/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Nahrát vlastní PDF' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Nahrát vlastní PDF' }));
  expect(dialog.getByText('JOB001')).toBeVisible();
  expect(dialog.getByText('JOB001 · Festival · Práce na akci')).toBeVisible();
  expect(within(dialog.getByRole('contentinfo')).getByRole('button', { name: 'Vybrat PDF' })).toBeEnabled();
  fireEvent.change(dialog.getByLabelText('Originál faktury PDF'), {
    target: { files: [new File(['%PDF-1.7'], 'faktura.pdf', { type: 'application/pdf' })] },
  });
  expect(await dialog.findByText('TEST-123')).toBeVisible();
  expect(dialog.getByText('Údaje odpovídají podkladu')).toBeVisible();
  expect(dialog.queryByLabelText('Číslo faktury')).not.toBeInTheDocument();
  const button = within(dialog.getByRole('contentinfo')).getByRole('button', { name: 'Odeslat PDF ke kontrole' });
  expect(button).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Splatnost'), { target: { value: '2026-08-12' } });
  expect(button).toBeEnabled();
  expect(button).toHaveAttribute('form', dialog.getByRole('form').id);
  fireEvent.click(dialog.getByRole('button', { name: 'Upravit načtené údaje' }));
  expect(dialog.getByLabelText('Číslo faktury')).toHaveValue('TEST-123');
});

it('shows the recorded payment date in Prague from a timestamp and leaves the document keyboard-focusable', () => {
  io.invoice.status = 'paid';
  io.invoice.paidAt = '2026-10-15T22:30:01.123456Z';
  render(<InvoiceBillingView scope="mine" />);
  fireEvent.click(screen.getByRole('button', { name: 'Doklady' }));
  expect(screen.getByText('Úhrada 16. 10. 2026')).toBeVisible();
  const doc = document.getElementById('notification-invoice-invoice-1');
  doc?.focus();
  expect(doc).toHaveFocus();
});

it.each(['missing', 'uncertain'])('uses the current invoice for payment and never announces success for a %s server result', async (result) => {
  io.role = 'coo';
  if (result === 'missing') io.paid.mockResolvedValue(null); else io.paid.mockRejectedValue(new Error('Výsledek není potvrzený.'));  render(<InvoiceBillingView />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Zaznamenat přijatou úhradu' })); });
  await vi.waitFor(() => expect(io.paid).toHaveBeenCalledWith(io.invoice.id, { ...io.invoice, contractorProfileId: id(1) }));
  expect(io.success).not.toHaveBeenCalled();
  expect(io.refetch).toHaveBeenCalled();
  expect(io.error).toHaveBeenCalled();
});

it('announces payment only after a confirmed result and authoritative refresh', async () => {
  io.role = 'coo'; io.paid.mockResolvedValue({ ...io.invoice, status: 'paid' });
  let finish!: () => void; io.refetch.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  render(<InvoiceBillingView />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Zaznamenat přijatou úhradu' })); });
  expect(io.success).not.toHaveBeenCalled();
  await act(async () => finish()); expect(io.success).toHaveBeenCalledWith('Úhrada byla zaznamenána.');
});
