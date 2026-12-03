import { useMemo, useState } from 'react';
import { CalendarDays, CalendarPlus, Car, Check, ChevronDown, ChevronLeft, ChevronRight, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Contractor, Event, Timelog, TimelogDay } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, isOvernightTimeRange, normalizeMealSelection } from '../../../utils';
import { buildEventScheduleDays } from '../../events/services/event-schedule';
import { buildTimelogCalendarDates, createTimelogDayEntryId, getTimelogDayEntryKey, resolveTimelogDayDefaults } from '../services/timelog-day-ui';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';
import './manager-report-fields.css';

export type ManagerReportPage = 'editor' | 'days';

interface ManagerReportFieldsProps {
  crew?: boolean;
  selectedDate?: string;
  onSelectedDateChange?: (date: string) => void;
  timelog: Timelog;
  originalReport?: Timelog;
  event: Event;
  contractor: Contractor;
  busy?: boolean;
  showReviewNoteEditor?: boolean;
  managerPage?: ManagerReportPage;
  onManagerPageChange?: (page: ManagerReportPage) => void;
  onChange: (next: Timelog) => void;
}

const cap = (value: string) => value.charAt(0).toLocaleUpperCase('cs') + value.slice(1);
const formatDate = (iso: string, options: Intl.DateTimeFormatOptions) =>
  cap(new Date(iso + 'T12:00:00').toLocaleDateString('cs-CZ', options));
const monthLabel = (iso: string) => formatDate(iso, { month: 'long', year: 'numeric' });
const phaseLabel = (day: TimelogDay) => PHASE_CONFIG.find(phase => phase.type === day.type)?.label;
const shortDate = (iso: string) => formatDate(iso, { weekday: 'short', day: 'numeric', month: 'numeric' });
const timeRange = (day: TimelogDay) => `${day.f || '–'}–${day.t || '–'}`;
const plural = (count: number, one: string, few: string, many: string) =>
  `${count} ${count === 1 ? one : count >= 2 && count <= 4 ? few : many}`;
const segmentCount = (n: number) => plural(n, 'úsek', 'úseky', 'úseků');

function originalSegmentHint(before: TimelogDay[], after: TimelogDay[]) {
  // Match as a multiset: older reports can have repeated segments and no row UUIDs.
  const remaining = [...after];
  const changed = before.filter(day => {
    const found = remaining.findIndex(next => day.f === next.f && day.t === next.t && day.type === next.type);
    if (found < 0) return true;
    remaining.splice(found, 1);
    return false;
  });
  if (!changed.length && !remaining.length) return null;
  if (!before.length) return 'Původně bez vykázaného úseku';
  if (changed.length === 1 && remaining.length === 1) {
    const old = changed[0];
    const next = remaining[0];
    if (!old.id || !next.id || old.id === next.id) {
      if (old.f === next.f && old.t === next.t) return `Původní fáze úseku ${before.indexOf(old) + 1} · ${phaseLabel(old)}`;
      const scope = before.length === 1 ? 'práce' : old.f >= '18:00' ? 'večerní práce' : `úseku ${before.indexOf(old) + 1}`;
      if (old.f === next.f && old.t) return `Původní konec ${scope} ${old.t}`;
      if (old.t === next.t && old.f) return `Původní začátek ${scope} ${old.f}`;
    }
  }
  return 'Původní rozsah práce ' + before.map(timeRange).join(' · ');
}

export function ReportTravelField({ timelog, onChange, manager = false }: {
  timelog: Timelog; onChange: (next: Timelog) => void; manager?: boolean;
}) {
  const rate = KM_RATE.toLocaleString('cs-CZ', { minimumFractionDigits: 2 });
  return <section className={manager ? 'mr-manager-travel' : 'mr-report-travel'}>
    <div className="mr-section-heading">{manager ? <small>Za celý výkaz</small>
      : <><h3>Cestovné</h3><small>Za celý výkaz</small></>}</div>
    <div className="mr-travel">
      {manager && <strong>Cestovné</strong>}
      <label>{!manager && <Car size={15} />}<input type="number" inputMode="decimal" min="0" step="0.01" aria-label="Cestovné celkem (km)"
        value={timelog.km} onChange={e => onChange({ ...timelog, km: Math.max(0, Number(e.target.value)) })} /><span>km</span></label>
      <span>× {rate} {manager ? 'Kč/km' : 'Kč ='} {!manager && displayTimelogMoney(timelog.km * KM_RATE)}</span>
      {manager && <strong>{displayTimelogMoney(timelog.km * KM_RATE)}</strong>}
    </div>
  </section>;
}

export function ManagerReportFields({ timelog, originalReport, event, contractor, busy, showReviewNoteEditor = true,
  managerPage, onManagerPageChange, onChange, crew = false, selectedDate, onSelectedDateChange }: ManagerReportFieldsProps) {
  const [initialReport] = useState(timelog);
  const original = originalReport ?? initialReport;
  const confirmationBefore = crew && timelog.status === 'pending_crew_confirmation' ? timelog.crewConfirmationSnapshot?.before : undefined;
  const [localPage, setLocalPage] = useState<ManagerReportPage>('editor');
  const recordedDates = [...new Set(timelog.days.map(day => day.d))].sort();
  const plannedDates = useMemo(() => {
    if (!crew) return [];
    return event.scheduleVersion === 2
      ? buildEventScheduleDays(event).map(day => day.d)
      : buildTimelogCalendarDates(event);
  }, [crew, event]);
  // A removed interval may be the only record of an extra day outside the planned event.
  const previousDates = confirmationBefore?.days.map(day => day.d) ?? [];
  const dates = [...new Set([...recordedDates, ...plannedDates, ...previousDates])].sort();
  const [localDate, setLocalDate] = useState(() => recordedDates[0] ?? dates[0] ?? event.startDate);
  const selected = selectedDate || localDate;
  const [addingDate, setAddingDate] = useState(false);
  const [additionalDate, setAdditionalDate] = useState('');
  const page = managerPage ?? localPage;
  const navigableDates = [...new Set([...dates, selected])].sort();
  const index = navigableDates.indexOf(selected);
  const firstDate = navigableDates[0];
  const lastDate = navigableDates[navigableDates.length - 1];
  const entries = timelog.days.map((day, position) => ({ day, position })).filter(({ day }) => day.d === selected);
  const days = entries.map(({ day }) => day);
  const defaultDay = (date: string): TimelogDay => {
    const defaults = resolveTimelogDayDefaults(date, event);
    return crew && event.scheduleVersion !== 2 ? defaults : { ...defaults, f: '', t: '' };
  };
  // An empty planned date can be edited immediately, but merely opening it must never record hours.
  const fields = crew && entries.length === 0 ? [{ day: defaultDay(selected), position: -1 }] : entries;
  const compactMeal = !crew && fields.length === 1 && !normalizeMealSelection(fields[0].day).length;
  const originals = (confirmationBefore ?? original).days.filter(day => day.d === selected);
  const originalHint = !crew || confirmationBefore ? originalSegmentHint(originals, days) : null;
  const openPage = (next: ManagerReportPage) => {
    setLocalPage(next);
    onManagerPageChange?.(next);
    setAddingDate(false);
    setAdditionalDate('');
  };
  const selectDay = (date: string) => {
    setLocalDate(date);
    onSelectedDateChange?.(date);
    openPage('editor');
  };
  const changeEntry = (position: number, patch: Partial<TimelogDay>) => onChange({
    ...timelog, days: position === -1
      ? [...timelog.days, { ...defaultDay(selected), ...(patch.note !== undefined || patch.meals !== undefined ? { f: '', t: '' } : {}), ...patch, id: createTimelogDayEntryId() }]
      : timelog.days.map((day, i) => i === position ? { ...day, ...patch } : day),
  });
  const removeEntry = (position: number) => {
    const removed = timelog.days[position];
    const remaining = timelog.days.filter((_, index) => index !== position);
    if (crew && removed.note) {
      // The persisted model stores notes on intervals. Keep the date's note when its interval is removed.
      const next = remaining.findIndex(day => day.d === removed.d);
      if (next >= 0) remaining[next] = { ...remaining[next], note: [removed.note, remaining[next].note].filter(Boolean).join('\n') };
      else remaining.push({ ...defaultDay(removed.d), id: removed.id, f: '', t: '', note: removed.note, meals: [], meal: null });
    }
    onChange({ ...timelog, days: remaining });
  };
  const notedFields = fields.filter(({ day }) => day.note);
  const noteFields = notedFields.length ? notedFields : fields.slice(0, 1);
  const addEntry = (date: string) => {
    const newEntry = () => ({ ...defaultDay(date), id: createTimelogDayEntryId() });
    const addingToEmptyCard = crew && page === 'editor' && date === selected && !entries.length;
    const additions = addingToEmptyCard ? [newEntry(), newEntry()] : [newEntry()];
    onChange({ ...timelog, days: [...timelog.days, ...additions] });
    selectDay(date);
  };
  return <fieldset disabled={busy} className="manager-report-fields">
    {managerPage === undefined && page !== 'editor' && <button type="button" className="mr-back" onClick={() => openPage('editor')}>
      <ChevronLeft size={16} /> Zpět na časové úseky
    </button>}
    {page === 'days' && <>
      <header className="mr-subheading">
        <span className="mr-eyebrow">{crew ? [event.job !== event.name && event.job, event.name].filter(Boolean).join(' · ') : contractor.name}</span>
        <h3>{firstDate.slice(0, 7) === lastDate.slice(0, 7) ? monthLabel(firstDate) : monthLabel(firstDate) + ' – ' + monthLabel(lastDate)}</h3>
        <p>{plural(recordedDates.length, 'vykázaný den', 'vykázané dny', 'vykázaných dní')} · {plural(timelog.days.length, 'časový úsek', 'časové úseky', 'časových úseků')}</p>
      </header>
      <div className="mr-day-list">{dates.map(date => {
        const shifts = timelog.days.filter(day => day.d === date);
        const active = date === selected;
        return <button type="button" key={date} aria-pressed={active} onClick={() => selectDay(date)}>
          <span className="mr-day-times"><strong>{shortDate(date)}</strong><small>{shifts.map(timeRange).join('  ·  ')}</small></span>
          <small>{segmentCount(shifts.length)}</small><strong>{displayTimelogHours(calculateTotalHours(shifts))}</strong>
          {active ? <Check size={15} /> : <ChevronRight size={15} />}
        </button>;
      })}</div>
      {addingDate ? <div className="mr-add-date">
        <label>Datum dalšího dne<input type="date" value={additionalDate} onChange={e => setAdditionalDate(e.target.value)} /></label>
        <button type="button" className="mr-add" disabled={!additionalDate}
          onClick={() => dates.includes(additionalDate) ? selectDay(additionalDate) : addEntry(additionalDate)}>Vybrat datum</button>
      </div> : <button type="button" className="mr-add" onClick={() => setAddingDate(true)}><CalendarPlus size={15} /> Přidat další den</button>}
    </>}
    {page === 'editor' && <>
      {(!crew || navigableDates.length > 1) && <div className="mr-day-nav">
        <button type="button" aria-label="Předchozí den" disabled={index === 0} onClick={() => selectDay(navigableDates[index - 1])}><ChevronLeft size={16} /></button>
        <button className="mr-day-current" type="button" aria-label="Vybrat den" onClick={() => openPage('days')}>
          <CalendarDays size={15} /><strong>{shortDate(selected)}</strong><small>{index + 1} / {navigableDates.length}</small><ChevronDown size={14} />
        </button>
        <button type="button" aria-label="Další den" disabled={index === navigableDates.length - 1} onClick={() => selectDay(navigableDates[index + 1])}><ChevronRight size={16} /></button>
      </div>}
      <section className="mr-segments" aria-label="Úseky vybraného dne">
        <div className="mr-section-heading"><h3>{formatDate(selected, crew && navigableDates.length === 1 ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'long' })}</h3><small>Celkem {displayTimelogHours(calculateTotalHours(days))}</small></div>
        {fields.map(({ day, position }, n) => <fieldset className="mr-segment" key={crew && !n ? selected : getTimelogDayEntryKey(day, position)} aria-label={'Úsek ' + (n + 1)}>
          <div className="mr-segment-toolbar">
            <span className="mr-eyebrow">Úsek {n + 1}</span>
            <label className="mr-choice" data-phase={day.type}><span aria-hidden="true">{phaseLabel(day)}</span><ChevronDown size={11} />
              <select aria-label={'Fáze úseku ' + (n + 1)} value={day.type}
                onChange={e => changeEntry(position, { type: e.target.value as TimelogDay['type'] })}>
                {PHASE_CONFIG.map(phase => <option key={phase.type} value={phase.type}>{phase.label}</option>)}
              </select>
            </label>
            <button type="button" className="mr-remove" aria-label={'Odebrat úsek ' + (n + 1)} disabled={position < 0 || (!crew && Boolean(day.note?.trim()))}
              title={!crew && day.note?.trim() ? 'Úsek s původní poznámkou crew musí zůstat ve výkazu.' : undefined}
              onClick={() => removeEntry(position)}><Trash2 size={15} /></button>
          </div>
          <div className="mr-times">{(['f', 't'] as const).map(key => <label key={key}>
            <span>{key === 'f' ? 'Od' : 'Do'}</span>
            <strong className="mr-touch-time" aria-hidden="true">{day[key] ? day[key].padStart(5, '0') : '–:–'}</strong>
            <input type="time" aria-label={key === 'f' ? 'Od' : 'Do'} value={day[key] && day[key].padStart(5, '0')} onChange={e => changeEntry(position, { [key]: e.target.value })} />
          </label>)}<strong>{displayTimelogHours(calculateDayHours(day.f, day.t))}</strong></div>
          {crew && isOvernightTimeRange(day.f, day.t) && <small className="text-xs text-[var(--nodu-text-soft)]">Konec následující den</small>}
        </fieldset>)}
        <button type="button" className="mr-add" onClick={() => addEntry(selected)}><Plus size={15} />Přidat časový úsek</button>
        {originalHint && <p className="mr-original-hint">{originalHint}</p>}
      </section>
      {crew && navigableDates.length === 1 && <button className="mr-back" type="button" onClick={() => {
        openPage('days');
        setAddingDate(true);
      }}><CalendarPlus size={15} /> Přidat další den</button>}
      {event.mealAllowanceEnabled && <section className="mr-day-meals" data-compact={compactMeal || undefined}>
        <div className="mr-section-heading"><h3>Stravné</h3>{crew && timelog.status !== 'rejected' && <small>Povoleno pro tuto akci</small>}</div>
        {fields.map(({ day, position }, n) => {
          const selectedMeals = normalizeMealSelection(day);
          const mealValue = selectedMeals.join(',');
          const mealNames = MEAL_CONFIG.filter(meal => selectedMeals.includes(meal.type))
            .map((meal, index) => index ? meal.label.toLocaleLowerCase('cs-CZ') : meal.label).join(' + ');
          return <div className="mr-meal" key={getTimelogDayEntryKey(day, position)}>{!compactMeal && <strong>{timeRange(day)}</strong>}
            <label className="mr-choice" data-active={Boolean(mealValue)}><span>{mealNames || (crew ? 'Bez jídla' : 'Přidat jídlo')}</span><ChevronDown size={11} />
              <select aria-label={'Jídlo v úseku ' + (n + 1)} value={mealValue} onChange={e => {
                const meals = MEAL_CONFIG.filter(meal => e.target.value.split(',').includes(meal.type)).map(meal => meal.type);
                changeEntry(position, { meals, meal: meals[0] ?? null });
              }}>
                <option value="">Bez jídla</option>{MEAL_CONFIG.map(meal => <option key={meal.type} value={meal.type}>{meal.label}</option>)}
                <option value="obed,vecere">Oběd + večeře</option>
              </select>
            </label>
          </div>;
        })}
        {!compactMeal && <p className="mr-allowance">Náhrada za jídlo <strong>{displayTimelogMoney(calculateMealAllowance(days))}</strong></p>}
      </section>}
      {crew ? <section className="mr-day-notes">
        <h3>Poznámka ke dni</h3>
        {noteFields.map(({ day, position }) => <label key={noteFields.length === 1 ? selected : position}>
          {noteFields.length > 1 && <span>{timeRange(day)}</span>}
          <textarea aria-label={noteFields.length > 1 ? `Poznámka ke dni · ${timeRange(day)}` : 'Poznámka ke dni'}
            value={day.note ?? ''} onChange={e => changeEntry(position, { note: e.target.value })} />
        </label>)}
      </section> : <>
        <section className="mr-locked-day" aria-label="Poznámka Crew ke dni">
          <h4><LockKeyhole size={14} />Poznámka Crew ke dni</h4>
          {originals.some(day => day.note?.trim()) ? originals.filter(day => day.note?.trim()).map((day, i) =>
            <p key={getTimelogDayEntryKey(day, i)}>{originals.length > 1 ? timeRange(day) : formatDate(selected, { day: 'numeric', month: 'numeric', year: 'numeric' })} · {day.note}</p>)
            : <p>Crew nepřidala poznámku.</p>}
        </section>
        <ReportTravelField timelog={timelog} onChange={onChange} manager />
        <section aria-label="Poznámka Crew k celému výkazu" className="mr-crew-note">
          <h4><LockKeyhole size={14} />Poznámka Crew k celému výkazu</h4>
          <p>{original.note || 'Crew nepřidala poznámku.'}</p>
        </section>
      </>}
      {!crew && showReviewNoteEditor && <label className="mr-review-note">Důvod úpravy pro crew
        <textarea aria-label="Poznámka pro Crew" value={timelog.reviewNote ?? ''} onChange={e => onChange({ ...timelog, reviewNote: e.target.value })} />
      </label>}
    </>}
  </fieldset>;
}
