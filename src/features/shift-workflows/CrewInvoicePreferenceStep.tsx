import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, ChevronRight, FilePenLine } from 'lucide-react';
import { useState } from 'react';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import { BillingActionButton } from '../invoice-billing/BillingActionButton';
import { formatBillingActionMoney } from '../invoice-billing/billing-presentation';
import type { InvoiceSourceReference } from '../invoice-billing/InvoicePdfIntake';
import type { useSelfBillingPreference } from '../invoice-billing/useSelfBillingPreference';
import { ReportEditorFrame } from '../timelogs/components/ReportEditorFrame';
import styles from '../invoice-billing/BillingPresentation.module.css';

export function CrewInvoicePreferenceStep({ preference, sourceReports, baseAmount, customerName, locked }: {
  preference: ReturnType<typeof useSelfBillingPreference>;
  sourceReports: readonly InvoiceSourceReference[];
  baseAmount: number | null;
  customerName?: string | null;
  locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    if (preference.busy) return;
    setOpen(false);
    if (preference.failed === 'write') preference.reload();
  };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(close, open && !preference.busy);
  const confirm = async () => {
    if (await preference.save(!preference.selected)) setOpen(false);
  };
  const selected = preference.selected && !preference.failed;
  const Icon = selected ? CheckCircle2 : FilePenLine;
  const title = 'Vystavit fakturu za mě';

  return <Dialog.Root open={open} onOpenChange={next => { if (next) setOpen(true); else close(); }}>
    <Dialog.Trigger asChild>
      <button type="button" className={styles.menuRow} disabled={locked || preference.busy}>
        <Icon size={18} aria-hidden="true" className={selected ? styles.actionMatch : undefined} />
        <span>{selected ? <><span>Vystavení faktury za mě vybráno</span>
          <small className="block font-normal text-[var(--nodu-text-soft)]">Změnit výběr</small></> : title}</span>
        <ChevronRight size={17} aria-hidden="true" />
      </button>
    </Dialog.Trigger>
    {preference.failed === 'read' && <p role="status" className={styles.menuHint}>
      Uložený výběr se nepodařilo načíst. Hodiny můžete odeslat i tak.
    </p>}
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/40" />
      <Dialog.Content className="report-screen crew-evidence-screen" style={{ zIndex: 101 }}
        data-approval-report data-billing-action ref={swipe} aria-describedby={undefined}>
        <ReportEditorFrame role="crew" title={title} onBack={close} backLabel="Zpět na souhrn výkazu" busy={preference.busy}
          actions={<div className={styles.actionFooter}>
            <BillingActionButton disabled={preference.busy || locked} onClick={() => { void confirm(); }}>
              {preference.busy ? 'Ukládání…' : preference.selected ? 'Zrušit výběr' : 'Potvrdit výběr'}
            </BillingActionButton>
          </div>}>
          <div className={styles.actionStep}>
            {sourceReports.map(({ id, jobNumber, eventName }) => <header key={id} className={styles.actionEvent}>
              {jobNumber && jobNumber !== eventName && <p className={styles.actionEventCode}>{jobNumber}</p>}
              <h3>{eventName}</h3>
            </header>)}
            <div className={styles.actionPanel}><dl className={styles.actionFacts}>
              {customerName && <div><dt>Odběratel</dt><dd>{customerName}</dd></div>}
              <div className={styles.actionTotal}><dt>Předběžná částka bez DPH</dt>
                <dd>{baseAmount !== null && Number.isFinite(baseAmount) ? formatBillingActionMoney(baseAmount) : 'Po schválení hodin'}</dd>
              </div>
            </dl></div>
            <section className={styles.actionGroup}>
              <h4>Po schválení hodin</h4>
              <p>Zvolíte režim DPH a zkontrolujete konečnou částku. Až vystavení potvrdíte, odběratel vystaví fakturu vaším jménem.</p>
            </section>
            {selected && <p className={styles.actionMatch}><CheckCircle2 size={16} aria-hidden="true" />Vystavení faktury za mě vybráno</p>}
            {preference.failed === 'read' && <p role="status">Uložený výběr se nepodařilo načíst. Tlačítkem níže můžete tuto možnost vybrat.</p>}
            {preference.failed === 'write' && <p role="alert" className="text-[var(--nodu-error-text)]">
              Uložení výběru se nepodařilo ověřit. Zkuste to znovu nebo se vraťte na souhrn výkazu.
            </p>}
          </div>
        </ReportEditorFrame>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
