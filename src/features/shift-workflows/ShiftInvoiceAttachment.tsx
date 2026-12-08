import * as Dialog from '@radix-ui/react-dialog';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import { ReportEditorFrame } from '../timelogs/components/ReportEditorFrame';
import { BillingActionButton } from '../invoice-billing/BillingActionButton';
import { BillingMenuRow } from '../invoice-billing/BillingMenuRow';
import styles from '../invoice-billing/BillingPresentation.module.css';
import pdfStyles from '../invoice-billing/InvoicePdfIntake.module.css';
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
  const recognized = read.status === 'ready' ? invoicePdfFormValues(read.fields) : emptyInvoicePdfFields;
  const reference = {
    buyer: result?.customer_identity ?? { name: result?.customer_name || '' },
    sourceReports, baseAmount, preliminary: true,
  };
  const vatTotal = replacement?.vatDocument && baseAmount !== null ? calculateDomesticCrewVat(baseAmount).total : null;
  const [open, setOpen] = useState(false);
  const [actionTarget, setActionTarget] = useState<HTMLDivElement | null>(null);
  const [editFields, setEditFields] = useState(false);
  const previous = useRef<typeof draft>(null);
  const back = () => {
    invoice.restoreDraft(previous.current);
    setOpen(false);
    onChange();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, open);
  const choose = () => {
    setAskedToAttach(true);
    if (!invoice.canChoose) return;
    previous.current = draft;
    if (!replacement) invoice.startReplacement();
    setEditFields(false);
    setOpen(true);
    onChange();
  };
  const cancel = () => { edited.current.clear(); setAskedToAttach(false); invoice.reset(); onChange(); };

  function validationMessage() {
    try { invoice.prepare(); return ''; }
    catch (error) { return error instanceof Error ? error.message : 'Zkontrolujte údaje faktury.'; }
  }
  const validation = open && replacement?.file ? validationMessage() : '';

  if (!attachment && (!editable || result?.customer_id && !result.eligible)) return null;
  return <section aria-label="Vlastní faktura" className={styles.menuRows}>
    {attachment && <h3 className="font-semibold">Přiložená faktura</h3>}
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
    {replacement && !open && <>
      <BillingMenuRow kind="attach" disabled={locked} onClick={choose}>{replacement.file?.name ?? 'Přiložit vlastní PDF'}</BillingMenuRow>
      <button type="button" className="justify-self-start text-sm underline" disabled={locked} onClick={cancel}>Odebrat výběr PDF</button>
    </>}
    {replacement && open && <Dialog.Root open onOpenChange={next => { if (!next) back(); }}><Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/40" />
      <Dialog.Content className="report-screen crew-evidence-screen" style={{ zIndex: 101 }} data-approval-report data-billing-action
        ref={swipe} aria-describedby={undefined}>
      <ReportEditorFrame role="crew" title="Přiložit vlastní PDF" backLabel="Zpět na souhrn výkazu" onBack={back}
        actions={<div className={styles.actionFooter} ref={setActionTarget} />}>
        <section aria-label="Vlastní faktura" className={styles.actionStep}>
          {sourceReports.map(part => <header key={part.id} className={styles.actionEvent}>
            {part.jobNumber && <p className={styles.actionEventCode}>{part.jobNumber}</p>}<h3>{part.eventName}</h3>
          </header>)}
          {!replacement.file && <InvoicePdfBasis report {...reference} selected={false} />}
          {!replacement.file && <section className={pdfStyles.fileNote}>
            <h4>Originál faktury</h4>
            <p>Vyberte PDF do 5 MiB. Načtené údaje zkontrolujete před přiložením. PDF se odešle spolu s výkazem.</p>
          </section>}
          <InvoicePdfFilePicker actionTarget={actionTarget} file={replacement.file} busy={locked} onChange={(file) => {
            edited.current.clear();
            setEditFields(false);
            invoice.editReplacement({ ...emptyInvoicePdfFields, file, vatDocument: false, taxableSupplyDate: undefined });
            onChange();
          }} />
          {fileError && <p role="alert" className="text-[color:var(--nodu-error-text)]">{fileError}</p>}
          {read.status === 'reading' && <p role="status">Načítáme údaje z PDF…</p>}
          {read.status === 'manual' && <p role="status">Údaje se nepodařilo načíst. Vyplňte údaje podle originálu.</p>}
          {replacement.file && !fileError && <>
            {read.status !== 'reading' && <InvoicePdfCheck {...reference} fields={read.status === 'ready' ? read.fields : null} />}
            <InvoicePdfEditableFields recognized={recognized}
              editing={editFields} values={replacement} busy={locked} reading={read.status === 'reading'} early onChange={(field, value) => {
              edited.current.add(field);
              invoice.editReplacement({ [field]: value });
              onChange();
            }} />
            {Object.values(recognized).some(Boolean) && <button type="button" disabled={locked} aria-expanded={editFields}
              className={styles.editReadFields} onClick={() => setEditFields(current => !current)}>
              {editFields ? 'Dokončit úpravy údajů' : 'Upravit načtené údaje'}
            </button>}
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
          {validation && !fileError && read.status !== 'reading' && <p role="status">{validation}</p>}
          {replacement.file && <InvoicePdfBasis report {...reference} selected />}
          {replacement.file && <BillingActionButton target={actionTarget} disabled={locked || read.status === 'reading' || Boolean(validation)}
            onClick={() => setOpen(false)}>Přiložit k výkazu</BillingActionButton>}
        </section>
      </ReportEditorFrame>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>}
    {editable && !draft && <div className={styles.menuRows}>
      {invoice.canChoose && <BillingMenuRow kind="attach" disabled={locked} onClick={choose}>
        {attachment ? 'Vyměnit PDF' : 'Přiložit vlastní PDF'}
      </BillingMenuRow>}
      {attachment && <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => { invoice.remove(); onChange(); }}>Odebrat přílohu</Button>}
      {invoice.loading && <p role="status">Načítání údajů k příloze…</p>}
      {invoice.loadError && (askedToAttach ? <div className="space-y-2">
        <p role="alert">Přílohu se nepodařilo načíst. Hodiny můžete odeslat i bez změny přílohy.</p>
        <Button type="button" variant="outline" size="sm" disabled={locked} onClick={invoice.reload}>Zkusit načíst údaje k příloze znovu</Button>
      </div> : <BillingMenuRow kind="attach" disabled={locked} onClick={choose}>Přiložit vlastní PDF</BillingMenuRow>)}
      {result && !result.customer_id && <p>Pro tento výkaz nelze jednoznačně určit odběratele. Fakturu můžete přiložit po přípravě podkladu.</p>}
    </div>}
  </section>;
}
