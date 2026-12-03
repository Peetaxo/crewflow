import { useId } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import { KM_RATE } from '../../../data';
import type { Timelog, TimelogTravelEntry } from '../../../types';
import {
  calculateTimelogTravel, COMPANY_TRAVEL_MINIMUM_KM, COMPANY_TRAVEL_RATE, PERSONAL_TRAVEL_RATE, sameTimelogTravel, sortTimelogTravel, timelogTravelFitsStorage, timelogTravelSchema,
} from '../services/timelog-travel';
import { emptyTravelField, travelFieldEntries, type TimelogTravelDraft, type TravelField } from '../hooks/useTimelogTravelDraft';
import { displayTimelogKm, timelogVehicleLabels } from '../services/timelog-change-summary';
import { displayTimelogMoney, reportDayLabel } from './timelog-summary-format';
import './timelog-travel.css';

type Vehicle = TimelogTravelEntry['vehicle'];
type TravelReport = Pick<Timelog, 'km' | 'travel'>;
const vehicles: Vehicle[] = ['company', 'personal'];
const legacyRate = KM_RATE.toLocaleString('cs-CZ', { minimumFractionDigits: 2 });
const companyMinimum = `Bonus od ${COMPANY_TRAVEL_MINIMUM_KM} km za akci`;
const travelHints = {
  company: `${companyMinimum} · ${COMPANY_TRAVEL_RATE} Kč/km`,
  personal: `Jen na žádost produkce · ${PERSONAL_TRAVEL_RATE} Kč/km`,
};

export function TimelogDayTravelFields({ date, report, draft, onChange }: {
  date: string; report: Timelog; draft: TimelogTravelDraft; onChange: (report: Timelog) => void;
}) {
  const heading = useId();
  const entries = (report.travel ?? []).filter(entry => entry.date === date);
  const { fields, sizeError } = draft.forDate(report, date, entries);
  const updateFields = (next: TravelField[]) => {
    const travel = travelFieldEntries(date, next);
    const reportTravel = [...(report.travel ?? []).filter(entry => entry.date !== date), ...travel];
    const exceedsLimit = !timelogTravelFitsStorage(report.km, reportTravel) || !timelogTravelSchema.safeParse(reportTravel).success;
    draft.update(report, date, exceedsLimit ? entries : travel, next, exceedsLimit);
    if (exceedsLimit || sameTimelogTravel(entries, travel)) return;
    onChange({ ...report, travel: sortTimelogTravel(reportTravel) });
  };
  const updateField = (index: number, patch: Partial<TravelField>) =>
    updateFields(fields.map((field, position) => position === index ? { ...field, ...patch } : field));
  return <section className="timelog-day-travel" aria-labelledby={heading}>
    <div className="timelog-travel-heading">
      <h3 id={heading}>Cestovné ke dni</h3>
      {fields.length === 1 && fields[0].vehicle && <button type="button" className="timelog-add-travel"
        onClick={() => updateFields([...fields, emptyTravelField])}><Plus size={14} aria-hidden="true" />Přidat jízdu</button>}
    </div>
    {fields.map(({ vehicle, distance }, index) => {
      const suffix = index ? ` ${index + 1}` : '';
      const helpId = `${heading}-help-${index}`;
      return <div key={index} className="timelog-travel-field">
        <div className="timelog-travel-controls" data-removable={index > 0 || undefined}>
          <label className="timelog-travel-select">
            <span aria-hidden="true" data-empty={!vehicle || undefined}>{vehicle ? timelogVehicleLabels[vehicle] : 'Typ auta'}</span>
            <ChevronDown size={14} aria-hidden="true" />
            <select aria-label={'Typ auta' + suffix} aria-describedby={helpId} value={vehicle} onChange={event => {
              const next = event.target.value as Vehicle | '';
              updateField(index, { vehicle: next, distance: next ? distance : '' });
            }}>
              <option value="">{vehicle ? 'Bez jízdy' : 'Typ auta'}</option>
              {vehicles.filter(option => !fields.some((field, position) => position !== index && field.vehicle === option))
                .map(option => <option key={option} value={option}>{timelogVehicleLabels[option]} · {travelHints[option]}</option>)}
            </select>
          </label>
          <label className="timelog-travel-distance">
            <input aria-label={'Ujeté kilometry' + suffix} aria-describedby={helpId} inputMode="decimal" value={distance}
              onChange={event => {
                const next = event.target.value;
                if (/^\d{0,8}(?:[.,]\d{0,2})?$/.test(next)) updateField(index, { distance: next });
              }} />
            <span aria-hidden="true">km</span>
          </label>
          {index > 0 && <button className="timelog-remove-travel" type="button" aria-label="Odebrat jízdu 2"
            onClick={() => updateFields(fields.filter((_, position) => position !== index))}><X size={15} aria-hidden="true" /></button>}
        </div>
        <p id={helpId} className="timelog-travel-hint">{vehicle ? travelHints[vehicle] : 'Jen pokud jsi řídil/a.'}</p>
      </div>;
    })}
    {sizeError && <p className="timelog-travel-invalid" aria-live="polite">Upravte vzdálenost, výkaz překračuje maximální rozsah cestovného.</p>}
    {report.km > 0 && <p className="timelog-travel-hint">Dříve vykázané cestovné · {displayTimelogKm(report.km)} × {legacyRate} Kč/km</p>}
  </section>;
}

export function TimelogTravelSummary({ report, showDays = false }: { report: TravelReport; showDays?: boolean }) {
  const totals = calculateTimelogTravel(report);
  if (!totals.totalKm) return null;
  const items = [
    { label: showDays ? 'Bonus za řízení' : 'Bonus za řízení firemního auta', km: totals.companyKm, amount: totals.companyAmount, rate: COMPANY_TRAVEL_RATE,
      hint: totals.companyAmount === 0 ? companyMinimum : undefined },
    { label: timelogVehicleLabels.personal, km: totals.personalKm, amount: totals.personalAmount, rate: PERSONAL_TRAVEL_RATE },
    { label: 'Dříve vykázané cestovné', km: totals.legacyKm, amount: totals.legacyAmount, rate: legacyRate },
  ];
  return <section className="timelog-travel-summary" data-show-days={showDays || undefined} aria-label="Cestovné za celý výkaz">
    <div className="timelog-travel-heading"><h3>Cestovné za celý výkaz</h3>
      <strong>{displayTimelogKm(totals.totalKm)} · {displayTimelogMoney(totals.totalAmount)}</strong></div>
    {showDays && Boolean(report.travel?.length) && <ul className="timelog-travel-days" aria-label="Jízdy podle dnů">
      {sortTimelogTravel(report.travel ?? []).map(({ date, vehicle, km }) => <li key={`${date}:${vehicle}`}>
        <span>{reportDayLabel(date)}</span><span>{timelogVehicleLabels[vehicle]}</span><strong>{displayTimelogKm(km)}</strong>
      </li>)}
    </ul>}
    <ul className="timelog-travel-items" aria-label="Výpočet cestovného">
      {items.filter(({ km }) => km > 0).map(({ label, km, hint, amount, rate }) => <li key={label}>
        <span>{label}</span><small>{displayTimelogKm(km)}{hint ? ` · ${hint}` : ` × ${rate} Kč/km`}</small>
        <strong>{displayTimelogMoney(amount)}</strong>
      </li>)}
    </ul>
  </section>;
}
