import { billingDate } from './contract';

export interface InvoiceBuyer {
  name: string;
  ico?: string | null;
  dic?: string | null;
  street?: string | null;
  zip?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface InvoicePdfFields {
  invoiceNumber: string | null;
  issueDate: string | null;
  dueDate: string | null;
  taxableSupplyDate: string | null;
  baseAmount: number | null;
  totalAmount: number | null;
  buyerLines: string[];
  lines: string[];
}

export interface InvoicePdfFormFields {
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  totalAmount: string;
}

export const emptyInvoicePdfFields: InvoicePdfFormFields = { invoiceNumber: '', issueDate: '', dueDate: '', totalAmount: '' };
export const parseInvoicePdfAmount = (value: string) => {
  const amount = value.trim().replace(',', '.');
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(amount) ? Number(amount) : null;
};
export const invoicePdfFormValues = (fields: InvoicePdfFields): InvoicePdfFormFields => ({
  invoiceNumber: fields.invoiceNumber ?? '',
  issueDate: fields.issueDate ?? '',
  dueDate: fields.dueDate ?? '',
  totalAmount: fields.totalAmount?.toFixed(2) ?? '',
});
export const sameInvoiceAmount = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);
export const hasDistinctInvoiceGross = (fields: InvoicePdfFields | null) =>
  fields?.baseAmount != null && fields.totalAmount != null && !sameInvoiceAmount(fields.baseAmount, fields.totalAmount);
const pragueDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' });
export const isFutureInvoiceDate = (value: string) => value > pragueDate.format(new Date());

const normalizeSpace = (value: string) => value.replace(/\s+/g, ' ').trim();
const plain = (value: string) => normalizeSpace(value.normalize('NFKD').replace(/\p{M}/gu, ''));

function readUnique<T>(lines: string[], label: RegExp, parse: (value: string) => T | null, requireAll = false): T | null {
  const values = new Set<T>();
  for (const [index, line] of lines.entries()) {
    const match = label.exec(line);
    if (!match) continue;
    const value = parse(match[1] || lines[index + 1] || '');
    if (value === null && requireAll) return null;
    if (value !== null) values.add(value);
  }
  return values.size === 1 ? [...values][0] : null;
}

function calendarDate(value: string) {
  const czech = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?$/.exec(value);
  const normalized = czech ? [czech[3], czech[2].padStart(2, '0'), czech[1].padStart(2, '0')].join('-') : value;
  return !normalized.startsWith('0000') && billingDate.safeParse(normalized).success ? normalized : null;
}

function czechMoney(value: string) {
  const currency = /^(?:(?:CZK|Kc)\s*(.+)|(.+?)\s*(?:CZK|Kc))$/i.exec(value);
  if (!currency) return null;
  const number = currency[1] ?? currency[2];
  if (/^\d{1,10}(?:[.,]\d{1,2})?$/.test(number)) return Number(number.replace(',', '.'));
  const noSpaces = number.replace(/ /g, '');
  if (/^\d{1,3}(?: \d{3}){1,3}(?:[.,]\d{1,2})?$/.test(number) && noSpaces.split(/[.,]/)[0].length <= 10) {
    return Number(noSpaces.replace(',', '.'));
  }
  const noDots = number.replace(/\./g, '');
  if (/^\d{1,3}(?:\.\d{3}){1,3},\d{1,2}$/.test(number) && noDots.split(',')[0].length <= 10) {
    return Number(noDots.replace(',', '.'));
  }
  return null;
}

export function readInvoicePdfFields(rawLines: string[]): InvoicePdfFields {
  const lines = rawLines.map(plain);
  const buyerHeader = /^(?:odberatel|zakaznik)(?:\s*:\s*(.*))?$/i;
  const buyerIndices = lines.flatMap((line, index) => buyerHeader.test(line) && !/\b(?:dodavatel|vystavitel)\b/i.test(line) ? [index] : []);
  const buyerLines: string[] = [];
  if (buyerIndices.length === 1) {
    const [buyerIndex] = buyerIndices;
    const inline = buyerHeader.exec(lines[buyerIndex])?.[1];
    if (inline) buyerLines.push(inline);
    for (const line of lines.slice(buyerIndex + 1, buyerIndex + 10)) {
      if (!line || /^(?:dodavatel|vystavitel|odberatel|zakaznik|polozky?|datum|variabilni|popis|celkem|splatnost)\b/i.test(line)) break;
      buyerLines.push(line);
    }
  }
  return {
    invoiceNumber: readUnique(rawLines.map(normalizeSpace),
      /^(?:[čc][íi]slo\s+(?:faktury|dokladu)|(?:faktura\b(?:\s*[-–]\s*da[ňn]ov[ýy] doklad)?|da[ňn]ov[ýy] doklad)(?:\s+[čc]\.?)?)\s*:?\s*(.*)$/iu,
      (value) => /^(?=.*\d)[\p{L}\d][\p{L}\d./_-]{0,119}$/u.test(value) ? value : null),
    issueDate: readUnique(lines, /^(?:datum\s+vystaveni|vystaveno)\b\s*:?\s*(.*)$/i, calendarDate),
    dueDate: readUnique(lines, /^(?:datum\s+splatnosti|splatnost|splatne\s+do)\b\s*:?\s*(.*)$/i, calendarDate),
    taxableSupplyDate: readUnique(lines, /^(?:duzp|datum\s+(?:uskutecneni\s+zdanitelneho\s+plneni|zdanitelneho\s+plneni|plneni))\b\s*:?\s*(.*)$/i, calendarDate),
    baseAmount: readUnique(lines, /^(?:zaklad\s+(?:dane|dph)|(?:celkem|celkova\s+castka)\s+bez\s+dph)\b\s*:?\s*(.*)$/i, czechMoney, true),
    totalAmount: readUnique(lines, /^(?:celkem\s+k\s+uhrade|(?:celkova\s+)?castka\s+k\s+uhrade|k\s+uhrade|celkem\s+(?:s|vcetne)\s+dph)\b\s*:?\s*(.*)$/i, czechMoney, true),
    buyerLines,
    lines,
  };
}

const identityWords = (value: string) => plain(value).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\b([0-9]{3})\s+([0-9]{2})\b/g, '$1$2').replace(/\s+/g, ' ').trim();
const compactIdentity = (value: string) => identityWords(value).replace(/ /g, '');

export function checkInvoicePdfReferences(fields: InvoicePdfFields, buyer: InvoiceBuyer, jobNumbers: string[], { lineItemsOnly = false } = {}) {
  const ico = readUnique(fields.buyerLines, /^(?:ico|ic)\b\s*:?\s*(.*)$/i, (value) => {
    const digits = value.replace(/ /g, '');
    return /^\d{8}$/.test(digits) ? digits : null;
  }, true);
  const dic = readUnique(fields.buyerLines, /^dic\b\s*:?\s*(.*)$/i,
    (value) => /^[A-Z]{2}[A-Z0-9]{7,13}$/.test(compactIdentity(value)) ? compactIdentity(value) : null, true);
  const expectedIco = compactIdentity(buyer.ico ?? '');
  const expectedDic = compactIdentity(buyer.dic ?? '');
  const street = identityWords(buyer.street ?? '');
  const postcodeAndCity = identityWords([buyer.zip, buyer.city].filter(Boolean).join(' '));
  const buyerAddress = fields.buyerLines.map(identityWords);
  const hasIdentity = Boolean(expectedIco && expectedIco === ico && (!expectedDic || expectedDic === dic));
  const hasName = fields.buyerLines.some((line) => compactIdentity(line) === compactIdentity(buyer.name));
  const hasAddress = Boolean(street && buyer.zip && buyer.city && (buyerAddress.includes(street + ' ' + postcodeAndCity)
    || buyerAddress.includes(street) && buyerAddress.includes(postcodeAndCity)));
  const different = Boolean(expectedIco && ico && expectedIco !== ico || expectedDic && dic && expectedDic !== dic);
  const customer = different ? 'different' : hasIdentity && hasName && hasAddress && (!buyer.country || buyer.country === 'CZ') ? 'matched' : 'unknown';
  const itemHeading = /^(?:(?:fakturovane )?polozky(?: faktury)?|popis polozky)\s*:?$/i;
  const totalsHeading = /^(?:celkem|zaklad|soucet|k uhrade|dph|splatnost|platebni udaje|variabilni symbol)\b/i;
  const itemStart = lineItemsOnly ? fields.lines.findIndex(line => itemHeading.test(line)) : -1;
  const itemEnd = itemStart < 0 ? -1 : fields.lines.findIndex((line, index) => index > itemStart && totalsHeading.test(line));
  const itemLines = itemStart < 0 ? [] : fields.lines.slice(itemStart + 1, itemEnd < 0 ? undefined : itemEnd);
  const text = (lineItemsOnly ? itemLines : fields.lines).join('\n');
  const foundJobNumbers = [...new Set(jobNumbers)].filter((code) => {
    const escaped = plain(code).replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
    return Boolean(escaped && new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?=$|[^\\p{L}\\p{N}])', 'iu').test(text));
  });
  return { customer, foundJobNumbers };
}
