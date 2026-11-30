import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock3 } from 'lucide-react';
import { Dialog } from '../../../components/ui/dialog';
import { ROLE_SHORT_LABELS } from '../../../constants';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';
import type { Event, Role, Timelog } from '../../../types';
import { calculateTotalHours } from '../../../utils';
import { getTimelogStatusLabel } from '../services/timelog-status-labels';
import { TimelogReviewContent } from './TimelogReviewDialog';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';
import { eventApprovalDays, eventAttendance, eventReportRows, queueLabel,
  type ApprovalDay, type DayRow, type ReportRow, type RosterMember } from './event-approval-overview';
import './event-approval-panel.css';

interface EventApprovalPanelProps {
  event: Event;
  reports: Timelog[];
  visibleReports: Timelog[];
  actionableIds: ReadonlySet<number>;
  batchIds?: ReadonlySet<number>;
  personName: (report: Timelog) => string;
  assigneeName?: (report: Timelog) => string | null;
  roster: readonly RosterMember[] | null;
  reportsComplete?: boolean;
  open?: boolean;
  compact?: boolean;
  includeHistory?: boolean;
  role: Role;
  bulkAction?: ReactNode;
  amountFor?: (report: Timelog) => number | null;
  exportAction?: ReactNode;
  onExpandedChange?: (open: boolean) => void;
  onOpenReview?: (report: Timelog) => boolean;
  reviewBusy?: boolean;
  renderReview: (report: Timelog, close: () => void) => ReactNode;
}

function reviewIdentity(report: Timelog) {
  return JSON.stringify([report.supabaseId ?? report.id, report.eventSupabaseId ?? report.eid, report.contractorProfileId]);
}

const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n >= 2 && n <= 4 ? few : many;
const countReports = (n: number) => `${n} ${plural(n, 'výkaz', 'výkazy', 'výkazů')}`;
const sumHours = (rows: ReportRow[]) => rows.reduce((sum, row) => sum + calculateTotalHours(row.report.days), 0);
const dateFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('cs-CZ', { ...options, timeZone: 'UTC' });
const monthDate = dateFormat({ day: 'numeric', month: 'long' });
const yearDate = dateFormat({ day: 'numeric', month: 'long', year: 'numeric' });
const weekdayDate = dateFormat({ weekday: 'short', day: 'numeric', month: 'numeric' });
const fullDate = dateFormat({ day: 'numeric', month: 'numeric', year: 'numeric' });

function eventPeriod(event: Event, year: boolean) {
  const from = new Date(event.startDate);
  const to = new Date(event.endDate);
  if (!Number.isFinite(from.valueOf())) return 'Termín není vyplněný';
  const fmt = year ? yearDate : monthDate;
  if (!Number.isFinite(to.valueOf()) || event.startDate === event.endDate) return fmt.format(from);
  if (from.getUTCFullYear() !== to.getUTCFullYear()) return `${yearDate.format(from)} – ${yearDate.format(to)}`;
  if (from.getUTCMonth() === to.getUTCMonth()) return `${from.getUTCDate()}.–${fmt.format(to)}`;
  return `${monthDate.format(from)} – ${fmt.format(to)}`;
}

function AttendanceProgress({ expected, approved, pending }: { expected: number; approved: number; pending: number }) {
  if (!expected) return null;
  const groups = [
    { state: 'approved', count: approved },
    { state: 'pending', count: pending },
    { state: 'other', count: expected - approved - pending },
  ].filter(group => group.count > 0);
  // On large crews the individual gaps would occupy more space than the segments.
  return <div className="approval-progress" aria-hidden="true">{groups.map(({ state, count }) => expected > 50
    ? <span key={state} data-state={state} style={{ flexGrow: count }} />
    : Array.from({ length: count }, (_, index) => <span key={state + index} data-state={state} />))}</div>;
}

interface RowProps {
  role: Role;
  assigneeName?: EventApprovalPanelProps['assigneeName'];
  amountFor?: EventApprovalPanelProps['amountFor'];
  onReview: (row: ReportRow, trigger: HTMLButtonElement) => void;
}
function ReportButton({ row, role, assigneeName, amountFor, onReview, index }: RowProps & { row: ReportRow | DayRow; index: number }) {
  const id = useId();
  const { report, name, bucket } = row;
  const shifts = 'shifts' in row ? row.shifts : null;
  const hours = displayTimelogHours(calculateTotalHours(shifts ?? report.days));
  const days = new Set(report.days.map(day => day.d).filter(Boolean)).size;
  const amount = !shifts ? amountFor?.(report) : null;
  const pending = report.status === 'pending_ch' || report.status === 'pending_coo';
  const assignee = bucket === 'waiting' && pending ? assigneeName?.(report) : null;
  const state = bucket === 'mine' ? queueLabel[role] : getTimelogStatusLabel(report.status);
  const initials = name.trim().split(/\s+/).filter(Boolean);
  const subtitle = days ? `${days} ${plural(days, 'den', 'dny', 'dní')} · ${hours}` : hours;
  return <button type="button" aria-haspopup="dialog" onClick={e => onReview(row, e.currentTarget)}
    aria-label={`Otevřít celý výkaz – ${name}`} aria-describedby={id} data-queue-row={bucket === 'mine' || undefined}
    className={shifts ? 'approval-day-row' : 'approval-person-row'}>
    {!shifts && <span aria-hidden="true" className="approval-initials" data-tone={index % 3}>
      {`${initials[0]?.[0] ?? ''}${initials.length > 1 ? initials[initials.length - 1][0] : ''}`.toLocaleUpperCase('cs')}
    </span>}
    <span className="approval-row-name">
      <strong>{name}</strong>
      {!shifts && <small>{subtitle}</small>}
      {(bucket === 'waiting' || bucket === 'unfinished') && <small>{state}{assignee && ` · ${assignee}`}</small>}
      {report.crewDisputedAt && <small className="approval-dispute">Nesouhlas crew</small>}
    </span>
    {shifts && <span className="approval-shift-times">{shifts.map((shift, i) => shift.f && shift.t
      ? <span key={i}>{shift.f}–{shift.t}</span> : null)}</span>}
    <strong className="approval-row-amount">{shifts ? hours : amount != null ? displayTimelogMoney(amount) : ''}</strong>
    <ChevronRight aria-hidden="true" size={shifts ? 13 : 14} />
    <span className="sr-only" id={id}>{state}. {row.newInQueue && 'Nově ve frontě. '}{hours}
      {assignee && ` · Schvaluje ${assignee}`}{report.crewDisputedAt && ' · Nesouhlas crew'}</span>
  </button>;
}

function PeopleSection({ rows, title, ...props }: RowProps & { rows: ReportRow[]; title?: string }) {
  if (!rows.length) return null;
  return <div className="approval-people">
    {title && <div className="approval-group-heading"><h3>{title}</h3><span>{displayTimelogHours(sumHours(rows))} celkem</span></div>}
    {rows.map((row, index) => <ReportButton key={reviewIdentity(row.report)} row={row} index={index} {...props} />)}
  </div>;
}

function DaySection({ day, history = false, ...props }: RowProps & { day: ApprovalDay; history?: boolean }) {
  const rows = day.rows.filter(row => (row.bucket === 'approved') === history);
  if (!rows.length) return null;
  const date = new Date(day.date);
  const valid = Number.isFinite(date.valueOf());
  const label = valid ? fullDate.format(date) : 'Bez vyplněného data';
  const short = valid ? weekdayDate.format(date) : label;
  const pending = !history && day.pending > 0;
  return <section aria-label={history ? `Historie · ${label}` : label} className="approval-day">
    <header title={`${countReports(day.totalReports)} · ${displayTimelogHours(day.hours)} celkem`}>
      <h3>{short.charAt(0).toUpperCase() + short.slice(1)}</h3>
      <span>{pending ? `${displayTimelogHours(day.pendingHours)} ${props.role === 'crewhead' ? 'k předání' : 'ke schválení'}`
        : `${displayTimelogHours(rows.reduce((sum, row) => sum + calculateTotalHours(row.shifts), 0))} celkem`}</span>
      {pending && <small className="sr-only">{countReports(day.totalReports)} · {displayTimelogHours(day.hours)} celkem</small>}
    </header>
    {rows.map((row, index) => <ReportButton key={reviewIdentity(row.report)} row={row} index={index} {...props} />)}
  </section>;
}

function ApprovedHistory({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!count) return null;
  return <div className="approval-history">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <CircleCheck size={16} aria-hidden="true" /><span>Schválené výkazy <span className="sr-only">({count})</span></span>
      <b aria-hidden="true">{count}</b><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div id={id} className="approval-day-list">{children}</div>}
  </div>;
}

export function EventApprovalPanel({ event, reports, visibleReports, actionableIds, batchIds, personName, assigneeName, roster,
  open, compact = false, reportsComplete = true, includeHistory = false, role, bulkAction, exportAction, amountFor,
  onExpandedChange, onOpenReview, reviewBusy = false, renderReview }: EventApprovalPanelProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = open ?? localOpen;
  const [view, setView] = useState<'people' | 'days'>('days');
  const [selection, setSelection] = useState<{ key: string; wasActionable: boolean } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const hadDetail = useRef(false);
  const queueScroll = useRef<{ element: Element; top: number }[]>([]);
  useLayoutEffect(() => {
    if (expanded) backButton.current?.focus({ preventScroll: true });
    else if (hadDetail.current) {
      for (const { element, top } of queueScroll.current) element.scrollTop = top;
      openButton.current?.focus({ preventScroll: true });
    }
    hadDetail.current = expanded;
  }, [expanded]);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const rows = useMemo(() => eventReportRows(reports, visibleReports, actionableIds, personName, includeHistory),
    [reports, visibleReports, actionableIds, personName, includeHistory]);
  const attendance = useMemo(() => eventAttendance(reports, roster, reportsComplete), [reports, roster, reportsComplete]);
  const pending = rows.filter(row => row.bucket === 'mine');
  const mine = pending.length;
  const fresh = pending.filter(row => row.newInQueue).length;
  const waiting = rows.filter(row => row.bucket === 'waiting');
  const unfinished = rows.filter(row => row.bucket === 'unfinished');
  const approved = rows.filter(row => row.bucket === 'approved');
  const matches = selection ? rows.filter(row => reviewIdentity(row.report) === selection.key) : [];
  const selected = matches.length === 1 && (!selection?.wasActionable || matches[0].bucket === 'mine') ? matches[0] : null;
  const restoreFocus = () => requestAnimationFrame(() => {
    const previous = triggerRef.current;
    const fallback = panel.current?.querySelector<HTMLButtonElement>('button[data-queue-row]')
      ?? panel.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    (previous?.isConnected && previous.getClientRects().length ? previous : fallback)?.focus({ preventScroll: true });
  });
  useEffect(() => { if (selection && !selected) setSelection(null); }, [selection, selected]);
  const rowProps: RowProps = { role, assigneeName, amountFor, onReview: (row, trigger) => {
    if (onOpenReview?.(row.report)) return;
    triggerRef.current = trigger;
    setSelection({ key: reviewIdentity(row.report), wasActionable: row.bucket === 'mine' });
  } };
  const closeReview = () => { if (!reviewBusy) setSelection(null); };
  const changeExpanded = (next: boolean) => {
    if (next) {
      queueScroll.current = [];
      for (let element = openButton.current?.parentElement; element; element = element.parentElement) {
        if (element.scrollTop) queueScroll.current.push({ element, top: element.scrollTop });
      }
    }
    setLocalOpen(next);
    setSelection(null);
    onExpandedChange?.(next);
  };
  const swipeRef = useApprovalBackSwipe<HTMLElement>(() => changeExpanded(false), expanded && !selected && !reviewBusy);
  const detailRef = useCallback((node: HTMLElement | null) => { panel.current = node; swipeRef(node); }, [swipeRef]);

  const hours = sumHours(pending);
  const allFresh = mine > 0 && fresh === mine;
  const allApproved = attendance.complete && attendance.expected > 0 && attendance.approved === attendance.expected;
  const missing = attendance.missing.length;
  const missingLabel = `${missing} ${plural(missing, 'člověk', 'lidé', 'lidí')} bez výkazu`;
  const submitted = `Odevzdáno ${attendance.submitted}${attendance.complete ? ' z ' + attendance.expected : ''}`;
  const approvedLabel = `${attendance.approved} schváleno`;
  const incomplete = 'Údaje o obsazení a výkazech nejsou úplné.';
  const freshLabel = `${fresh} ${plural(fresh, 'nový', 'nové', 'nových')}`;
  const countLabel = mine ? countReports(mine) : countReports(visibleReports.length);
  const status = mine ? role === 'coo' ? `${mine} ${plural(mine, 'čeká', 'čekají', 'čeká')} na schválení`
    : allFresh ? `${freshLabel} od posledního schválení` : `${countLabel} ke kontrole`
    : waiting.length ? `Ve schvalování (${waiting.length})` : unfinished.length ? `K doplnění (${unfinished.length})`
    : countLabel;
  const openCard = <button ref={openButton} type="button" aria-label={`Otevřít akci ${event.name}`}
    onClick={() => changeExpanded(true)} className="approval-card-trigger" />;

  if (!expanded) {
    const caption = missing ? missingLabel : submitted.toLocaleLowerCase('cs');
    return <section aria-label={`Schvalování akce ${event.name}`} className={`approval-card${compact ? ' approval-card--compact' : ''}`}>
      {compact ? <>
        <div className="approval-card-line"><h2>{event.name}</h2>
          <span className="approval-pill" data-tone={fresh ? 'pending' : 'muted'}>{allFresh ? freshLabel : countLabel}</span></div>
        <p className="approval-compact-metadata"><span className="approval-job">{event.job}</span>
          <span>{fresh ? allFresh ? 'Nově po posledním schválení' : `${fresh} nově ve frontě`
            : missing && attendance.approved ? `${approvedLabel} · ${missingLabel}` : submitted}</span></p>
      </> : <>
        <div className="approval-card-line"><span className="approval-job">{event.job}</span>
          <ArrowUpRight size={17} aria-hidden="true" className={fresh ? 'approval-accent' : ''} /></div>
        <h2>{event.name}</h2><p>{eventPeriod(event, false)}</p>
        <div className="approval-card-line"><span className="approval-pill" data-tone={mine ? 'pending' : 'muted'}>{status}</span>
          {mine > 0 && <strong>{displayTimelogHours(hours)}</strong>}</div>
        {fresh > 0 && !allFresh && <p>{fresh} nově ve frontě</p>}
        <p>{approvedLabel} · {caption}</p>
        {attendance.drafts.length > 0 && <p>Neodeslaný koncept ({attendance.drafts.length})</p>}
      </>}
      {!attendance.complete && <p>{incomplete}</p>}{openCard}
    </section>;
  }

  const eligible = batchIds ? pending.filter(row => batchIds.has(row.report.id)) : pending;
  const amounts = eligible.map(row => amountFor?.(row.report) ?? null);
  const amount = amounts.every((value): value is number => value !== null) ? amounts.reduce((sum, value) => sum + value, 0) : null;
  const peoplePending = new Set(pending.map(row => row.report.contractorProfileId).filter(Boolean)).size;
  const days = view === 'days' ? eventApprovalDays(rows, reports) : [];
  const unlistedDrafts = attendance.drafts.filter(draft => !rows.some(row => row.report.id === draft.id));
  const next = role === 'crewhead' ? 'k předání' : 'ke schválení';
  const summaryTitle = mine ? allFresh ? plural(mine, 'Nový výkaz', 'Nové výkazy', 'Nových výkazů')
    : `${plural(mine, 'Výkaz', 'Výkazy', 'Výkazů')} ${next}`
    : allApproved ? 'Všechny výkazy schváleny' : waiting.length ? 'Ve schvalování' : unfinished.length || missing ? 'K doplnění' : 'Schváleno';
  const summaryCount = mine || waiting.length || (unfinished.length + missing) || attendance.approved;
  const summarySub = allFresh ? `${plural(mine, 'čeká', 'čekají', 'čeká')} na tvé schválení`
    : mine ? `${displayTimelogHours(hours)} k vyřízení` : null;
  return <section data-approval-detail data-approval-event-detail ref={detailRef} aria-label={`Schvalování akce ${event.name}`} className="approval-event">
    <header className="approval-event-header">
      <button data-approval-back ref={backButton} type="button" aria-label="Zpět na schvalování" onClick={() => changeExpanded(false)}>
        <ChevronLeft size={19} aria-hidden="true" />Schvalování</button>
      <div className="approval-export">{exportAction}</div>
    </header>
    <div className="approval-event-content">
      <div className="approval-heading">
        <div className="approval-card-line"><span className="approval-job">{event.job}</span><span className="approval-pill" data-tone="muted">{ROLE_SHORT_LABELS[role]}</span></div>
        <h1>{event.name}</h1><p>{eventPeriod(event, true)}</p>
      </div>
      <section aria-label="Účast za celou akci" className={`approval-summary${missing ? ' approval-summary--partial' : ''}`}>
        <div className="approval-summary-lead"><strong>{summaryCount}</strong><div>
          <h2>{summaryTitle}</h2>{summarySub && <p>{summarySub}</p>}{fresh > 0 && !allFresh && <p>{fresh} nově ve frontě</p>}
        </div></div>
        {attendance.complete && <AttendanceProgress expected={attendance.expected} approved={attendance.approved}
          pending={Math.min(peoplePending, attendance.submitted - attendance.approved)} />}
        <div className="approval-summary-counts"><span>{approvedLabel}</span><span>{submitted}</span></div>
        {!attendance.complete && <p>{incomplete}</p>}
      </section>
      <div aria-label="Přehled akce" role="group" className="approval-view-toggle">
        {(['days', 'people'] as const).map(mode => <button key={mode} type="button" aria-pressed={view === mode}
          onClick={() => setView(mode)}>{mode === 'people' ? 'Lidé' : 'Dny'}</button>)}
      </div>
      <div className="approval-event-lists">
        {view === 'days' ? <div className="approval-day-list">
          {days.map(day => <DaySection key={day.date} day={day} {...rowProps} />)}
        </div> : <>
          <PeopleSection rows={pending} title={role === 'crewhead' ? 'K předání COO' : 'Ke schválení'} {...rowProps} />
          <PeopleSection rows={waiting} title="Ve schvalování" {...rowProps} />
          <PeopleSection rows={unfinished} title="K doplnění" {...rowProps} />
        </>}
        {attendance.missing.map(person => <div className="approval-missing" key={person.contractorProfileId}>
          <Clock3 size={16} aria-hidden="true" /><div><strong>{person.name || 'Člen crew'}</strong><small>Výkaz zatím chybí</small></div>
        </div>)}
        {unlistedDrafts.map(report => <div className="approval-missing" key={reviewIdentity(report)}>
          <Clock3 size={16} aria-hidden="true" /><div><strong>{personName(report)}</strong><small>Neodeslaný koncept</small></div>
        </div>)}
        <ApprovedHistory count={approved.length}>
          {view === 'days' ? days.map(day => <DaySection key={day.date} day={day} history {...rowProps} />)
            : <PeopleSection rows={approved} {...rowProps} />}
        </ApprovedHistory>
        {!rows.length && !missing && !unlistedDrafts.length && <p className="approval-empty">Pro toto zobrazení tu nejsou žádné výkazy.</p>}
      </div>
    </div>
    {eligible.length > 0 && bulkAction && <footer className="approval-footer"><div className="approval-batch">
      <div className="approval-batch-summary"><span>{eligible.length === 1 && missing ? '1 odevzdaný výkaz' : countReports(eligible.length)} · {displayTimelogHours(sumHours(eligible))}</span>
        {amount !== null && <strong>{displayTimelogMoney(amount)}</strong>}</div>
      {bulkAction}
    </div></footer>}
    <Dialog open={Boolean(selected)} onOpenChange={isOpen => { if (!isOpen) closeReview(); }}>
      {selected && <TimelogReviewContent role={role} busy={reviewBusy} person={selected.name} event={event} dismiss={closeReview} onCloseAutoFocus={e => {
        e.preventDefault();
        if (!document.querySelector('[role="dialog"][data-state="open"]')) restoreFocus();
      }}>
        {renderReview(selected.report, closeReview)}
      </TimelogReviewContent>}
    </Dialog>
  </section>;
}
