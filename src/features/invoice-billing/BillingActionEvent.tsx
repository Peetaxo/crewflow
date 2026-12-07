import { approvalPeriod, displayTimelogHours } from '../timelogs/components/timelog-summary-format';
import type { BillingStatement } from './contract';
import styles from './BillingPresentation.module.css';

export function BillingActionEvent({ statement, compact = false }: { statement: BillingStatement; compact?: boolean }) {
  const reports = statement.financialSnapshot.reports;
  const report = reports.length === 1 ? reports[0] : null;
  const title = report?.eventName || [...new Set(reports.map(item => item.eventName))].join(' · ') || 'Fakturační podklad';
  return <header className={compact ? styles.actionEventCompact : styles.actionEvent}>
    {!compact && report?.jobNumber && report.jobNumber !== title && <p className={styles.actionEventCode}>{report.jobNumber}</p>}
    <h3>{compact && report?.jobNumber && report.jobNumber !== title ? `${title} · ${report.jobNumber}` : title}</h3>
    {compact && statement.financialVerified && !statement.needsSourceVerification && <span className={`${styles.badge} ${styles.success}`}>Podklad ověřen</span>}
    {!compact && report && <p className={styles.actionMuted}>
      {approvalPeriod(report.dateFrom ?? undefined, report.dateTo ?? undefined, true)}
      {report.hours !== null && ` · ${displayTimelogHours(report.hours)}`}
    </p>}
  </header>;
}
