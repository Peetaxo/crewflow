import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FileCheck } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { BillingActionButton } from './BillingActionButton';
import { BillingActionEvent } from './BillingActionEvent';
import { formatBillingActionMoney, formatBillingDate } from './billing-presentation';
import { formatBillingMoney, type BillingStatement } from './contract';
import { calculateDomesticCrewVat, domesticCrewVatProblem, DOMESTIC_CREW_VAT_RATE } from './billing-vat';
import { makeBillingCommand, type BillingCommand } from './service';
import styles from './BillingPresentation.module.css';

function BillingIdentity({ name, address, ico, dic, bankAccount, iban }: {
  name: string; address: string; ico: string; dic: string | null; bankAccount?: string; iban?: string | null;
}) {
  const identifiers = [ico && `IČO ${ico}`, dic && `DIČ ${dic}`, bankAccount && `Účet ${bankAccount}`].filter(Boolean).join(' · ');
  return <>
    <p>{[name, address].filter(Boolean).join(' · ')}</p>
    {identifiers && <p className={styles.actionMuted}>{identifiers}</p>}
    {iban && <p className={styles.actionMuted}>IBAN {iban}</p>}
  </>;
}

function SelfBillingDetails({ statement, vatPayer }: { statement: BillingStatement; vatPayer: boolean | null }) {
  const { supplierSnapshot: supplier, customerSnapshot: buyer } = statement;
  return <details className={styles.actionDisclosure}>
    <summary><ChevronRight size={17} aria-hidden="true" /> Úplné fakturační údaje</summary>
    <div className={styles.actionPanel}>
      <section>
        <h4>Dodavatel</h4>
        <BillingIdentity name={supplier.name} ico={supplier.ico} dic={supplier.dic} bankAccount={supplier.bankAccount} iban={supplier.iban}
          address={[supplier.billingStreet, [supplier.billingZip, supplier.billingCity].filter(Boolean).join(' '), supplier.billingCountry !== 'CZ' && supplier.billingCountry].filter(Boolean).join(', ')} />
      </section>
      <section>
        <h4>Odběratel</h4>
        <BillingIdentity name={buyer.name} ico={buyer.ico} dic={buyer.dic}
          address={[buyer.street, [buyer.zip, buyer.city].filter(Boolean).join(' '), buyer.country !== 'CZ' && buyer.country].filter(Boolean).join(', ')} />
      </section>
      <dl className={styles.actionFacts}>
        <div><dt>Položka</dt><dd>{statement.financialSnapshot.reports.map(report => <span key={report.timelogId}>
          {[report.jobNumber !== report.eventName && report.jobNumber, report.eventName].filter(Boolean).join(' · ')}
        </span>)}</dd></div>
        <div><dt>Vystavení</dt><dd>{formatBillingDate(statement.previewIssueDate)}</dd></div>
        {vatPayer !== false && statement.previewTaxableSupplyDate && <div><dt>DUZP</dt><dd>{formatBillingDate(statement.previewTaxableSupplyDate)}</dd></div>}
        <div><dt>Splatnost</dt><dd>{formatBillingDate(statement.previewDueDate)}</dd></div>
      </dl>
    </div>
  </details>;
}

export function BillingSelfIssueForm({ statement, busy, onCommand, onBillingSettings, actionTarget }: {
  statement: BillingStatement; busy: boolean; onCommand: (command: BillingCommand) => void; onBillingSettings: () => void;
  actionTarget?: HTMLElement | null;
}) {
  const [vatPayer, setVatPayer] = useState<boolean | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const firstOption = useRef<HTMLInputElement>(null);
  const editOption = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const inReport = actionTarget !== undefined;
  const money = inReport ? formatBillingActionMoney : formatBillingMoney;
  const vatProblem = vatPayer ? domesticCrewVatProblem(statement) : null;
  const tax = calculateDomesticCrewVat(statement.totalAmount);
  const canIssue = !busy && vatPayer !== null && confirmed && !vatProblem;

  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (vatPayer === null ? firstOption.current : editOption.current)?.focus({ preventScroll: true });
  }, [vatPayer]);

  const choose = (value: boolean | null) => {
    moveFocus.current = inReport;
    setConfirmed(false);
    setVatPayer(value);
  };
  const issue = () => {
    if (!canIssue) return;
    const exact = { statementId: statement.id, expectedUpdatedAt: statement.updatedAt };
    onCommand(makeBillingCommand(vatPayer
      ? { ...exact, kind: 'confirm-vat', expectedTotalAmount: tax.total, confirmed }
      : { ...exact, kind: 'confirm', nonVatConfirmed: confirmed }));
  };

  return <section className={inReport ? styles.actionStep : styles.consent}>
    {inReport && <BillingActionEvent statement={statement} compact={vatPayer !== null} />}
    {(!inReport || vatPayer === null) && <p>Fakturu vystaví odběratel vaším jménem prostřednictvím Nodu.</p>}
    {!inReport || vatPayer === null ? <fieldset className={styles.vatChoice} disabled={busy}>
      <legend>Jste plátce DPH?</legend>
      <label><input ref={firstOption} type="radio" name={`vat-${statement.id}`} checked={vatPayer === false}
        onChange={() => choose(false)} />Nejsem plátce DPH</label>
      <label><input type="radio" name={`vat-${statement.id}`} checked={vatPayer === true}
        onChange={() => choose(true)} />Jsem plátce DPH</label>
    </fieldset> : <div className={styles.vatChoiceSummary}>
      <span>{vatPayer ? 'Jsem plátce DPH' : 'Nejsem plátce DPH'}</span>
      <Button ref={editOption} variant="ghost" aria-label="Změnit režim DPH" disabled={busy} onClick={() => choose(null)}>Změnit</Button>
    </div>}
    {vatPayer === null && inReport && <div className={styles.actionPanel}>
      <dl className={styles.actionFacts}><div className={styles.actionTotal}>
        <dt>Schválená částka výkazu</dt><dd>{money(statement.totalAmount)}</dd>
      </div></dl>
      <p className={styles.actionMuted}>Konečná částka se zobrazí po výběru režimu DPH.</p>
    </div>}
    {vatProblem && <div className={styles.notice} role="status">
      <p>{vatProblem}</p>
      {inReport && <Button variant="link" onClick={onBillingSettings} disabled={busy}>Nastavení fakturace</Button>}
    </div>}
    {vatPayer !== null && !vatProblem && <div className={inReport ? styles.actionPanel : undefined}>
      <dl className={styles.actionFacts}>
        {vatPayer && <>
          <div><dt>Základ bez DPH</dt><dd>{money(tax.base)}</dd></div>
          <div><dt>DPH ({DOMESTIC_CREW_VAT_RATE} %)</dt><dd>{money(tax.vat)}</dd></div>
        </>}
        <div className={inReport ? styles.actionTotal : undefined}>
          <dt>{inReport ? 'Celkem k fakturaci' : 'Celkem k úhradě'}</dt><dd>{money(vatPayer ? tax.total : statement.totalAmount)}</dd>
        </div>
      </dl>
    </div>}
    {inReport && <SelfBillingDetails statement={statement} vatPayer={vatPayer} />}
    {(!inReport || vatPayer !== null && !vatProblem) && <label className={styles.issueConsent}>
      <input type="checkbox" checked={confirmed} disabled={busy || vatPayer === null || Boolean(vatProblem)}
        onChange={event => setConfirmed(event.target.checked)} />
      <span>Souhlasím, aby odběratel vystavil tuto fakturu mým jménem.</span>
    </label>}
    <BillingActionButton target={actionTarget} disabled={!canIssue} onClick={issue}>
      {inReport && <FileCheck aria-hidden="true" />} Potvrdit a vystavit fakturu
    </BillingActionButton>
  </section>;
}
