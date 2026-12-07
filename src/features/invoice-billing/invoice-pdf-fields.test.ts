import { describe, expect, it } from 'vitest';
import { checkInvoicePdfReferences, readInvoicePdfFields } from './invoice-pdf-fields';

const buyer = { name: 'Ukázkový odběratel s.r.o.', ico: '00000019', dic: 'CZ00000019',
  street: 'Ukázková 1', zip: '110 00', city: 'Praha', country: 'CZ' };
const pdfLines = [
  'FAKTURA č. 2026-031', 'Variabilní symbol: 2026031',
  'Datum vystavení:', '29. 7. 2026', 'Datum splatnosti: 12. 8. 2026',
  'Dodavatel', 'Ukázkový dodavatel', 'IČO: 12345678', 'DIČ: CZ12345678',
  'Odběratel', 'Ukázkový odběratel s. r. o.', 'Ukázková 1, 110 00 Praha', 'IČO 00000019', 'DIČ: CZ00000019',
  'Položky faktury', 'JTI001 · Ploom TEST · Práce na akci', 'Základ DPH: 2 650,00 Kč', 'Celkem k úhradě: 3 206,50 Kč',
];

describe('own invoice PDF fields', () => {
  it('uses explicit labelled values and keeps the taxable base separate from the payable amount', () => {
    expect(readInvoicePdfFields(pdfLines)).toMatchObject({
      invoiceNumber: '2026-031', issueDate: '2026-07-29', dueDate: '2026-08-12',
      baseAmount: 2650, totalAmount: 3206.5,
    });
    expect(checkInvoicePdfReferences(readInvoicePdfFields(pdfLines), buyer, ['JTI001'])).toEqual({
      customer: 'matched', foundJobNumbers: ['JTI001'],
    });
  });

  it('leaves conflicting, invalid and unlabelled values for manual entry', () => {
    expect(readInvoicePdfFields([
      'Číslo faktury: 123', 'Číslo faktury: 456', 'Variabilní symbol: 123', 'Datum plnění: 2026-07-28',
      'Datum vystavení: 31. 2. 2026', 'Splatnost: přijetím', 'Celkem k úhradě: 2 650,00 EUR',
      'Základ DPH: 2 650,00', '2 600 Kč',
    ])).toMatchObject({ invoiceNumber: null, issueDate: null, dueDate: null, baseAmount: null, totalAmount: null });
  });

  it('cannot verify the buyer from supplier details or a different address, or match part of a code', () => {
    const pdf = readInvoicePdfFields(['Dodavatel', buyer.name, buyer.street, '110 00 Praha', 'IČO: 00000019',
      'DIČ: CZ00000019', 'Odběratel', buyer.name, 'Jiná 7, 110 00 Praha', 'IČO: 00000019', 'DIČ: CZ00000019', 'JTI0010']);
    expect(checkInvoicePdfReferences(pdf, buyer, ['JTI001'])).toEqual({ customer: 'unknown', foundJobNumbers: [] });
    const differentIco = readInvoicePdfFields(['Odběratel', buyer.name, 'IČO: 12345678']);
    expect(checkInvoicePdfReferences(differentIco, buyer, [])).toEqual({ customer: 'different', foundJobNumbers: [] });
  });

  it('does not lend the supplier identity to ambiguous columns or use partial amounts', () => {
    const pdf = readInvoicePdfFields(['Dodavatel       Odběratel', buyer.name, buyer.street, '110 00 Praha',
      'IČO: 00000019', 'DIČ: CZ00000019', 'Celkem k úhradě: 99 4 200,00 Kč', 'Celkem k úhradě: 2 650,00 Kč 50,00 Kč']);
    expect(pdf.totalAmount).toBeNull();
    expect(checkInvoicePdfReferences(pdf, buyer, []).customer).toBe('unknown');
  });

  it('keeps the original invoice number and leaves competing currencies for manual entry', () => {
    const pdf = readInvoicePdfFields(['Faktura – daňový doklad FV-Ú-14', 'Celkem k úhradě: 950 Kč', 'Celkem k úhradě: 38 EUR']);
    expect(pdf.invoiceNumber).toBe('FV-Ú-14');
    expect(pdf.totalAmount).toBeNull();
  });

  it('does not claim a match when another buyer block follows the matching buyer', () => {
    const pdf = readInvoicePdfFields([...pdfLines, '', 'Odběratel', 'Jiný odběratel', 'IČO 12345678']);
    expect(checkInvoicePdfReferences(pdf, buyer, []).customer).toBe('unknown');
  });

  it('only confirms a code in the items when its location can be identified', () => {
    const onlyInReference = readInvoicePdfFields(pdfLines.map(line => line.startsWith('JTI001') ? 'Práce na akci' : line)
      .concat('Reference platby: JTI001'));
    expect(checkInvoicePdfReferences(onlyInReference, buyer, ['JTI001'], { lineItemsOnly: true }).foundJobNumbers).toEqual([]);
    expect(checkInvoicePdfReferences(readInvoicePdfFields(pdfLines), buyer, ['JTI001'], { lineItemsOnly: true }).foundJobNumbers).toEqual(['JTI001']);
  });
});
