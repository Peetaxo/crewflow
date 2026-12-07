import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useBillingActors } from './useBillingActors';
import { toast } from 'sonner';
import MobileCrewPageHeader from '../../components/layout/MobileCrewPageHeader';
import { useIsMobile } from '../../hooks/use-mobile';
import { Button } from '../../components/ui/button';
import { useAppContext } from '../../context/useAppContext';
import { useInvoicesQuery } from '../invoices/queries/useInvoicesQuery';
import { approveInvoice } from '../invoices/services/invoices.service';
import { generateInvoicePdf, getInvoicePdfDownloadUrl } from '../invoices/services/invoice-pdf.service';
import { openInvoicePdfUrl } from '../invoices/services/invoice-pdf-download';
import { useBilling, type BillingController } from './useBilling';
import { BillingStatementCard } from './BillingStatementCard';
import { BillingInvoiceCard } from './BillingInvoiceCard';
import { BillingOperationFeedback } from './BillingOperationFeedback';
import { BillingPrepareSelection } from './BillingPrepareSelection';
import { CrewBillingReport } from './CrewBillingReport';
import { billingStatementNotificationId } from '../notifications/contract';
import { formatBillingMoney } from './contract';
import { formatBillingDate, formatBillingDateRange, formatBillingPaymentDate } from './billing-presentation';
import { makeBillingCommand, type BillingCommand } from './service';
import styles from './BillingPresentation.module.css';

const crewStatus = { ready: 'K fakturaci', blocked: 'Vyžaduje doplnění', document_pending: 'PDF čeká na kontrolu',
  document_returned: 'Opravit vlastní PDF', issued: 'Vystaveno' };

function BillingContents({ billing, scope, mobileCrew }: { billing: BillingController; scope: 'all' | 'mine'; mobileCrew: boolean }) {
  const crewMine = scope === 'mine' && billing.scope.role === 'crew';
  const actual = useInvoicesQuery(); const context = useAppContext(); const [busy, setBusy] = useState(false);
  const actorQuery = useBillingActors();
  const actors = actorQuery.error ? [] : actorQuery.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const notice = context.notificationFocus?.tab === 'my-invoices' ? context.notificationFocus : null;
  const [tabChoice, setTabChoice] = useState<{ section: 'pending' | 'documents'; notice: typeof notice } | null>(null);
  const data = billing.query.data; const query = context.searchQuery.trim().toLowerCase();
  const owned = (profileId?: string) => scope !== 'mine' || profileId === billing.scope.profileId;
  const matches = (texts: (string | undefined | null)[]) => !query || texts.some((v) => v?.toLowerCase().includes(query));
  const invoices = (actual.data ?? []).filter((i) => owned(i.contractorProfileId) && matches([i.invoiceNumber, i.job, i.supplierSnapshot?.name, i.customerSnapshot?.name]));
  const pending = (data?.statements ?? []).filter((s) => s.status !== 'issued' && owned(s.contractorId) && matches([s.supplierSnapshot.name, s.customerSnapshot.name, ...s.financialSnapshot.reports.map((r) => `${r.eventName} ${r.jobNumber}`)]));
  const selected = data?.statements.find(item => item.id === selectedId && owned(item.contractorId));
  const noticeIsDocument = notice && (notice.elementId.startsWith('notification-invoice-') || data?.statements.some(item =>
    item.status === 'issued' && billingStatementNotificationId(item.id) === notice.elementId));
  const section = tabChoice?.notice === notice ? tabChoice.section : noticeIsDocument ? 'documents' : 'pending';
  const onSettings = () => { context.setSettingsSection('billing'); context.setCurrentTab('settings'); };
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return; const isCurrent = billing.capture(); if (!isCurrent()) return; setBusy(true);
    try { await operation(); } catch (error) { if (isCurrent()) toast.error(error instanceof Error ? error.message : 'Operaci se nepodařilo dokončit.'); }
    finally { if (isCurrent()) setBusy(false); }
  };
  const download = (path: string) => {
    const isCurrent = billing.capture();
    void run(async () => {
      const url = await getInvoicePdfDownloadUrl(path);
      if (isCurrent()) await openInvoicePdfUrl(url, undefined, isCurrent);
    });
  };
  const command = (c: BillingCommand) => {
    if (!billing.capture()() || !billing.query.data || billing.query.error) return;
    void billing.execute(c).catch(() => {});
  };
  const locked = busy || billing.saving || billing.canRetry;
  return <div className={styles.view}>
    {!mobileCrew && <header className={styles.pageHeader}><div><h1>{scope === 'mine' ? 'Moje faktury' : 'Faktury'}</h1>
      {!crewMine && <p>Schválené podklady, originály a vystavené faktury.</p>}</div>
      {!crewMine && <Button variant="outline" onClick={onSettings}>Nastavení → Fakturace</Button>}</header>}
    {crewMine ? <div className={styles.crewTabs} role="group" aria-label="Sekce faktur">
      {([['pending', 'K vyřízení'], ['documents', 'Doklady']] as const).map(([id, label]) => <button key={id} type="button"
        aria-pressed={section === id} onClick={() => setTabChoice({ section: id, notice })}>{label}</button>)}
    </div> : <details className={styles.guide}><summary>Jak funguje fakturace</summary><p>Po finálním schválení celého výkazu vznikne přesný podklad. Crew zvolí originál PDF nebo vystavení svým jménem.</p></details>}
    {!selected && <BillingOperationFeedback billing={billing} />}
    {billing.query.error && <p role="alert">Podklady se nepodařilo načíst. <Button onClick={() => { void billing.reload().catch(() => {}); }}>Obnovit podklady</Button></p>}
    {actual.error && <p role="alert">Faktury se nepodařilo načíst.</p>}
    {billing.scope.role === 'coo' && <BillingPrepareSelection snapshot={data} available={billing.ready && !billing.query.error} busy={locked} onCommand={command} />}
    {(!crewMine || section === 'pending') && <section className={styles.section} aria-label="Podklady k fakturaci">
      {!crewMine && <header className={styles.sectionHeader}><h2>K fakturaci ({pending.length})</h2><p>Schválené výkazy a kontrola originálů</p></header>}
      {!data ? <p className={styles.empty}>Načítám podklady…</p> : pending.length === 0 && <p className={styles.empty}>Žádné podklady k fakturaci.</p>}
      <div className={styles.cardList}>{pending.map((s) => {
        if (!crewMine) return <BillingStatementCard actors={actors} key={`${billing.scopeKey}:${s.id}:${s.updatedAt}`} statement={s} scope={billing.scope} documents={data!.documents} jobs={data!.jobs} busy={locked} onCommand={command} onDownload={download} onBillingSettings={onSettings} />;
        const reports = s.financialSnapshot.reports;
        const name = [...new Set(reports.map(report => report.eventName))].join(' · ');
        const job = [...new Set(reports.map(report => report.jobNumber).filter(Boolean))].join(' · ');
        const period = reports.length === 1 ? formatBillingDateRange(reports[0].dateFrom, reports[0].dateTo) : `${reports.length} výkazů`;
        return <button key={s.id} id={billingStatementNotificationId(s.id)} type="button"
          className={`${styles.crewRow} ${styles.pendingRow}`} onClick={() => setSelectedId(s.id)}>
          <span><strong>{name}</strong><span className={styles.muted}>{[job, period].filter(Boolean).join(' · ')}</span>
          <span className={styles.badge}>{crewStatus[s.status]}</span></span>
          <strong>{formatBillingMoney(s.financialVerified ? s.totalAmount : null)}</strong>
          <ChevronRight size={16} aria-hidden="true" />
        </button>;
      })}</div>
      {crewMine && <Button variant="link" className="justify-self-start" onClick={onSettings}>Nastavení fakturace</Button>}
    </section>}
    {(!crewMine || section === 'documents') && <section className={styles.section} aria-label="Skutečné faktury">
      {!crewMine && <header className={styles.sectionHeader}><h2>Vystavené a přijaté faktury ({invoices.length})</h2><p>Dokumenty a přijaté úhrady</p></header>}
      <div className={styles.cardList}>{invoices.map((invoice) => {
        const details = <><BillingInvoiceCard actors={actors} invoice={invoice} role={billing.scope.role} busy={locked} jobs={(data?.jobs ?? []).filter((j) => !data?.statements.find((s) => s.id === j.statementId)?.needsSourceVerification)} onDownload={download}
        onLegacyPdf={(id) => { void run(async () => { await generateInvoicePdf(id); await actual.refetch(); }); }}
        onPaid={(id) => { void run(async () => {
          const isCurrent = billing.capture();
          let result;
          try { result = await approveInvoice(id, invoice); } finally { if (isCurrent()) await actual.refetch(); }
          if (!result) throw new Error('Úhradu se nepodařilo potvrdit. Zkontrolujte obnovený stav faktury.');
          if (isCurrent()) toast.success('Úhrada byla zaznamenána.');
        }); }}
        onRetry={(job) => { const s = data?.statements.find((s) => s.id === job.statementId); if (s) command(makeBillingCommand({ kind: 'retry', statementId: s.id, jobId: job.id, expectedUpdatedAt: s.updatedAt, expectedJobUpdatedAt: job.updatedAt })); }} />
        {data?.statements.filter((s) => s.invoiceId === invoice.id).map((s) => <details key={s.id} className={styles.disclosure}><summary>Schválený podklad a historie</summary><BillingStatementCard actors={actors} readOnly statement={s} scope={billing.scope} documents={data.documents} jobs={[]} busy={locked} onCommand={command} onDownload={download} onBillingSettings={onSettings} /></details>)}
        </>;
        const targetId = `notification-invoice-${invoice.id}`;
        if (!crewMine) return <div key={invoice.id} id={targetId} tabIndex={-1}>{details}</div>;
        const paid = invoice.status === 'paid';
        const status = paid ? 'Uhrazeno' : invoice.status === 'draft' ? 'Koncept' : 'K úhradě';
        return <details key={invoice.id} className={styles.documentRow}>
          <summary id={targetId} className={styles.crewRow}>
            <span><strong>{invoice.invoiceNumber ? `Faktura ${invoice.invoiceNumber}` : 'Faktura bez čísla'}</strong>
              <span className={styles.muted}>{invoice.job}</span>
              <span className={styles.rowStatus}><span className={`${styles.badge} ${paid ? styles.success : ''}`}>{status}</span>
              <span className={styles.muted}>{paid ? `Úhrada ${formatBillingPaymentDate(invoice.paidAt ?? invoice.paymentRecordedAt)}` : `Splatnost ${formatBillingDate(invoice.dueDate)}`}</span></span>
            </span>
            <strong>{formatBillingMoney(invoice.hasKnownAmounts === false ? null : invoice.total)}</strong>
            <ChevronRight size={16} aria-hidden="true" />
          </summary>{details}
        </details>;
      })}</div>
      {invoices.length === 0 && <p className={styles.empty}>Zatím žádné faktury.</p>}
    </section>}
    {(!crewMine || section === 'pending') && Boolean(data?.supersededStatements.length) && <details className={styles.disclosure}><summary>Historie nahrazených podkladů</summary><div className={styles.cardList}>{data!.supersededStatements.filter((s) => owned(s.contractorId)).map((s) => <BillingStatementCard actors={actors} key={s.id} readOnly statement={s} scope={billing.scope} documents={data!.documents} jobs={[]} busy={false} onCommand={command} onDownload={download} onBillingSettings={onSettings} />)}</div></details>}
    {selected && <CrewBillingReport statement={selected} billing={billing} onClose={() => setSelectedId(null)} />}
  </div>;
}
export default function InvoiceBillingView({ scope = 'all' }: { scope?: 'all' | 'mine' }) {
  const billing = useBilling();
  const isMobile = useIsMobile();
  const mobileCrew = isMobile && scope === 'mine' && billing.scope.role === 'crew';
  return <>
    {mobileCrew && <MobileCrewPageHeader title="Moje faktury" />}
    <div className={mobileCrew ? 'mt-4' : undefined}>
      {billing.ready ? <BillingContents key={billing.scopeKey} billing={billing} scope={scope} mobileCrew={mobileCrew} /> : <p>Načítám přihlášení…</p>}
    </div>
  </>;
}
