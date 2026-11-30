import { useState } from 'react';
import { CalendarDays, CalendarPlus, Car, Check, ChevronDown, ChevronLeft, ChevronRight, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Contractor, Event, Timelog, TimelogDay } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { createTimelogDayEntryId, getTimelogDayEntryKey, resolveTimelogDayDefaults } from '../services/timelog-day-ui';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';
import './manager-report-fields.css';

export type ManagerReportPage = 'editor' | 'days' | 'costs';

interface ManagerReportFieldsProps {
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

export function ManagerReportFields({ timelog, originalReport, event, contractor, busy, showReviewNoteEditor = true,
  managerPage, onManagerPageChange, onChange }: ManagerReportFieldsProps) {
  const [initialReport] = useState(timelog);
  const original = originalReport ?? initialReport;
  const [localPage, setLocalPage] = useState<ManagerReportPage>('editor');
  const [selected, setSelected] = useState(() => timelog.days.map(day => day.d).sort()[0] || event.startDate);
  const [addingDate, setAddingDate] = useState(false);
  const [additionalDate, setAdditionalDate] = useState('');
  const page = managerPage ?? localPage;
  const dates = [...new Set(timelog.days.map(day => day.d))].sort();
  const navigableDates = [...new Set([...dates, selected])].sort();
  const index = navigableDates.indexOf(selected);
  const firstDate = navigableDates[0];
  const lastDate = navigableDates[navigableDates.length - 1];
  const entries = timelog.days.map((day, position) => ({ day, position })).filter(({ day }) => day.d === selected);
  const days = entries.map(({ day }) => day);
  const originals = original.days.filter(day => day.d === selected);
  const originalHint = originalSegmentHint(originals, days);
  const openPage = (next: ManagerReportPage) => {
    setLocalPage(next);
    onManagerPageChange?.(next);
    setAddingDate(false);
    setAdditionalDate('');
  };
  const selectDay = (date: string) => {
    setSelected(date);
    openPage('editor');
  };
  const changeEntry = (position: number, patch: Partial<TimelogDay>) => onChange({
    ...timelog, days: timelog.days.map((day, i) => i === position ? { ...day, ...patch } : day),
  });
  const addEntry = (date: string) => {
    const defaults = resolveTimelogDayDefaults(date, event);
    onChange({ ...timelog, days: [...timelog.days, { ...defaults, id: createTimelogDayEntryId(), f: '', t: '' }] });
    selectDay(date);
  };
  return <fieldset disabled={busy} className="manager-report-fields">
    {managerPage === undefined && page !== 'editor' && <button type="button" className="mr-back" onClick={() => openPage('editor')}>
      <ChevronLeft size={16} /> Zpět na časové úseky
    </button>}
    {page === 'days' && <>
      <header className="mr-subheading">
        <span className="mr-eyebrow">{contractor.name}</span>
        <h3>{firstDate.slice(0, 7) === lastDate.slice(0, 7) ? monthLabel(firstDate) : monthLabel(firstDate) + ' – ' + monthLabel(lastDate)}</h3>
        <p>{plural(dates.length, 'vykázaný den', 'vykázané dny', 'vykázaných dní')} · {plural(timelog.days.length, 'časový úsek', 'časové úseky', 'časových úseků')}</p>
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
      <div className="mr-day-nav">
        <button type="button" aria-label="Předchozí den" disabled={index === 0} onClick={() => selectDay(navigableDates[index - 1])}><ChevronLeft size={16} /></button>
        <button className="mr-day-current" type="button" aria-label="Vybrat den" onClick={() => openPage('days')}>
          <CalendarDays size={15} /><strong>{shortDate(selected)}</strong><small>{index + 1} / {navigableDates.length}</small><ChevronDown size={14} />
        </button>
        <button type="button" aria-label="Další den" disabled={index === navigableDates.length - 1} onClick={() => selectDay(navigableDates[index + 1])}><ChevronRight size={16} /></button>
      </div>
      <section className="mr-segments" aria-label="Úseky vybraného dne">
        <div className="mr-section-heading"><h3>{formatDate(selected, { weekday: 'long' })}</h3><small>Celkem {displayTimelogHours(calculateTotalHours(days))}</small></div>
        {entries.map(({ day, position }, n) => <fieldset className="mr-segment" key={getTimelogDayEntryKey(day, position)} aria-label={'Úsek ' + (n + 1)}>
          <div className="mr-segment-toolbar">
            <span className="mr-eyebrow">Úsek {n + 1}</span>
            <label className="mr-choice"><span aria-hidden="true">{phaseLabel(day)}</span><ChevronDown size={11} />
              <select aria-label={'Fáze úseku ' + (n + 1)} value={day.type}
                onChange={e => changeEntry(position, { type: e.target.value as TimelogDay['type'] })}>
                {PHASE_CONFIG.map(phase => <option key={phase.type} value={phase.type}>{phase.label}</option>)}
              </select>
            </label>
            <button type="button" className="mr-remove" aria-label={'Odebrat úsek ' + (n + 1)} disabled={Boolean(day.note?.trim())}
              title={day.note?.trim() ? 'Úsek s původní poznámkou crew musí zůstat ve výkazu.' : undefined}
              onClick={() => onChange({ ...timelog, days: timelog.days.filter((_, i) => i !== position) })}><Trash2 size={15} /></button>
          </div>
          <div className="mr-times">{(['f', 't'] as const).map(key => <label key={key}>
            <span>{key === 'f' ? 'Od' : 'Do'}</span>
            <strong className="mr-touch-time" aria-hidden="true">{day[key] || '–:–'}</strong>
            <input type="time" aria-label={key === 'f' ? 'Od' : 'Do'} value={day[key]} onChange={e => changeEntry(position, { [key]: e.target.value })} />
          </label>)}<strong>{displayTimelogHours(calculateDayHours(day.f, day.t))}</strong></div>
        </fieldset>)}
        <button type="button" className="mr-add" onClick={() => addEntry(selected)}><Plus size={15} />Přidat časový úsek</button>
        {originalHint && <p className="mr-original-hint">{originalHint}</p>}
      </section>
      <div className="mr-links">
        <button type="button" onClick={() => openPage('costs')}>Jídlo a poznámky ke dni <ChevronRight size={15} /></button>
        <button type="button" onClick={() => openPage('costs')}>Cestovné za celý výkaz <strong>{timelog.km.toLocaleString('cs-CZ')} km <ChevronRight size={12} /></strong></button>
      </div>
    </>}
    {page === 'costs' && <>
      <header className="mr-subheading">
        <span className="mr-eyebrow">{contractor.name}</span>
        <h3>{formatDate(selected, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        <p>{event.name} · {plural(entries.length, 'časový úsek', 'časové úseky', 'časových úseků')}</p>
      </header>
      {event.mealAllowanceEnabled && <section>
        <div className="mr-section-heading"><h3>Stravné</h3><small>Povoleno pro tuto akci</small></div>
        {entries.map(({ day, position }, n) => {
          const selectedMeals = normalizeMealSelection(day);
          const mealValue = selectedMeals.join(',');
          const mealNames = MEAL_CONFIG.filter(meal => selectedMeals.includes(meal.type)).map(meal => meal.label).join(' + ');
          return <div className="mr-meal" key={getTimelogDayEntryKey(day, position)}><strong>{timeRange(day)}</strong>
            <label className="mr-choice" data-active={Boolean(mealValue)}><span>{mealNames || 'Bez jídla'}</span><ChevronDown size={11} />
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
        <p className="mr-allowance">Náhrada za jídlo <strong>{displayTimelogMoney(calculateMealAllowance(days))}</strong></p>
      </section>}
      <section>
        <div className="mr-section-heading"><h3>Cestovné</h3><small>Za celý výkaz</small></div>
        <div className="mr-travel">
          <label><Car size={15} /><input type="number" inputMode="decimal" min="0" step="0.01" aria-label="Cestovné celkem (km)"
            value={timelog.km} onChange={e => onChange({ ...timelog, km: Math.max(0, Number(e.target.value)) })} /><span>km</span></label>
          <span>× {KM_RATE.toLocaleString('cs-CZ', { minimumFractionDigits: 2 })} Kč = {displayTimelogMoney(timelog.km * KM_RATE)}</span>
        </div>
      </section>
      <section aria-label="Poznámka Crew" className="mr-crew-note">
        <h4><LockKeyhole size={14} />{contractor.name} · Poznámka Crew</h4>
        {original.note && <p>{original.note}</p>}
        {originals.filter(day => day.note?.trim()).map((day, index) => <p key={getTimelogDayEntryKey(day, index)}>{timeRange(day)} · {day.note}</p>)}
        {!original.note && !originals.some(day => day.note?.trim()) && <p>Crew nepřidala poznámku.</p>}
      </section>
      {showReviewNoteEditor && <label className="mr-review-note">Důvod úpravy pro crew
        <textarea aria-label="Poznámka pro Crew" value={timelog.reviewNote ?? ''} onChange={e => onChange({ ...timelog, reviewNote: e.target.value })} />
      </label>}
    </>}
  </fieldset>;
}
