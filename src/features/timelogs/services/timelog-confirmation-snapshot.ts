import { z } from 'zod';
import type { Timelog, TimelogChangeSnapshot, TimelogDay, TimelogRevisionValues } from '../../../types';
import { sortTimelogTravel, timelogTravelSchema } from './timelog-travel';
import { normalizeMealSelection } from '../../../utils';

const phase = z.enum(['pripravy', 'instal', 'provoz', 'deinstal']);
const meal = z.enum(['obed', 'vecere']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timestamp = z.string().datetime({ offset: true });
const daySchema = z.object({
  id: z.string().optional(), d: date, f: z.string(), t: z.string(), type: phase,
  note: z.string().nullable().optional(), meal: meal.nullable().optional(), meals: z.array(meal).nullable().optional(),
});
const valuesSchema = z.object({
  days: z.array(daySchema.transform((day): TimelogDay => {
    const meals = normalizeMealSelection(day);
    return { id: day.id, d: day.d, f: day.f, t: day.t, type: day.type, meals, meal: meals[0] ?? null, note: day.note ?? '' };
  })),
  travel: timelogTravelSchema.optional(),
  km: z.number().finite().nonnegative(), note: z.string(),
}).transform(({ days, km, note, travel }): TimelogRevisionValues => ({ days, km, note, ...(travel === undefined ? {} : { travel: sortTimelogTravel(travel) }) }));
const snapshotSchema = z.object({
  changedAt: timestamp, before: valuesSchema, previousProposal: valuesSchema.optional(),
  reason: z.string().optional(), disputeReason: z.string().optional(),
  revisions: z.array(z.object({ before: valuesSchema, after: valuesSchema }).transform(({ before, after }) => ({ before, after }))).optional(),
  confirmedAt: timestamp.optional(),
}).strict().transform(({ changedAt, before, ...extra }): TimelogChangeSnapshot => ({ changedAt, before, ...extra }));
const storedSchema = z.object({
  presentation: snapshotSchema.optional(),
  id: z.string(), event_id: z.string(), contractor_id: z.string(),
  travel: timelogTravelSchema.nullish(),
  km: z.number().finite().nonnegative().nullable(), note: z.string().nullable(),
  days: z.array(z.object({
    id: z.string(), date, time_from: z.string().nullable(), time_to: z.string().nullable(), day_type: phase,
    note: z.string().nullable(), meal: meal.nullable(), meals: z.array(meal),
  })),
});

const normalizedDay = (day: TimelogDay): TimelogDay => {
  const meals = normalizeMealSelection(day);
  return { ...day, meals, meal: meals[0] ?? null, note: day.note ?? '' };
};

const reportValues = ({ days, km, note, travel }: TimelogRevisionValues): TimelogRevisionValues => ({
  days: days.map(normalizedDay), km, note, ...(travel === undefined ? {} : { travel: sortTimelogTravel(travel) }),
});

/** A revised proposal compares against Crew’s original while each history row compares adjacent versions. */
export function recordTimelogCorrection(current: Timelog, proposed: Timelog, changedAt: string, reason: string): TimelogChangeSnapshot {
  const prior = current.crewConfirmationSnapshot;
  const before = reportValues(current);
  const revised = Boolean(current.crewDisputedAt && prior);
  const revisions = prior?.revisions ?? (revised && prior ? [{ before: prior.before, after: before }] : []);
  return {
    changedAt, reason, before: revised && prior ? prior.before : before,
    ...(revised ? { previousProposal: before } : {}),
    revisions: [...revisions, { before, after: reportValues(proposed) }],
  };
}

export function returnedTimelogSnapshot(snapshot: TimelogChangeSnapshot | null | undefined) {
  if (!snapshot?.confirmedAt) return snapshot;
  const { confirmedAt: _confirmed, ...history } = snapshot;
  return history;
}

/** Reads old UI-shaped snapshots and the new server-owned full before image. */
export function mapTimelogConfirmationSnapshot(value: unknown, current: {
  id: string; event_id: string; contractor_id: string; updated_at: string;
}): TimelogChangeSnapshot | null {
  if (value == null) return null;
  const invalid = () => new Error('Nepodařilo se ověřit historii úprav výkazu. Obnovte data.');
  if (typeof value === 'object' && !Array.isArray(value)
    && ('before' in value || 'changedAt' in value)
    && ('id' in value || 'event_id' in value || 'contractor_id' in value)) throw invalid();
  const legacy = snapshotSchema.safeParse(value);
  if (legacy.success) return legacy.data;
  const stored = storedSchema.safeParse(value);
  if (!stored.success || stored.data.id !== current.id || stored.data.event_id !== current.event_id
    || stored.data.contractor_id !== current.contractor_id || !timestamp.safeParse(current.updated_at).success) {
    throw invalid();
  }
  if (stored.data.presentation) return stored.data.presentation;
  return {
    // Compatibility value for the existing difference view, not an audit time.
    // The immutable action row, not this before image, owns the correction time.
    changedAt: current.updated_at,
    before: { km: stored.data.km ?? 0, note: stored.data.note ?? '', ...(stored.data.travel == null ? {} : { travel: sortTimelogTravel(stored.data.travel) }), days: stored.data.days.map((d) => normalizedDay({
      id: d.id, d: d.date, f: d.time_from ?? '', t: d.time_to ?? '', type: d.day_type,
      meal: d.meal, meals: d.meals, note: d.note ?? '',
    })) },
  };
}
