import { useId, useRef } from 'react';
import { FileText, FileUp } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { formatBillingMoney } from './contract';
import { checkInvoicePdfReferences, sameInvoiceAmount, type InvoiceBuyer, type InvoicePdfFields, type InvoicePdfFormFields } from './invoice-pdf-fields';

export interface InvoiceSourceReference {
  id: string;
  eventName: string;
  jobNumber?: string | null;
}

const muted = 'text-[color:var(--nodu-text-soft)]';
const panel = 'space-y-3 rounded-2xl bg-[color:color-mix(in_srgb,var(--nodu-text-soft)_8%,var(--nodu-surface))] p-4';

export function InvoicePdfBasis({ buyer, sourceReports, baseAmount, preliminary = false, selected }: {
  buyer: InvoiceBuyer;
  sourceReports: readonly InvoiceSourceReference[];
  baseAmount: number | null;
  preliminary?: boolean;
  selected: boolean;
}) {
  const address = [buyer.street, [buyer.zip, buyer.city].filter(Boolean).join(' '), buyer.country !== 'CZ' && buyer.country].filter(Boolean).join(', ');
  const identifiers = [buyer.ico && 'IČO ' + buyer.ico, buyer.dic && 'DIČ ' + buyer.dic].filter(Boolean).join(' · ');
  const facts = <dl className={panel}>
    <div>
      <dt className={muted}>Odběratel</dt>
      <dd className="font-semibold break-words">{buyer.name}</dd>
      {address && <dd className={muted}>{address}</dd>}
      {identifiers && <dd className={muted}>{identifiers}</dd>}
    </div>
    {sourceReports.length > 0 && <div className="border-t border-[color:var(--nodu-border)] pt-3">
      <dt className={muted}>{sourceReports.length === 1 ? 'Text položky' : 'Text položek'}</dt>
      {sourceReports.map(({ id, eventName, jobNumber }) => <dd className="font-semibold break-words" key={id}>
        {[jobNumber, eventName, 'Práce na akci'].filter(Boolean).join(' · ')}
      </dd>)}
    </div>}
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-[color:var(--nodu-border)] pt-3">
      <dt className="font-semibold">{preliminary ? 'Předběžná částka bez DPH' : 'Částka podle podkladu bez DPH'}</dt>
      <dd className="text-xl font-bold tabular-nums">{baseAmount === null ? 'Po schválení výkazu' : formatBillingMoney(baseAmount)}</dd>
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

export function InvoicePdfFilePicker({ file, busy = false, onChange }: { file: File | null; busy?: boolean; onChange: (file: File) => void }) {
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
    </div> : <Button type="button" className="min-h-11 w-full !text-[color:var(--nodu-text)]" disabled={busy} onClick={() => input.current?.click()}>
      <FileUp aria-hidden="true" /> Vybrat PDF
    </Button>}
  </>;
}

export function InvoicePdfCheck({ buyer, sourceReports, baseAmount, fields, preliminary = false }: {
  buyer: InvoiceBuyer;
  sourceReports: readonly InvoiceSourceReference[];
  baseAmount: number | null;
  fields: InvoicePdfFields | null;
  preliminary?: boolean;
}) {
  const codes = [...new Set(sourceReports.map(report => report.jobNumber).filter((code): code is string => Boolean(code)))];
  const check = fields && checkInvoicePdfReferences(fields, buyer, codes);
  const total = fields?.totalAmount ?? null;
  const net = fields?.baseAmount ?? null;
  const compared = net ?? total;
  const consistent = compared !== null && baseAmount !== null && sameInvoiceAmount(compared, baseAmount);
  const basis = preliminary ? 'předběžné částce' : 'podkladu';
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

export function InvoicePdfEditableFields({ values, onChange, busy = false, reading, early = false }: {
  values: InvoicePdfFormFields;
  onChange: (field: keyof InvoicePdfFormFields, value: string) => void;
  busy?: boolean;
  reading: boolean;
  early?: boolean;
}) {
  const id = useId();
  const fields: { field: keyof InvoicePdfFormFields; label: string; type?: 'date'; inputMode?: 'decimal'; maxLength?: number }[] = [
    { field: 'invoiceNumber', label: early ? 'Číslo originální faktury' : 'Číslo faktury', maxLength: 120 },
    { field: 'issueDate', label: 'Datum vystavení', type: 'date' },
    { field: 'dueDate', label: early ? 'Datum splatnosti' : 'Splatnost', type: 'date' },
    { field: 'totalAmount', label: early ? 'Celková částka (Kč)' : 'Celková částka v PDF (Kč)', inputMode: 'decimal' },
  ];
  return <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
    <legend className="mb-2 text-base font-semibold">Údaje z originálu</legend>
    {fields.map(({ field, label, ...input }) => {
      const missing = !reading && !values[field];
      return <div key={field} className="grid min-w-0 gap-1">
        <label className="font-medium" htmlFor={id + field}>{label}</label>
        <Input {...input} id={id + field} value={values[field]} aria-describedby={missing ? id + field + '-missing' : undefined}
          className={missing ? 'border-[color:var(--nodu-warning-border)]' : undefined}
          onChange={(event) => onChange(field, event.target.value)} />
        {missing && <p id={id + field + '-missing'} className={'text-xs ' + muted}>Doplňte podle PDF.</p>}
      </div>;
    })}
  </fieldset>;
}
