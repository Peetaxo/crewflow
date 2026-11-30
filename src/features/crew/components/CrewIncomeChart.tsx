import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayTimelogMoney } from '../../timelogs/components/timelog-summary-format';
import { groupCrewIncome, type IncomeDay, type IncomePeriod } from '../services/crew-overview-income';

const periods = { month: 'Měsíce', quarter: 'Kvartály', year: 'Roky' } as const;
const monthTitle = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' });
const shortMonth = new Intl.DateTimeFormat('cs-CZ', { month: 'short' });
const chartValue = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 1 });

function periodLabels(key: string, period: IncomePeriod) {
  const [year, part] = key.split('-');
  if (period === 'year') return { title: year, label: year, year: '' };
  if (period === 'quarter') return { title: `${part[1]}. čtvrtletí ${year}`, label: `${part[1]}. čtv.`, year };
  const date = new Date(Number(year), Number(part) - 1, 1);
  return { title: monthTitle.format(date), label: shortMonth.format(date), year };
}

export default function CrewIncomeChart({ days, unavailable }: { days: IncomeDay[]; unavailable?: string }) {
  const [period, setPeriod] = useState<IncomePeriod>('month');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const buckets = useMemo(() => groupCrewIncome(days, period).map(bucket => ({
    ...bucket, ...periodLabels(bucket.key, period),
  })), [days, period]);
  const latest = buckets.at(-1);
  const selected = buckets.find(bucket => bucket.key === selectedKey) ?? latest;
  const max = buckets.reduce((largest, bucket) => Math.max(largest, bucket.total), 0);
  const unit = max >= 1_000_000 ? 1_000_000 : max >= 1_000 ? 1_000 : 1;
  const legend = unit === 1_000_000 ? 'V milionech Kč' : unit === 1_000 ? 'V tisících Kč' : 'V Kč';
  const severalYears = buckets[0]?.year !== latest?.year;
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [period, latest?.key]);

  return <section className="nodu-my-shifts-billing-panel" aria-labelledby="crew-income-heading">
    <h2 id="crew-income-heading">Příjmy za období</h2>
    <div className="crew-income-periods" role="group" aria-label="Seskupení příjmů">
      {(Object.keys(periods) as IncomePeriod[]).map(option => (
        <button type="button" key={option} aria-pressed={option === period}
          onClick={() => { setPeriod(option); setSelectedKey(null); }}>{periods[option]}</button>
      ))}
    </div>
    {unavailable || !selected ? <p className="crew-income-empty">{unavailable || 'Zatím nemáš žádný schválený příjem.'}</p>
      : <>
        <p className="crew-income-readout" aria-live="polite" aria-atomic="true">
          <span>{selected.title}</span><strong>{displayTimelogMoney(selected.total)}</strong>
        </p>
        <div className="crew-income-scroll" ref={scroll}>
          <div className="crew-income-bars" role="group" aria-label="Příjmy v korunách podle období">
            {buckets.map(bucket => <button key={bucket.key} type="button" className="crew-income-bucket"
              aria-label={`${bucket.title}, ${displayTimelogMoney(bucket.total)}`} aria-pressed={bucket.key === selected.key}
              onClick={() => setSelectedKey(bucket.key)}>
              <span className="crew-income-track" aria-hidden="true">
                <small>{bucket.total > 0 && bucket.total / unit < 0.1 ? '< 0,1' : chartValue.format(bucket.total / unit)}</small>
                <i style={{ height: `${max ? bucket.total / max * 66 : 0}px` }} />
              </span>
              <span className="crew-income-label" aria-hidden="true">{bucket.label}{severalYears && <small>{bucket.year}</small>}</span>
            </button>)}
          </div>
        </div>
        <p className="crew-income-caption">{legend} · ze schválených výkazů</p>
      </>}
  </section>;
}
