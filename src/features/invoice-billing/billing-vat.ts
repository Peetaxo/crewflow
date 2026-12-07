import type { BillingStatement } from './contract';

export const DOMESTIC_CREW_VAT_RATE = 21;
const czechCountryNames = new Set(['cz', 'česko', 'česká republika', 'cesko', 'ceska republika', 'czech republic', 'czechia']);

export function calculateDomesticCrewVat(baseAmount: number) {
  const baseCents = Math.round(baseAmount * 100);
  const vatCents = Math.round(baseCents * DOMESTIC_CREW_VAT_RATE / 100);
  return { base: baseCents / 100, vat: vatCents / 100, total: (baseCents + vatCents) / 100 };
}

export function domesticCrewVatProblem(statement: BillingStatement, taxableSupplyDate = statement.previewTaxableSupplyDate) {
  const { supplierSnapshot, customerSnapshot } = statement;
  if ([supplierSnapshot.billingCountry, customerSnapshot.country].some(country => !czechCountryNames.has(country.trim().toLowerCase()))) {
    return 'Tento režim DPH je určen pro tuzemská plnění.';
  }
  const czechDic = /^CZ\d{8,10}$/i;
  if (!czechDic.test(supplierSnapshot.dic?.replace(/\s/g, '') ?? '')) {
    return 'Doplňte české DIČ v nastavení fakturace a obnovte podklad.';
  }
  const buyerDic = customerSnapshot.dic?.replace(/\s/g, '');
  if (buyerDic && !czechDic.test(buyerDic)) return 'Odběratel musí mít v podkladu platný formát českého DIČ.';
  if (!taxableSupplyDate) return 'Doplňte datum uskutečnění zdanitelného plnění.';
  if (statement.totalAmount <= 0) return 'Podklad pro fakturu s DPH musí mít kladnou částku.';
  return null;
}
