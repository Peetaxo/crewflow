import { useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Textarea } from '../../../components/ui/textarea';
import { MEAL_CONFIG, PHASE_CONFIG } from '../../../constants';
import { KM_RATE } from '../../../data';
import type { Contractor, Event, Timelog, TimelogDay } from '../../../types';
import { calculateDayHours, calculateMealAllowance, calculateTotalHours, normalizeMealSelection } from '../../../utils';
import { createTimelogDayEntryId, resolveTimelogDayDefaults } from '../services/timelog-day-ui';
import { displayTimelogHours, displayTimelogMoney } from './timelog-summary-format';

const dateLabel = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
const row = 'flex w-full min-h-11 items-center justify-between gap-2 border-b border-[var(--nodu-border)] py-2 text-left text-sm';

export function ManagerReportFields({ timelog, event, contractor, busy, showReviewNoteEditor = true, onChange }: {
  timelog: Timelog; event: Event; contractor: Contractor; busy?: boolean; showReviewNoteEditor?: boolean;
  onChange: (next: Timelog) => void;
}) {
  const [page, setPage] = useState<'editor' | 'days' | 'costs'>('editor');
  const [selected, setSelected] = useState(timelog.days[0]?.d || event.startDate);
  const [additionalDate, setAdditionalDate] = useState('');
  const dates = [...new Set([...timelog.days.map(day => day.d), selected])].sort();
  const index = dates.indexOf(selected);
  const entries = timelog.days.map((day, position) => ({ day, position })).filter(({ day }) => day.d === selected);
  const setDay = (date: string) => { setSelected(date); setPage('editor'); };
  const add = (date: string) => {
    if (!date) return;
    onChange({ ...timelog, days: [...timelog.days, { ...resolveTimelogDayDefaults(date, event), id: createTimelogDayEntryId() }] });
    setDay(date); setAdditionalDate('');
  };
  const change = (position: number, patch: Partial<TimelogDay>) => onChange({
    ...timelog, days: timelog.days.map((day, i) => i === position ? { ...day, ...patch } : day),
  });
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    {page === 'days' ? <>
      <Button variant="ghost" onClick={() => setPage('editor')}><ChevronLeft /> Vybrat den</Button>
      {dates.map(date => {
        const shifts = timelog.days.filter(d => d.d === date);
        return <button type="button" key={date} onClick={() => setDay(date)} aria-pressed={date === selected} className={row}>
          <span><strong>{dateLabel(date)}</strong><small className="block">{shifts.map(d => d.f + '–' + d.t).join(' · ')}</small></span>
          <span>{displayTimelogHours(calculateTotalHours(shifts))} ›</span>
        </button>;
      })}
      <div className="flex gap-2"><Input type="date" value={additionalDate} aria-label="Datum dalšího dne" onChange={e => setAdditionalDate(e.target.value)} />
        <Button variant="outline" disabled={!additionalDate} onClick={() => dates.includes(additionalDate) ? setDay(additionalDate) : add(additionalDate)}>Přidat další den</Button></div>
    </> : page === 'costs' ? <>
      <Button variant="ghost" onClick={() => setPage('editor')}><ChevronLeft /> Zpět na časové úseky</Button>
      <h3 className="text-lg font-semibold">Podklady výkazu · {dateLabel(selected)}</h3>
      {event.mealAllowanceEnabled && <section><h4 className="font-semibold">Stravné</h4>{entries.map(({day, position}) =>
        <div className={row} key={day.id ?? position}><span>{day.f}–{day.t}</span>
          <div className="flex flex-wrap gap-1">{MEAL_CONFIG.map(meal => {
            const selectedMeals = normalizeMealSelection(day);
            const active = selectedMeals.includes(meal.type);
            return <Button key={meal.type} variant={active ? 'secondary' : 'outline'} size="sm" aria-pressed={active}
              onClick={() => { const meals = active ? selectedMeals.filter(m => m !== meal.type) : [...selectedMeals, meal.type]; change(position, { meals, meal: meals[0] ?? null }); }}>{meal.label}</Button>;
          })}</div></div>)}
        <p className="text-sm">Náhrada za jídlo · {displayTimelogMoney(calculateMealAllowance(entries.map(e => e.day), { enabled: true }))}</p></section>}
      <label className="block text-sm font-medium">Cestovné celkem (km)<Input type="number" min="0" step="0.01" value={timelog.km}
        onChange={e => onChange({ ...timelog, km: Number(e.target.value) })} /></label>
      <p className="text-xs">{timelog.km} km × {KM_RATE.toLocaleString('cs-CZ')} Kč = {displayTimelogMoney(timelog.km * KM_RATE)}</p>
      <section aria-label="Poznámka Crew" className="rounded-xl bg-[var(--nodu-paper-strong)] p-3 text-sm"><h4 className="font-semibold">{contractor.name} · Poznámka Crew</h4>
        <p className="whitespace-pre-wrap">{timelog.note || 'Crew nepřidala poznámku.'}</p>
        {entries.filter(entry => entry.day.note).map(({ day, position }) => <p key={day.id ?? position}>{day.f}–{day.t} · {day.note}</p>)}</section>
    </> : <>
      <div className="flex items-center justify-between rounded-xl border border-[var(--nodu-border)]">
        <Button variant="ghost" aria-label="Předchozí den" disabled={index === 0} onClick={() => setDay(dates[index - 1])}><ChevronLeft /></Button>
        <Button variant="ghost" aria-label="Vybrat den" onClick={() => setPage('days')}>{dateLabel(selected)} · {index + 1}/{dates.length}</Button>
        <Button variant="ghost" aria-label="Další den" disabled={index === dates.length - 1} onClick={() => setDay(dates[index + 1])}><ChevronRight /></Button>
      </div>
      {entries.map(({day, position}, n) => <div key={day.id ?? position} className="space-y-2 rounded-xl border border-[var(--nodu-border)] p-3">
        <div className="flex items-center gap-2 text-xs"><strong>Úsek {n + 1}</strong>
          <select aria-label={'Fáze úseku ' + (n + 1)} value={day.type} className="rounded-lg bg-[var(--nodu-paper-strong)] p-2"
            onChange={e => change(position, { type: e.target.value as TimelogDay['type'] })}>
            {PHASE_CONFIG.map(phase => <option key={phase.type} value={phase.type}>{phase.label}</option>)}</select>
          <Button className="ml-auto" variant="ghost" size="icon" aria-label={'Odebrat úsek ' + (n + 1)} disabled={Boolean(day.note?.trim())} title={day.note?.trim() ? 'Úsek s původní poznámkou crew musí zůstat ve výkazu.' : undefined} onClick={() => onChange({ ...timelog, days: timelog.days.filter((_, i) => i !== position) })}><Trash2 /></Button></div>
        <div className="flex items-end gap-2">{(['f','t'] as const).map(key => <label key={key} className="min-w-0 flex-1 text-xs">{key === 'f' ? 'Od' : 'Do'}
          <Input type="time" value={day[key]} onChange={e => change(position, { [key]: e.target.value })} /></label>)}
          <span className="pb-2 text-xs">{displayTimelogHours(calculateDayHours(day.f,day.t))}</span></div>
        {day.note?.trim() && <p className="text-xs text-[var(--nodu-text-soft)]">Úsek s poznámkou crew zůstane ve výkazu. Časy lze upravit.</p>}
      </div>)}
      <Button variant="outline" className="w-full" onClick={() => add(selected)}><Plus />Přidat časový úsek</Button>
      <button type="button" className={row} onClick={() => setPage('costs')}>Jídlo a poznámky ke dni <ChevronRight size={15} /></button>
      <button type="button" className={row} onClick={() => setPage('costs')}>Cestovné za celý výkaz <span>{timelog.km} km ›</span></button>
    </>}
    {showReviewNoteEditor && page !== 'days' && <label className="block text-sm font-medium">Důvod úpravy pro crew
      <Textarea aria-label="Poznámka pro Crew" value={timelog.reviewNote ?? ''} onChange={e => onChange({ ...timelog, reviewNote: e.target.value })} /></label>}
  </fieldset>;
}
