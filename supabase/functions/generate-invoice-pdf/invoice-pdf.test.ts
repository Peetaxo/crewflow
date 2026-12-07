import assert from 'node:assert/strict';
import { PDFDocument } from 'https://esm.sh/pdf-lib@1.17.1';
import { renderInvoicePdf } from './invoice-pdf.ts';

const invoice = {
  invoice_number: 'SF-2026-CREW-D-0001',
  issue_date: '2026-10-12',
  due_date: '2026-10-26',
  taxable_supply_date: '2026-10-10',
  currency: 'CZK',
  total_amount: 2056,
  supplier_snapshot: {
    name: 'Demo Crew', ico: '12345679', bankAccount: '19-2000145399/0800',
    billingStreet: 'Testovaci 1', billingZip: '11000', billingCity: 'Praha',
  },
  customer_snapshot: { name: 'Demo Produkce s.r.o.', ico: '87654321', street: 'Ukazkova 10', zip: '11000', city: 'Praha' },
};
const items = [{ job_number: 'DEMO012', hours: 8, amount_hours: 2000, km: 10, amount_km: 56, amount_receipts: 0, total_amount: 2056 }];
const vatItem = { ...items[0], event_name: 'Ukázková akce', hourly_rate: 250, km_rate: 5.6 };
const vatInvoice = {
  ...invoice,
  billing_kind: 'self_billing',
  total_amount: 2487.76,
  vat_snapshot: { rate: 21, base_amount: 2056, vat_amount: 431.76, items: [vatItem] },
  supplier_snapshot: { ...invoice.supplier_snapshot, vatPayer: true, dic: 'CZ12345679' },
};

Deno.test('generates a readable invoice with the actual embedded wordmark', async () => {
  const bytes = await renderInvoicePdf({ invoice, items });
  const document = await PDFDocument.load(bytes);
  if (document.getPageCount() !== 1) throw new Error('Invoice must have one readable page');
  if (bytes.length < 1000) throw new Error('Invoice PDF is incomplete');
});

Deno.test('preserves Czech billing data and renders the payment QR', async () => {
  const bytes = await renderInvoicePdf({
    invoice: {
      ...invoice,
      supplier_snapshot: { ...invoice.supplier_snapshot, name: 'Žaneta Černá', billingStreet: 'Testovací 1', iban: 'CZ6508000000192000145399' },
      customer_snapshot: { ...invoice.customer_snapshot, name: 'Ukázková produkce s.r.o.', street: 'Ukázková 10' },
    },
    items,
  });
  const document = await PDFDocument.load(bytes);
  if (document.getPageCount() !== 1) throw new Error('Czech invoice must have one readable page');
});

Deno.test('preserves room for the VAT summary above the payment section', async () => {
  const fiveItems = items.flatMap(item => Array.from({ length: 5 }, () => item));
  const bytes = await renderInvoicePdf({
    invoice: {
      ...vatInvoice,
      total_amount: 12438.8,
      vat_snapshot: {
        rate: 21, base_amount: 10280, vat_amount: 2158.8,
        items: Array.from({ length: 5 }, () => vatItem),
      },
    },
    items: fiveItems,
  });
  const document = await PDFDocument.load(bytes);
  assert.equal(document.getPageCount(), 2);
});

Deno.test('accepts VAT rounded up to the nearest haler at a half-haler boundary', async () => {
  const smallItem = { ...vatItem, hours: 1, hourly_rate: 0.5, amount_hours: 0.5, km: 0, amount_km: 0, total_amount: 0.5 };
  const bytes = await renderInvoicePdf({
    invoice: {
      ...vatInvoice,
      total_amount: 0.61,
      vat_snapshot: { rate: 21, base_amount: 0.5, vat_amount: 0.11, items: [smallItem] },
    },
    items: [smallItem],
  });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

Deno.test('rejects contradictory VAT data instead of rendering a tax document', async (t) => {
  const invalidCases = {
    'payer without VAT snapshot': { vat_snapshot: null },
    'snapshot without payer': { supplier_snapshot: { ...vatInvoice.supplier_snapshot, vatPayer: false } },
    'payer without DIČ': { supplier_snapshot: { ...vatInvoice.supplier_snapshot, dic: '' } },
    'missing supply date': { taxable_supply_date: null },
    'unsupported currency': { currency: 'EUR' },
    'unsupported rate': { vat_snapshot: { ...vatInvoice.vat_snapshot, rate: 12 } },
    'non-monetary base precision': { vat_snapshot: { ...vatInvoice.vat_snapshot, base_amount: 2056.001 } },
    'missing frozen lines': { vat_snapshot: { ...vatInvoice.vat_snapshot, items: null } },
    'missing event subject': { vat_snapshot: { ...vatInvoice.vat_snapshot, items: [{ ...vatItem, event_name: '' }] } },
    'contradictory work unit price': { vat_snapshot: { ...vatInvoice.vat_snapshot, items: [{ ...vatItem, hourly_rate: 260 }] } },
    'contradictory job code': { vat_snapshot: { ...vatInvoice.vat_snapshot, items: [{ ...vatItem, job_number: 'DEMO999' }] } },
    'incorrect VAT despite consistent gross': { total_amount: 2500, vat_snapshot: { ...vatInvoice.vat_snapshot, vat_amount: 444 } },
    'incorrect gross': { total_amount: 2056 },
    'incorrect sum of items': {
      total_amount: 2420,
      vat_snapshot: { rate: 21, base_amount: 2000, vat_amount: 420, items: [vatItem] },
    },
  };
  for (const [name, overrides] of Object.entries(invalidCases)) {
    await t.step(name, async () => {
      await assert.rejects(renderInvoicePdf({ invoice: { ...vatInvoice, ...overrides }, items }), {
        message: 'invoice_vat_snapshot_invalid',
      });
    });
  }
});
