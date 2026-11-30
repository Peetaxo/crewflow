import type { Timelog } from '../../../types';
import { parseTimeToMinutes } from '../../../utils';

export function getTimelogValidationError({ days }: Pick<Timelog, 'days'>) {
  if (days.length === 0) return { date: null, message: 'Doplňte alespoň jeden záznam hodin.' };
  const index = days.findIndex(day => {
    const from = parseTimeToMinutes(day.f);
    const to = parseTimeToMinutes(day.t);
    return from === null || to === null || from === to;
  });
  if (index < 0) return null;
  const date = days[index].d;
  return { date, message: `Doplňte platný čas od a do: ${date}, záznam ${index + 1}.` };
}

export const assertTimelogComplete = (timelog: Pick<Timelog, 'days'>): void => {
  const error = getTimelogValidationError(timelog);
  if (error) throw new Error(error.message);
};
