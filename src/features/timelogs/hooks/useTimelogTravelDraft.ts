import { useState } from 'react';
import type { Timelog, TimelogTravelEntry } from '../../../types';
import { sortTimelogTravel } from '../services/timelog-travel';

export const INCOMPLETE_TIMELOG_TRAVEL_MESSAGE = 'Doplňte typ auta a ujeté kilometry nebo rozepsanou jízdu odstraňte.';
export type TravelField = { vehicle: TimelogTravelEntry['vehicle'] | ''; distance: string };
export const emptyTravelField: TravelField = { vehicle: '', distance: '' };

interface TravelDraft {
  eventId: string;
  date: string;
  source: string;
  fields: TravelField[];
  sizeError: boolean;
}

const distanceValue = (distance: string) => Number(distance.replace(',', '.'));
const travelSource = (entries: TimelogTravelEntry[]) => JSON.stringify(sortTimelogTravel(entries));
const hasPartialTrip = ({ vehicle, distance }: TravelField) => Boolean(vehicle || distance)
  && (!vehicle || !distance || !Number.isFinite(distanceValue(distance)));

export function travelFieldEntries(date: string, fields: TravelField[]) {
  return fields.flatMap(({ vehicle, distance }): TimelogTravelEntry[] => {
    const km = distanceValue(distance);
    return vehicle && km > 0 ? [{ date, vehicle, km }] : [];
  });
}

/** Keeps unfinished inputs available when switching days or events without storing them in the report. */
export function useTimelogTravelDraft() {
  const [drafts, setDrafts] = useState<TravelDraft[]>([]);
  return {
    incomplete: drafts.find(draft => draft.sizeError || draft.fields.some(hasPartialTrip)),
    forDate(report: Timelog, date: string, entries: TimelogTravelEntry[]) {
      const draft = drafts.find(item => item.eventId === String(report.eventSupabaseId ?? report.eid) && item.date === date);
      if (draft && draft.source === travelSource(entries)) return draft;
      const fields = entries.length ? entries.map(({ vehicle, km }) => ({ vehicle, distance: String(km).replace('.', ',') })) : [emptyTravelField];
      return { fields, sizeError: false };
    },
    update(report: Timelog, date: string, entries: TimelogTravelEntry[], fields: TravelField[], sizeError = false) {
      const eventId = String(report.eventSupabaseId ?? report.eid);
      setDrafts(previous => [...previous.filter(item => item.eventId !== eventId || item.date !== date),
        { eventId, date, fields, sizeError, source: travelSource(entries) }]);
    },
    reset() { setDrafts([]); },
  };
}

export type TimelogTravelDraft = ReturnType<typeof useTimelogTravelDraft>;
