import { useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { formatBillingDate } from '../invoice-billing/billing-presentation';
import { calculateDomesticCrewVat, DOMESTIC_CREW_VAT_RATE } from '../invoice-billing/billing-vat';
import { formatBillingMoney } from '../invoice-billing/contract';
import {
  InvoicePdfBasis, InvoicePdfCheck, InvoicePdfEditableFields, InvoicePdfFilePicker, type InvoiceSourceReference,
} from '../invoice-billing/InvoicePdfIntake';
import { emptyInvoicePdfFields, hasDistinctInvoiceGross, invoicePdfFormValues, type InvoicePdfFormFields } from '../invoice-billing/invoice-pdf-fields';
import { useInvoicePdfRead } from '../invoice-billing/useInvoicePdfRead';
import { shiftInvoicePdfError } from './shift-invoice-attachment';
import type { useShiftInvoiceDraft } from './useShiftInvoiceDraft';

export function ShiftInvoiceAttachment({ invoice, editable, waiting, locked, onChange, sourceReports = [], baseAmount = null }: {
  invoice: ReturnType<typeof useShiftInvoiceDraft>; editable: boolean; waiting: boolean; locked: boolean; onChange: () => void;
  sourceReports?: readonly InvoiceSourceReference[]; baseAmount?: number | null;
}) {
  const [askedToAttach, setAskedToAttach] = useState(false);
  const { attachment, result, draft } = invoice;
  const replacement = editable && draft?.kind === 'replace' && result?.customer_name ? draft : null;
  const removal = editable && draft?.kind === 'remove';
  const fileError = replacement?.file ? shiftInvoicePdfError(replacement.file) : null;
  const edited = useRef(new Set<keyof InvoicePdfFormFields>());
  const read = useInvoicePdfRead(fileError ? null : replacement?.file ?? null, (file, fields) => {
    const extracted = invoicePdfFormValues(fields);
    for (const field of edited.current) extracted[field] = '';
    invoice.fillReplacementFromPdf(file, { ...extracted, taxableSupplyDate: fields.taxableSupplyDate ?? undefined }, hasDistinctInvoiceGross(fields));
  });
  const reference = {
    buyer: result?.customer_identity ?? { name: result?.customer_name || '' },
    sourceReports, baseAmount, preliminary: true,
  };
  const vatTotal = replacement?.vatDocument && baseAmount !== null ? calculateDomesticCrewVat(baseAmount).total : null;
  const choose = () => { setAskedToAttach(true); invoice.startReplacement(); onChange(); };
  const cancel = () => { edited.current.clear(); setAskedToAttach(false); invoice.reset(); onChange(); };

  if (!attachment && (!editable || result?.customer_id && !result.eligible)) return null;
  return <section aria-label="Vlastní faktura" className="space-y-3 rounded-2xl border border-[var(--nodu-border)] p-4 text-sm">
    <h2 className="font-semibold">Vlastní faktura</h2>
    {attachment && <div className="space-y-2">
      <p className="break-words">Číslo faktury {attachment.invoice_number} · {attachment.total_amount.toLocaleString('cs-CZ', { style: 'currency', currency: 'CZK' })}</p>
      <p className="text-[var(--nodu-text-soft)]">Vystaveno {formatBillingDate(attachment.issue_date)} · Splatnost {formatBillingDate(attachment.due_date)}</p>
      {waiting && <p role="status">Příloha čeká na schválení hodin.</p>}
      {editable && !draft && <p>Přiložená faktura zůstane u výkazu.</p>}
      <Button type="button" variant="outline" size="sm" disabled={invoice.downloadStatus === 'busy'} onClick={() => { void invoice.download(); }}>Stáhnout přiložené PDF</Button>
      {invoice.downloadStatus === 'error' && <p role="alert">PDF se nepodařilo stáhnout. Zkuste to znovu.</p>}
    </div>}
    {editable && removal && <div className="space-y-2">
      <p>Příloha se odebere při odeslání výkazu.</p>
      <Button type="button" variant="outline" size="sm" disabled={locked} onClick={cancel}>Ponechat přílohu</Button>
    </div>}
    {replacement && <div className="grid min-w-0 gap-3">
      <InvoicePdfBasis {...reference} selected={Boolean(replacement.file)} />
      {!replacement.file && <div className="text-[var(--nodu-text-soft)]">
        <p>Vyberte originál PDF do 5 MiB. Nahraje se při odeslání výkazu.</p>
      </div>}
      <InvoicePdfFilePicker file={replacement.file} busy={locked} onChange={(file) => {
        edited.current.clear();
        invoice.editReplacement({ ...emptyInvoicePdfFields, file, vatDocument: false, taxableSupplyDate: undefined });
        onChange();
      }} />
      {fileError && <p role="alert" className="text-[color:var(--nodu-error-text)]">{fileError}</p>}
      {read.status === 'reading' && <p role="status">Načítáme údaje z PDF…</p>}
      {read.status === 'manual' && <p role="status">Údaje se nepodařilo načíst. Vyplňte údaje podle originálu.</p>}
      {replacement.file && !fileError && <>
        {read.status !== 'reading' && <InvoicePdfCheck {...reference} fields={read.status === 'ready' ? read.fields : null} />}
        <InvoicePdfEditableFields values={replacement} busy={locked} reading={read.status === 'reading'} early onChange={(field, value) => {
          edited.current.add(field);
          invoice.editReplacement({ [field]: value });
          onChange();
        }} />
        <div className="space-y-2 border-t border-[color:var(--nodu-border)] pt-3">
          <label className="flex min-h-10 items-center gap-2 font-semibold">
            <input type="checkbox" className="size-4 accent-[color:var(--nodu-accent)]" disabled={locked} checked={Boolean(replacement.vatDocument)}
              onChange={(event) => {
                invoice.editReplacement({ vatDocument: event.target.checked });
                onChange();
              }} />
            Doklad s {DOMESTIC_CREW_VAT_RATE} % DPH
          </label>
          {replacement.requiresVatUpload && !replacement.vatDocument && <p role="alert" className="text-[color:var(--nodu-warning-text)]">
            Údaje z PDF uvádějí rozdílný základ a částku k úhradě. Zkontrolujte režim DPH.
          </p>}
          {replacement.vatDocument && <>
            <label className="grid gap-1 font-medium">Datum uskutečnění zdanitelného plnění (DUZP)
              <Input type="date" disabled={locked} value={replacement.taxableSupplyDate ?? ''} onChange={(event) => {
                invoice.editReplacement({ taxableSupplyDate: event.target.value });
                onChange();
              }} />
            </label>
            {vatTotal !== null && <p>Předběžná částka s DPH <strong>{formatBillingMoney(vatTotal)}</strong></p>}
            <p className="text-[var(--nodu-text-soft)]">Po schválení hodin Nodu porovná datum plnění a částku s podkladem. Uveďte skutečnou částku k úhradě z PDF.</p>
          </>}
        </div>
      </>}
      <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={locked} onClick={cancel}>Zrušit výběr PDF</Button>
    </div>}
    {editable && !draft && <div className="flex flex-wrap gap-2">
      {invoice.canChoose && <Button type="button" variant="outline" size="sm" disabled={locked} onClick={choose}>
        {attachment ? 'Vyměnit PDF' : 'Přiložit vlastní fakturu (PDF)'}
      </Button>}
      {attachment && <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => { invoice.remove(); onChange(); }}>Odebrat přílohu</Button>}
      {invoice.loading && <p role="status">Načítání údajů k příloze…</p>}
      {invoice.loadError && (askedToAttach ? <div className="space-y-2">
        <p role="alert">Přílohu se nepodařilo načíst. Hodiny můžete odeslat i bez změny přílohy.</p>
        <Button type="button" variant="outline" size="sm" disabled={locked} onClick={invoice.reload}>Zkusit načíst údaje k příloze znovu</Button>
      </div> : <Button type="button" variant="outline" size="sm" disabled={locked} onClick={choose}>Přiložit vlastní fakturu (PDF)</Button>)}
      {result && !result.customer_id && <p>Pro tento výkaz nelze jednoznačně určit odběratele. Fakturu můžete přiložit po přípravě podkladu.</p>}
    </div>}
  </section>;
}
