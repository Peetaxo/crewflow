import { useId, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { BillingActionButton } from './BillingActionButton';
import { BillingActionEvent } from './BillingActionEvent';
import { billingDate, formatBillingMoney, type BillingStatement } from './contract';
import { formatBillingDate } from './billing-presentation';
import { calculateDomesticCrewVat, domesticCrewVatProblem, DOMESTIC_CREW_VAT_RATE } from './billing-vat';
import { InvoicePdfBasis, InvoicePdfCheck, InvoicePdfEditableFields, InvoicePdfFilePicker } from './InvoicePdfIntake';
import {
  emptyInvoicePdfFields, hasDistinctInvoiceGross, invoicePdfFormValues, isFutureInvoiceDate, parseInvoicePdfAmount,
  sameInvoiceAmount, type InvoicePdfFormFields,
} from './invoice-pdf-fields';
import { makeBillingCommand, type BillingCommand } from './service';
import { useInvoicePdfRead } from './useInvoicePdfRead';
import styles from './BillingPresentation.module.css';
import pdfStyles from './InvoicePdfIntake.module.css';

export function BillingUploadForm({ statement, busy, onCommand, actionTarget }: {
  statement: BillingStatement;
  busy: boolean;
  onCommand: (command: BillingCommand) => void;
  actionTarget?: HTMLElement | null;
}) {
  const formId = useId();
  const inReport = actionTarget !== undefined;
  const [editing, setEditing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [values, setValues] = useState(emptyInvoicePdfFields);
  const [vatDocument, setVatDocument] = useState(false);
  const [taxableSupplyDate, setTaxableSupplyDate] = useState('');
  const edited = useRef(new Set<keyof InvoicePdfFormFields | 'taxableSupplyDate'>());
  const validFile = file?.type === 'application/pdf' && file.size > 0 && file.size <= 5 * 1024 * 1024;
  const read = useInvoicePdfRead(validFile ? file : null, (source, fields) => {
    if (source !== file) return;
    const extracted = invoicePdfFormValues(fields);
    if (!edited.current.has('taxableSupplyDate')) setTaxableSupplyDate(fields.taxableSupplyDate ?? '');
    const changed = (Object.keys(extracted) as (keyof InvoicePdfFormFields)[]).filter(field => edited.current.has(field));
    setValues(current => {
      for (const field of changed) extracted[field] = current[field];
      return extracted;
    });
  });
  const readFields = read.status === 'ready' ? read.fields : null;
  const baseAmount = statement.financialVerified ? statement.totalAmount : null;
  const amount = parseInvoicePdfAmount(values.totalAmount);
  const net = readFields?.baseAmount ?? null;
  const tax = vatDocument && baseAmount !== null ? calculateDomesticCrewVat(baseAmount) : null;
  const vatProblem = vatDocument ? domesticCrewVatProblem(statement) : null;
  const expectedGross = vatProblem ? null : tax?.total ?? baseAmount;
  const taxDayValid = billingDate.safeParse(taxableSupplyDate).success && taxableSupplyDate === statement.previewTaxableSupplyDate
    && taxableSupplyDate <= values.issueDate;
  const amountMismatch = vatDocument
    ? tax !== null && (net !== null && !sameInvoiceAmount(tax.base, net) || amount !== null && !sameInvoiceAmount(tax.total, amount))
    : hasDistinctInvoiceGross(readFields) || baseAmount !== null && amount !== null && !sameInvoiceAmount(baseAmount, amount);
  const datesValid = billingDate.safeParse(values.issueDate).success && billingDate.safeParse(values.dueDate).success
    && !values.issueDate.startsWith('0000') && values.dueDate >= values.issueDate;
  const futureVatIssueDate = vatDocument && isFutureInvoiceDate(values.issueDate);
  const valid = validFile && read.status !== 'reading' && Boolean(values.invoiceNumber.trim())
    && [...values.invoiceNumber.trim()].length <= 120 && datesValid && amount !== null && baseAmount !== null && !amountMismatch
    && (!vatDocument || (!vatProblem && taxDayValid && !futureVatIssueDate));
  const reference = {
    buyer: { ...statement.customerSnapshot, name: statement.customerSnapshot.name || '' },
    sourceReports: statement.financialSnapshot.reports.map(({ timelogId, eventName, jobNumber }) => ({ id: timelogId, eventName, jobNumber })),
    baseAmount,
  };
  const recognized = readFields ? invoicePdfFormValues(readFields) : emptyInvoicePdfFields;
  return <form id={formId} className={inReport ? styles.actionStep : 'grid gap-4 text-sm'} aria-label="Nahrát vlastní PDF" onSubmit={(event) => {
    event.preventDefault();
    if (!busy && valid && file) onCommand(makeBillingCommand({
      kind: 'upload', statementId: statement.id, expectedUpdatedAt: statement.updatedAt, file,
      invoiceNumber: values.invoiceNumber.trim(), issueDate: values.issueDate, dueDate: values.dueDate,
      ...(vatDocument && { vat: { taxableSupplyDate, totalAmount: amount } }),
    }));
  }}>
    {inReport && <BillingActionEvent statement={statement} />}
    {!file && <InvoicePdfBasis {...reference} selected={false} report={inReport} />}
    {!file && <div className={pdfStyles.fileNote}>
      <h4 className="text-base font-semibold">Originál faktury</h4>
      <p className="text-[color:var(--nodu-text-soft)]">Vyberte PDF do 5 MiB. Načtené údaje pak zkontrolujte podle faktury.</p>
      {statement.status === 'document_returned' && <p className="text-[color:var(--nodu-text-soft)]">Původní verze zůstane v historii.</p>}
    </div>}
    <InvoicePdfFilePicker file={file} busy={busy} actionTarget={actionTarget} onChange={(next) => {
      edited.current.clear();
      setEditing(false);
      setValues(emptyInvoicePdfFields);
      setVatDocument(false);
      setTaxableSupplyDate('');
      setFile(next);
    }} />
    {file && !validFile && <p role="alert" className="text-[color:var(--nodu-error-text)]">Vyberte platný soubor PDF do 5 MiB.</p>}
    {validFile && <>
      {read.status === 'reading' && <p role="status">Načítáme údaje z PDF…</p>}
      {read.status === 'manual' && <p role="status">Údaje se nepodařilo načíst. Vyplňte údaje podle originálu.</p>}
      {read.status !== 'reading' && <InvoicePdfCheck {...reference} fields={readFields}
        expectedGross={inReport ? expectedGross : undefined} />}
      {(!inReport || read.status !== 'reading') && <InvoicePdfEditableFields values={values} busy={busy} reading={read.status === 'reading'}
        recognized={inReport ? recognized : undefined} editing={editing} onChange={(field, value) => {
          edited.current.add(field);
          setValues(current => ({ ...current, [field]: value }));
        }} />}
      {inReport && Object.values(recognized).some(Boolean) && <Button type="button" className={styles.editReadFields} variant="link"
        aria-expanded={editing} disabled={busy} onClick={() => setEditing(current => !current)}>
        {editing ? 'Zobrazit přehled údajů' : 'Upravit načtené údaje'}
      </Button>}
      {values.issueDate && values.dueDate && !datesValid && <p role="alert">Splatnost musí být nejdříve v den vystavení.</p>}
      <div className="space-y-2 border-t border-[color:var(--nodu-border)] pt-3">
        <label className="flex min-h-10 items-center gap-2 font-semibold">
          <input type="checkbox" className="size-4 accent-[color:var(--nodu-accent)]" checked={vatDocument} disabled={busy}
            onChange={(event) => setVatDocument(event.target.checked)} />
          Doklad s {DOMESTIC_CREW_VAT_RATE} % DPH
        </label>
        {vatDocument && <>
          {vatProblem && <p role="alert">{vatProblem}</p>}
          {tax && <p>Částka podle podkladu s DPH <strong>{formatBillingMoney(tax.total)}</strong></p>}
          <label className="grid gap-1 font-medium">Datum uskutečnění zdanitelného plnění (DUZP)
            <Input type="date" disabled={busy} value={taxableSupplyDate} onChange={(event) => {
              edited.current.add('taxableSupplyDate');
              setTaxableSupplyDate(event.target.value);
            }} />
          </label>
          {statement.previewTaxableSupplyDate && <p className="text-[color:var(--nodu-text-soft)]">
            DUZP podle podkladu je {formatBillingDate(statement.previewTaxableSupplyDate)}. Zkontrolujte ho v PDF.
          </p>}
          {taxableSupplyDate && !taxDayValid && <p role="alert">DUZP musí odpovídat podkladu a být nejpozději v den vystavení.</p>}
          {futureVatIssueDate && <p role="alert">Datum vystavení dokladu s DPH nesmí být v budoucnosti.</p>}
        </>}
      </div>
      {amountMismatch && <p role="alert" className="text-[color:var(--nodu-warning-text)]">
        {vatDocument ? 'Základ bez DPH nebo celková částka neodpovídá podkladu. Zkontrolujte originál.' :
          'Nahrání do tohoto podkladu nyní vyžaduje shodnou celkovou částku a částku podle podkladu. Pokud jde o fakturu s DPH, označte doklad s DPH.'}
      </p>}
    </>}
    {file && <InvoicePdfBasis {...reference} selected report={inReport} />}
    {file && (inReport || validFile) && <BillingActionButton target={actionTarget} type="submit" form={formId} disabled={busy || !valid}>
      <Send aria-hidden="true" /> Odeslat PDF ke kontrole
    </BillingActionButton>}
  </form>;
}
