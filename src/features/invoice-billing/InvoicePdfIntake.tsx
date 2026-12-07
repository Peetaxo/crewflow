import { useId, useRef } from 'react';
import { CheckCircle2, FileText, FileUp } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { formatBillingMoney } from './contract';
import { BillingActionButton } from './BillingActionButton';
import { formatBillingActionMoney, formatBillingDate } from './billing-presentation';
import { checkInvoicePdfReferences, parseInvoicePdfAmount, sameInvoiceAmount, type InvoiceBuyer, type InvoicePdfFields, type InvoicePdfFormFields } from './invoice-pdf-fields';
import styles from './BillingPresentation.module.css';

export interface InvoiceSourceReference {
  id: string;
  eventName: string;
  jobNumber?: string | null;
}

const muted = 'text-[color:var(--nodu-text-soft)]';
const panel = 'space-y-3 rounded-2xl bg-[color:color-mix(in_srgb,var(--nodu-text-soft)_8%,var(--nodu-surface))] p-4';

export function InvoicePdfBasis({ buyer, sourceReports, baseAmount, preliminary = false, selected, report = false }: {
  buyer: InvoiceBuyer;
  sourceReports: readonly InvoiceSourceReference[];
  baseAmount: number | null;
  preliminary?: boolean;
  selected: boolean;
  report?: boolean;
}) {
  const address = [buyer.street, [buyer.zip, buyer.city].filter(Boolean).join(' '), buyer.country !== 'CZ' && buyer.country].filter(Boolean).join(', ');
  const identifiers = [buyer.ico && 'IČO ' + buyer.ico, buyer.dic && 'DIČ ' + buyer.dic].filter(Boolean).join(' · ');
  const facts = <dl className={report ? styles.actionPanel : panel}>
    <div>
      <dt className={muted}>Odběratel</dt>
      <dd className="font-semibold break-words">{buyer.name}</dd>
      {report ? <dd className={muted}>{[address, identifiers].filter(Boolean).join(' · ')}</dd> : <>
        {address && <dd className={muted}>{address}</dd>}
        {identifiers && <dd className={muted}>{identifiers}</dd>}
      </>}
    </div>
    {sourceReports.length > 0 && <div className="border-t border-[color:var(--nodu-border)] pt-3">
      <dt className={muted}>{sourceReports.length === 1 ? 'Text položky' : 'Text položek'}</dt>
      {sourceReports.map(({ id, eventName, jobNumber }) => <dd className="font-semibold break-words" key={id}>
        {[jobNumber, eventName, 'Práce na akci'].filter(Boolean).join(' · ')}
      </dd>)}
    </div>}
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-[color:var(--nodu-border)] pt-3">
      <dt className="font-semibold">{preliminary ? 'Předběžná částka bez DPH' : report ? 'Částka bez DPH' : 'Částka podle podkladu bez DPH'}</dt>
      <dd className="text-xl font-bold tabular-nums">{baseAmount === null ? 'Po schválení výkazu' : report ? formatBillingActionMoney(baseAmount) : formatBillingMoney(baseAmount)}</dd>
    </div>
  </dl>;
  return selected ? <details className="space-y-2">
    <summary className="cursor-pointer font-semibold">Údaje pro vaši fakturu</summary>
    {facts}
  </details> : <section className="space-y-2">
    <h4 className="text-base font-semibold">Údaje pro vaši fakturu</h4>
    {facts}
  </section>;
}

export function InvoicePdfFilePicker({ file, busy = false, onChange, actionTarget }: {
  file: File | null; busy?: boolean; onChange: (file: File) => void; actionTarget?: HTMLElement | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} className="sr-only" aria-label="Originál faktury PDF" type="file" accept="application/pdf,.pdf" tabIndex={-1}
      disabled={busy} onChange={(event) => {
        const next = event.target.files?.[0];
        if (!next) return;
        event.target.value = '';
        onChange(next);
      }} />
    {file ? <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[color:var(--nodu-border)] py-1 pl-3 pr-1">
      <FileText size={18} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1 break-words font-semibold">{file.name}</span>
      <Button type="button" variant="ghost" className="min-h-11" aria-label="Změnit PDF" disabled={busy} onClick={() => input.current?.click()}>Změnit</Button>
    </div> : <BillingActionButton type="button" target={actionTarget} disabled={busy} onClick={() => input.current?.click()}>
      <FileUp aria-hidden="true" /> Vybrat PDF
    </BillingActionButton>}
  </>;
}

export function InvoicePdfCheck({ buyer, sourceReports, baseAmount, fields, preliminary = false, expectedGross }: {
  buyer: InvoiceBuyer;
  sourceReports: readonly InvoiceSourceReference[];
  baseAmount: number | null;
  fields: InvoicePdfFields | null;
  preliminary?: boolean;
  expectedGross?: number | null;
}) {
  const codes = [...new Set(sourceReports.map(report => report.jobNumber).filter((code): code is string => Boolean(code)))];
  const check = fields && checkInvoicePdfReferences(fields, buyer, codes, { lineItemsOnly: expectedGross !== undefined });
  const total = fields?.totalAmount ?? null;
  const net = fields?.baseAmount ?? null;
  const compared = net ?? total;
  const consistent = compared !== null && baseAmount !== null && sameInvoiceAmount(compared, baseAmount);
  const basis = preliminary ? 'předběžné částce' : 'podkladu';
  if (expectedGross !== undefined) {
    const grossMatches = total !== null && expectedGross !== null && sameInvoiceAmount(total, expectedGross);
    const referencesMatch = check?.customer === 'matched' && codes.length > 0 && check.foundJobNumbers.length === codes.length;
    return <section className={styles.actionGroup}>
      <h4>Kontrola proti podkladu</h4>
      <div className={styles.actionPanel}>
        <dl className={styles.actionFacts}>
          <div><dt>Odběratel</dt><dd>{check?.customer === 'matched' ? buyer.name : check?.customer === 'different'
            ? 'Údaje se liší od podkladu' : 'Ověřte v PDF'}</dd></div>
          {codes.length > 0 && <div><dt>{codes.length === 1 ? 'Kód v položce' : 'Kódy v položkách'}</dt>
            <dd>{codes.map(code => <span key={code}>{code}{!check?.foundJobNumbers.includes(code) && <small> · ověřte v PDF</small>}</span>)}</dd>
          </div>}
          {net !== null && <div><dt>Základ bez DPH v PDF</dt><dd>{formatBillingActionMoney(net)}</dd></div>}
          <div className={styles.actionTotal}><dt>Částka v PDF</dt><dd>{total === null ? 'K doplnění' : formatBillingActionMoney(total)}</dd></div>
        </dl>
        {referencesMatch && consistent && grossMatches && <p className={styles.actionMatch}>
          <CheckCircle2 size={16} aria-hidden="true" /> Údaje odpovídají podkladu
        </p>}
      </div>
    </section>;
  }
  return <section className="space-y-2">
    <h4 className="text-base font-semibold">{preliminary ? 'Kontrola proti výkazu' : 'Kontrola proti podkladu'}</h4>
    <div className={panel}>
      {check?.customer === 'matched' ? <p className="font-semibold text-[color:var(--nodu-success-text)]">Údaje odběratele odpovídají podkladu.</p>
        : <p>{check?.customer === 'different' ? 'IČO nebo DIČ odběratele se liší od podkladu.' : 'Odběratele ověřte v PDF.'}</p>}
      {codes.length > 0 && <ul className="space-y-1">
        {codes.map((code) => <li key={code} className="break-words">
          <strong>{code}</strong> · {check?.foundJobNumbers.includes(code) ? 'nalezeno v textu PDF' : 'ověřte v položce PDF'}
        </li>)}
      </ul>}
      <dl className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <dt className="font-semibold">Částka k úhradě v PDF</dt>
          <dd className="text-lg font-bold tabular-nums">{total === null ? 'K doplnění' : formatBillingMoney(total)}</dd>
        </div>
        {net !== null && <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <dt>Základ bez DPH v PDF</dt><dd className="font-semibold tabular-nums">{formatBillingMoney(net)}</dd>
        </div>}
      </dl>
      {compared !== null && baseAmount !== null && <p className={consistent ? 'text-[color:var(--nodu-success-text)]' : 'text-[color:var(--nodu-warning-text)]'}>
        {net === null ? 'Částka k úhradě' : 'Základ bez DPH'} {consistent ? 'odpovídá' : 'se liší od'} {consistent ? basis : preliminary ? 'předběžné částky' : 'podkladu'}.
      </p>}
    </div>
  </section>;
}

export function InvoicePdfEditableFields({ values, onChange, busy = false, reading, early = false, recognized, editing = false }: {
  values: InvoicePdfFormFields;
  onChange: (field: keyof InvoicePdfFormFields, value: string) => void;
  busy?: boolean;
  reading: boolean;
  early?: boolean;
  recognized?: InvoicePdfFormFields;
  editing?: boolean;
}) {
  const id = useId();
  const review = Boolean(recognized);
  const fields: { field: keyof InvoicePdfFormFields; label: string; type?: 'date'; inputMode?: 'decimal'; maxLength?: number }[] = [
    { field: 'invoiceNumber', label: early ? 'Číslo originální faktury' : 'Číslo faktury', maxLength: 120 },
    { field: 'issueDate', label: 'Datum vystavení', type: 'date' },
    { field: 'dueDate', label: early ? 'Datum splatnosti' : 'Splatnost', type: 'date' },
    { field: 'totalAmount', label: early ? 'Celková částka (Kč)' : 'Celková částka v PDF (Kč)', inputMode: 'decimal' },
  ];
  return <fieldset disabled={busy} className={review ? styles.reviewFields : 'grid min-w-0 gap-3 sm:grid-cols-2'}>
    <legend className="mb-2 text-base font-semibold">{review ? 'Načteno z PDF' : 'Údaje z originálu'}</legend>
    {fields.map(({ field, label, ...input }) => {
      const missing = !reading && !values[field];
      if (recognized?.[field] && !editing && !missing) {
        const amount = field === 'totalAmount' ? parseInvoicePdfAmount(values[field]) : null;
        if (amount !== null && values[field] === recognized[field]) return null;
        return <div className={styles.reviewFieldValue} key={field}>
          <span>{label}</span><strong>{amount !== null ? formatBillingMoney(amount) : input.type === 'date' ? formatBillingDate(values[field]) : values[field]}</strong>
        </div>;
      }
      return <div key={field} className="grid min-w-0 gap-1">
        <div className={review ? styles.reviewFieldValue : undefined}>
          <label className="font-medium" htmlFor={id + field}>{label}</label>
          {review && missing && <span className={`${styles.badge} ${styles.warning}`}>Doplnit</span>}
        </div>
        <Input {...input} id={id + field} value={values[field]} aria-describedby={missing ? id + field + '-missing' : undefined}
          className={missing ? 'border-[color:var(--nodu-warning-border)]' : undefined}
          onChange={(event) => onChange(field, event.target.value)} />
        {missing && <p id={id + field + '-missing'} className={'text-xs ' + muted}>
          {review && field === 'dueDate' ? 'Datum splatnosti se nepodařilo spolehlivě přečíst. Doplňte ho podle PDF.' : 'Doplňte podle PDF.'}
        </p>}
      </div>;
    })}
  </fieldset>;
}
