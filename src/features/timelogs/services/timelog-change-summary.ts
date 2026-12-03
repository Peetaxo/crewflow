import type { Timelog, TimelogDay, TimelogMeal, TimelogTravelEntry, TimelogType } from '../../../types';
import { calculateDayHours, normalizeMealSelection } from '../../../utils';

const phaseLabels: Record<TimelogType, string> = {
  pripravy: 'Přípravy',
  instal: 'Instal',
  provoz: 'Provoz',
  deinstal: 'Deinstal',
};

const mealLabels: Record<TimelogMeal, string> = {
  obed: 'oběd',
  vecere: 'večeře',
};

export const displayTimelogKm = (km: number) => `${km.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} km`;
export const timelogVehicleLabels = { company: 'Firemní auto', personal: 'Vlastní auto' } as const;

const formatDate = (date: string): string => {
  const [, month, day] = date.split('-').map(Number);
  return `${day}. ${month}.`;
};

const formatTimeRange = (from: string, to: string): string => `${from}–${to}`;

const formatRange = (day: TimelogDay): string => `${formatDate(day.d)} ${formatTimeRange(day.f, day.t)}`;

const formatMeals = (day: TimelogDay): string => {
  const meals = normalizeMealSelection(day);
  return meals.length > 0 ? meals.map((meal) => mealLabels[meal]).join(', ') : 'bez jídla';
};

const normalizeDay = (day: TimelogDay): TimelogDay => {
  const meals = normalizeMealSelection(day);

  return {
    ...day,
    meals,
    meal: meals[0] ?? null,
    note: day.note ?? '',
  };
};

const sortDays = (days: TimelogDay[]): TimelogDay[] => (
  [...days].map(normalizeDay).sort((a, b) => getDaySortKey(a).localeCompare(getDaySortKey(b)))
);

const getDaySignature = (day: TimelogDay): string => JSON.stringify([
  day.d,
  day.f,
  day.t,
  day.type,
  formatMeals(day),
  (day.note ?? '').trim(),
]);

const getDaySortKey = (day: TimelogDay): string => getDaySignature(day);

const splitExactMatches = (
  beforeDays: TimelogDay[],
  afterDays: TimelogDay[],
): { beforeRemaining: TimelogDay[]; afterRemaining: TimelogDay[] } => {
  const afterRemaining = [...afterDays];
  const beforeRemaining: TimelogDay[] = [];

  beforeDays.forEach((before) => {
    const matchingAfterIndex = afterRemaining.findIndex((after) => getDaySignature(after) === getDaySignature(before));

    if (matchingAfterIndex >= 0) {
      afterRemaining.splice(matchingAfterIndex, 1);
      return;
    }

    beforeRemaining.push(before);
  });

  return { beforeRemaining, afterRemaining };
};

const getSameDateEditScore = (before: TimelogDay, after: TimelogDay): number => {
  let score = 0;

  if (before.f !== after.f || before.t !== after.t) score += 1;
  if (before.type !== after.type) score += 1;
  if (formatMeals(before) !== formatMeals(after)) score += 1;
  if ((before.note ?? '').trim() !== (after.note ?? '').trim()) score += 1;

  return score;
};

const splitSameIdEdits = (
  beforeDays: TimelogDay[],
  afterDays: TimelogDay[],
): { pairs: Array<{ before: TimelogDay; after: TimelogDay }>; beforeRemaining: TimelogDay[]; afterRemaining: TimelogDay[] } => {
  const afterRemaining = [...afterDays];
  const beforeRemaining: TimelogDay[] = [];
  const pairs: Array<{ before: TimelogDay; after: TimelogDay }> = [];

  beforeDays.forEach((before) => {
    if (!before.id) {
      beforeRemaining.push(before);
      return;
    }

    const matchingAfterIndex = afterRemaining.findIndex((after) => after.id === before.id);

    if (matchingAfterIndex < 0) {
      beforeRemaining.push(before);
      return;
    }

    const [after] = afterRemaining.splice(matchingAfterIndex, 1);
    pairs.push({ before, after });
  });

  return { pairs, beforeRemaining, afterRemaining };
};

const splitSameDateEdits = (
  beforeDays: TimelogDay[],
  afterDays: TimelogDay[],
): { pairs: Array<{ before: TimelogDay; after: TimelogDay }>; beforeRemaining: TimelogDay[]; afterRemaining: TimelogDay[] } => {
  const afterRemaining = [...afterDays];
  const beforeRemaining: TimelogDay[] = [];
  const pairs: Array<{ before: TimelogDay; after: TimelogDay }> = [];

  beforeDays.forEach((before) => {
    const candidates = afterRemaining
      .map((after, index) => ({ after, index, score: getSameDateEditScore(before, after) }))
      .filter((candidate) => candidate.after.d === before.d)
      .sort((a, b) => a.score - b.score || getDaySortKey(a.after).localeCompare(getDaySortKey(b.after)));
    const match = candidates[0];

    if (!match) {
      beforeRemaining.push(before);
      return;
    }

    pairs.push({ before, after: match.after });
    afterRemaining.splice(match.index, 1);
  });

  return { pairs, beforeRemaining, afterRemaining };
};

const collectDayChanges = (before: TimelogDay, after: TimelogDay): string[] => {
  const changes: string[] = [];

  if (before.d !== after.d) {
    changes.push(`${formatRange(before)} -> ${formatRange(after)}`);
  } else if (before.f !== after.f || before.t !== after.t) {
    changes.push(`${formatDate(after.d)} Čas ${formatTimeRange(before.f, before.t)} -> ${formatTimeRange(after.f, after.t)}`);
  }

  if (before.type !== after.type) {
    changes.push(`${formatDate(after.d)} Fáze ${phaseLabels[before.type]} -> ${phaseLabels[after.type]}`);
  }

  if (formatMeals(before) !== formatMeals(after)) {
    changes.push(`${formatDate(after.d)} Jídlo ${formatMeals(before)} -> ${formatMeals(after)}`);
  }

  if ((before.note ?? '').trim() !== (after.note ?? '').trim()) {
    changes.push(`${formatDate(after.d)} poznámka u dne upravena`);
  }

  return changes;
};

export const buildTimelogChangeSummary = (timelog: Timelog): string[] => {
  const snapshot = timelog.crewConfirmationSnapshot;
  if (!snapshot) return [];

  const beforeDays = sortDays(snapshot.before.days);
  const afterDays = sortDays(timelog.days);
  const changes: string[] = [];
  const sameIdSplit = splitSameIdEdits(beforeDays, afterDays);
  const exactSplit = splitExactMatches(sameIdSplit.beforeRemaining, sameIdSplit.afterRemaining);
  const sameDateSplit = splitSameDateEdits(exactSplit.beforeRemaining, exactSplit.afterRemaining);

  sameIdSplit.pairs.forEach(({ before, after }) => {
    changes.push(...collectDayChanges(before, after));
  });

  sameDateSplit.pairs.forEach(({ before, after }) => {
    changes.push(...collectDayChanges(before, after));
  });

  sameDateSplit.afterRemaining.forEach((after) => {
    changes.push(`Přidán den ${formatRange(after)}`);
  });

  sameDateSplit.beforeRemaining.forEach((before) => {
    changes.push(`Odebrán den ${formatRange(before)}`);
  });

  for (const { date, trips } of correctionTravelChanges(snapshot.before, timelog)) {
    for (const rows of trips) {
      changes.push(`${formatDate(date)} Cestovné · ${rows.map(row => `${row.label} ${row.before} -> ${row.after}`).join(' · ')}`);
    }
  }

  if (snapshot.before.km !== timelog.km) {
    changes.push(`Cestovné ${snapshot.before.km} km -> ${timelog.km} km`);
  }

  if ((snapshot.before.note ?? '').trim() !== (timelog.note ?? '').trim()) {
    changes.push('Poznámka k výkazu upravena');
  }

  return changes.length > 0 ? changes : ['CH výkaz zkontroloval bez změny hodin.'];
};

export type CorrectionValues = Pick<Timelog, 'days' | 'note' | 'km' | 'travel'>;
export interface CorrectionRow { label: string; before: string; after: string }
export interface CorrectionSegment {
  phase: string;
  type: TimelogType;
  contextTime: string;
  rows: CorrectionRow[];
  beforeHours: number;
  afterHours: number;
}
export interface CorrectionDayChange { date: string; segments: CorrectionSegment[] }

// Old records and replaced database rows may have no shared IDs. Match identical
// intervals first so that a single edited interval cannot claim its unchanged sibling.
function matchIntervals(base: TimelogDay[], other: TimelogDay[]) {
  const matches = new Map<TimelogDay, TimelogDay>();
  const rest = [...other];
  const pair = (day: TimelogDay, index: number) => {
    if (index >= 0) matches.set(day, rest.splice(index, 1)[0]);
  };
  base.forEach(day => { if (day.id) pair(day, rest.findIndex(item => item.id === day.id)); });
  base.forEach(day => {
    if (!matches.has(day)) pair(day, rest.findIndex(item => getDaySignature(day) === getDaySignature(item)));
  });
  const minutes = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + (minute || 0);
  };
  // Rank all remaining pairs together. An earlier removed shift must not take
  // a later shift that still shares its start/end time, even if neither has IDs.
  const candidates = base.filter(day => !matches.has(day)).flatMap(day => rest.map(item => ({
    day, item, score: getSameDateEditScore(day, item),
    distance: Math.abs(minutes(day.f) - minutes(item.f)) + Math.abs(minutes(day.t) - minutes(item.t)),
    matchingTimes: Number(day.f === item.f) + Number(day.t === item.t),
  }))).sort((a, b) => b.matchingTimes - a.matchingTimes || a.score - b.score || a.distance - b.distance);
  for (const { day, item } of candidates) {
    if (!matches.has(day)) pair(day, rest.indexOf(item));
  }
  return { matches, rest };
}

function segmentValues(day?: TimelogDay) {
  const meals = day && normalizeMealSelection(day).map(meal => mealLabels[meal]).join(' + ');
  return {
    Čas: day ? formatTimeRange(day.f, day.t) : '—',
    Fáze: day ? phaseLabels[day.type] : '—',
    Jídlo: meals ? meals.charAt(0).toUpperCase() + meals.slice(1) : '—',
    Poznámka: day?.note?.trim() || '—',
  };
}

function describeSegment(before?: TimelogDay, after?: TimelogDay, previous?: TimelogDay): CorrectionSegment | null {
  const anchor = after ?? before ?? previous;
  if (!anchor) return null;
  const from = segmentValues(before), to = segmentValues(after), prior = segmentValues(previous);
  const fields = Object.keys(from) as Array<keyof typeof from>;
  const rows = fields.filter(key => {
    if (key === 'Fáze' && (!before || !after)) return false;
    return from[key] !== to[key] || (previous !== undefined && prior[key] !== to[key]);
  }).map(label => ({ label, before: from[label], after: to[label] }));
  if (!rows.length) return null;
  return { phase: phaseLabels[anchor.type], type: anchor.type, contextTime: formatTimeRange(anchor.f, anchor.t), rows,
    beforeHours: before ? calculateDayHours(before.f, before.t) : 0, afterHours: after ? calculateDayHours(after.f, after.t) : 0 };
}

export function correctionDayChanges(before: CorrectionValues, after: CorrectionValues, previousProposal?: CorrectionValues): CorrectionDayChange[] {
  const dates = [...new Set([...before.days, ...after.days, ...(previousProposal?.days ?? [])].map(day => day.d))].sort();
  return dates.flatMap(date => {
    const onDate = (values: CorrectionValues) => values.days.filter(day => day.d === date).sort((a, b) => a.f.localeCompare(b.f) || a.t.localeCompare(b.t));
    const original = onDate(before);
    const proposed = matchIntervals(original, onDate(after));
    const anchors = [...original, ...proposed.rest];
    const previous = matchIntervals(anchors, previousProposal ? onDate(previousProposal) : []);
    const segments = anchors.map(day => {
      const isOriginal = proposed.matches.has(day) || original.includes(day);
      const old = isOriginal ? day : undefined;
      const next = isOriginal ? proposed.matches.get(day) : day;
      const prior = previous.matches.get(day);
      const section = describeSegment(old, next, prior);
      // A section removed in the rejected proposal can be restored in full.
      if (previousProposal && !prior && old && next && !section) {
        return { phase: phaseLabels[next.type], type: next.type, contextTime: formatTimeRange(next.f, next.t),
          beforeHours: calculateDayHours(old.f, old.t), afterHours: calculateDayHours(next.f, next.t),
          rows: [{ label: 'Čas', before: formatTimeRange(old.f, old.t), after: formatTimeRange(next.f, next.t) }] };
      }
      return section;
    }).concat(previous.rest.map(day => describeSegment(undefined, undefined, day)))
      .filter((segment): segment is CorrectionSegment => Boolean(segment))
      .sort((a, b) => a.contextTime.localeCompare(b.contextTime));
    return segments.length ? [{ date, segments }] : [];
  });
}

type TravelValues = Pick<CorrectionValues, 'travel'>;

function travelFields(entry?: TimelogTravelEntry) {
  return { 'Typ auta': entry ? timelogVehicleLabels[entry.vehicle] : '—', Kilometry: entry ? displayTimelogKm(entry.km) : '—' };
}

export function correctionTravelChanges(before: TravelValues, after: TravelValues, previousProposal?: TravelValues) {
  const dates = [...new Set([...(before.travel ?? []), ...(after.travel ?? []), ...(previousProposal?.travel ?? [])].map(entry => entry.date))].sort();
  return dates.flatMap(date => {
    const onDay = (values?: TravelValues) => (values?.travel ?? []).filter(entry => entry.date === date);
    const original = onDay(before);
    const proposed = onDay(after);
    const previous = onDay(previousProposal);
    const candidates = [original, proposed, previous];
    // Pair a single replacement across vehicle types. When both types are present,
    // compare each type independently to keep an unchanged second trip in place.
    const comparisons = candidates.every(entries => entries.length <= 1)
      ? [candidates.map(entries => entries[0])]
      : (['company', 'personal'] as const).map(vehicle => candidates.map(entries => entries.find(entry => entry.vehicle === vehicle)));
    const trips = comparisons.flatMap(([old, next, prior]): CorrectionRow[][] => {
      const from = travelFields(old);
      const to = travelFields(next);
      const preceding = travelFields(prior);
      const fields = Object.keys(from) as Array<keyof typeof from>;
      if (!fields.some(field => from[field] !== to[field] || (previousProposal && preceding[field] !== to[field]))) return [];
      return [fields.map(label => ({ label, before: from[label], after: to[label] }))];
    });
    return trips.length ? [{ date, trips }] : [];
  });
}

export function isTravelOnlyCorrection(before: CorrectionValues, after: CorrectionValues) {
  return before.km === after.km && before.note === after.note
    && correctionTravelChanges(before, after).length > 0 && correctionDayChanges(before, after).length === 0;
}

export function correctionReasons(report: Timelog) {
  const proposal = report.crewConfirmationSnapshot;
  if (proposal?.disputeReason !== undefined && report.crewDisputedAt) {
    return { reason: proposal.reason ?? '', dispute: proposal.disputeReason };
  }
  const note = report.reviewNote?.trim() || '';
  if (!report.crewDisputedAt) return { reason: note, dispute: '' };
  const last = note.lastIndexOf('\nCrew: ');
  if (last >= 0) return { reason: note.slice(0, last), dispute: note.slice(last + 7) };
  return { reason: '', dispute: note.replace(/^Crew: /, '') };
}
