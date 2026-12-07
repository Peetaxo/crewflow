import * as Dialog from '@radix-ui/react-dialog';
import { Fragment, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../constants';
import { useAppContext } from '../../context/useAppContext';
import { useApprovalBackSwipe } from '../../hooks/useApprovalBackSwipe';
import { getInvoicePdfDownloadUrl } from '../invoices/services/invoice-pdf.service';
import { openInvoicePdfUrl } from '../invoices/services/invoice-pdf-download';
import { ReportEditorFrame } from '../timelogs/components/ReportEditorFrame';
import { ReportNote } from '../timelogs/components/ManagerReportSummary';
import { approvalPeriod, displayTimelogHours, reportDayLabel } from '../timelogs/components/timelog-summary-format';
import { useTimelogsQuery } from '../timelogs/queries/useTimelogsQuery';
import { BillingOperationFeedback } from './BillingOperationFeedback';
import { BillingStatementCard, type BillingReportMode } from './BillingStatementCard';
import { formatBillingMoney, type BillingStatement } from './contract';
import { useSelfBillingPreference } from './useSelfBillingPreference';
import { useBillingActors } from './useBillingActors';
import type { BillingController } from './useBilling';
import styles from './BillingPresentation.module.css';

type Props = { statement: BillingStatement; billing: BillingController; onClose: () => void };

export function CrewBillingReport({ statement, billing, onClose }: Props) {
  const { openNotificationTarget, setCurrentTab, setSettingsSection } = useAppContext();
  const { data: actors = [] } = useBillingActors();
  const [mode, setMode] = useState<BillingReportMode>('none');
  const [actionTarget, setActionTarget] = useState<HTMLDivElement | null>(null);
  const selectedMode = statement.status === 'ready' || statement.status === 'document_returned' ? mode : 'none';
  const title = { none: 'Souhrn výkazu', self: 'Vystavit fakturu za mě', upload: 'Nahrát vlastní PDF' }[selectedMode];
  const back = () => { if (selectedMode === 'none') onClose(); else setMode('none'); };
  const swipe = useApprovalBackSwipe<HTMLDivElement>(back, !billing.saving);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (billing.error || billing.query.error) feedback.current?.focus();
  }, [billing.error, billing.query.error]);
  const finance = statement.financialSnapshot;
  const reports = finance.reports;
  const { userId } = billing.scope;
  const preference = useSelfBillingPreference(userId, reports.map(report => report.timelogId));
  const { data: notes = [] } = useTimelogsQuery();
  const localNotes = notes.filter(report => report.contractorProfileId === statement.contractorId);
  const money = (value: number | null) => formatBillingMoney(value);

  const download = (path: string) => {
    const active = billing.capture();
    void getInvoicePdfDownloadUrl(path).then(url => {
      if (active()) return openInvoicePdfUrl(url, undefined, active);
    }).catch(() => {
      if (active()) toast.error('PDF se nepodařilo stáhnout.');
    });
  };
  const settings = () => {
    onClose();
    setSettingsSection('billing');
    setCurrentTab('settings');
  };
  const documentId = statement.invoiceId;
  return <Dialog.Root open onOpenChange={open => { if (!open && !billing.saving) back(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
      <Dialog.Content data-approval-report data-billing-action={selectedMode !== 'none' || undefined}
        className="report-screen crew-evidence-screen" ref={swipe} aria-describedby={undefined}>
        <ReportEditorFrame title={title} role="crew" busy={billing.saving} onBack={back}
          backLabel={selectedMode === 'none' ? 'Zavřít výkaz' : 'Zpět na souhrn výkazu'}
          actions={selectedMode !== 'none' && <div ref={setActionTarget} className={styles.actionFooter} />}>
          {selectedMode === 'none' && reports.map(report => <section key={report.timelogId} className="report-summary">
            <header className="correction-person">
              {report.jobNumber && report.jobNumber !== report.eventName && <p className="correction-event">{report.jobNumber}</p>}
              <h3>{report.eventName}</h3>
              <p>{approvalPeriod(report.dateFrom ?? undefined, report.dateTo ?? undefined, true)} · {report.hours === null ? 'Hodiny k ověření' : displayTimelogHours(report.hours)}</p>
              {!statement.needsSourceVerification && <span className="report-person-status" data-status="approved">Schváleno</span>}
            </header>
            <table className="report-table" aria-label="Přehled směn">
              <thead><tr>{['Den', 'Od–do', 'Fáze', 'Hodiny'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
              <tbody>{report.days.map(day => <Fragment key={day.id}>
                <tr className="report-shift-row" data-extra={Boolean(day.meals.length || day.note) || undefined}>
                  <td>{reportDayLabel(day.date)}</td><td>{day.timeFrom?.slice(0, 5) ?? '—'}–{day.timeTo?.slice(0, 5) ?? '—'}</td>
                  <td><span className="report-phase" data-phase={day.dayType}>{PHASE_CONFIG.find(phase => phase.type === day.dayType)?.label ?? '—'}</span></td>
                  <td>{day.hours === null ? '—' : displayTimelogHours(day.hours)}</td>
                </tr>
                {(day.meals.length > 0 || day.note) && <tr className="report-shift-detail"><td colSpan={4}>
                  {day.meals.length > 0 && <p>{day.meals.map(meal => MEAL_CONFIG.find(item => item.type === meal)?.label ?? meal).join(' + ')}</p>}
                  {day.note && <p>Poznámka: {day.note}</p>}
                </td></tr>}
              </Fragment>)}</tbody>
            </table>
            <div className="report-costs">
              <p><span>{displayTimelogHours(report.hours ?? 0)} × {money(report.hourlyRate)}/h</span><strong>{money(report.amountHours)}</strong></p>
              {Boolean(report.amountKm) && <p><span>Cestovné</span><strong>{money(report.amountKm)}</strong></p>}
              {Boolean(report.amountMeals) && <p><span>Stravné</span><strong>{money(report.amountMeals)}</strong></p>}
              {Boolean(report.amountReceipts) && <p><span>Účtenky</span><strong>{money(report.amountReceipts)}</strong></p>}
              <p className="report-price"><span>Celkem včetně náhrad</span><strong>{money(report.totalAmount)}</strong></p>
            </div>
            <ReportNote note={localNotes.find(item => item.supabaseId === report.timelogId)?.note ?? ''} />
          </section>)}
          {(billing.error || billing.query.error) && <div ref={feedback} tabIndex={-1}>
            {billing.error ? <BillingOperationFeedback billing={billing} /> : <div role="alert">
              <p>Fakturační podklad se nepodařilo obnovit.</p>
              <Button variant="outline" onClick={() => { void billing.reload().catch(() => {}); }}>Obnovit podklad</Button>
            </div>}
          </div>}
          <BillingStatementCard key={statement.updatedAt} statement={statement} scope={billing.scope}
            documents={billing.query.data?.documents ?? []} jobs={billing.query.data?.jobs ?? []} actors={actors}
            onCommand={command => { void billing.execute(command).catch(() => {}); }} onDownload={download}
            onBillingSettings={settings} busy={billing.saving || billing.canRetry || Boolean(billing.query.error)}
            reportMode={selectedMode} onReportMode={setMode}
            actionTarget={selectedMode === 'none' ? undefined : actionTarget} preferSelfBilling={preference.selected} readOnly={statement.status === 'issued'} />
          {documentId && openNotificationTarget && <Button variant="outline" onClick={() => {
            onClose();
            openNotificationTarget({ tab: 'my-invoices', invoiceId: documentId });
          }}>Otevřít doklad</Button>}
        </ReportEditorFrame>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
