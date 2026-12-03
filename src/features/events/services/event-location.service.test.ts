import { describe, expect, it } from 'vitest';
import type { Event } from '../../../types';
import { buildGoogleMapsDirectionsUrl, buildGoogleMapsSearchUrl, getEventAddressLabel } from './event-location.service';

const baseEvent: Event = {
  id: 1,
  name: 'Akce',
  job: 'AK001',
  startDate: '2026-07-29',
  endDate: '2026-07-29',
  city: '',
  needed: 1,
  filled: 0,
  status: 'upcoming',
  client: 'NEXTLEVEL S.R.O.',
};

describe('event location service', () => {
  it('prefers event address before legacy city when building the display label', () => {
    expect(getEventAddressLabel({
      ...baseEvent,
      address: 'Rohanske nabrezi 678/23, Praha',
      city: 'Praha',
    })).toBe('Rohanske nabrezi 678/23, Praha');
  });

  it('falls back to legacy city and then empty-state text', () => {
    expect(getEventAddressLabel({ ...baseEvent, city: 'Roudnice nad Labem' })).toBe('Roudnice nad Labem');
    expect(getEventAddressLabel(baseEvent)).toBe('Místo bude doplněno');
  });

  it('builds a Google Maps URL from coordinates and place id when available', () => {
    expect(buildGoogleMapsSearchUrl({
      address: 'Rohanske nabrezi 678/23, Praha',
      placeId: 'ChIJ-place-id',
      locationLat: 50.0929,
      locationLng: 14.4502,
    })).toBe('https://www.google.com/maps/search/?api=1&query=50.0929%2C14.4502&query_place_id=ChIJ-place-id');
  });

  it('builds a Google Maps URL from the address fallback', () => {
    expect(buildGoogleMapsSearchUrl({
      address: 'Roudnice nad Labem',
      locationLat: null,
      locationLng: null,
    })).toBe('https://www.google.com/maps/search/?api=1&query=Roudnice%20nad%20Labem');
  });

  it('uses the saved address as a navigation destination when coordinates are missing', () => {
    expect(buildGoogleMapsDirectionsUrl({
      address: 'Výstaviště 67, Praha 7',
      city: 'Praha',
      locationLat: 50.0929,
      locationLng: null,
    })).toBe('https://www.google.com/maps/dir/?api=1&destination=V%C3%BDstavi%C5%A1t%C4%9B%2067%2C%20Praha%207&dir_action=navigate');
  });

  it('does not open navigation for an event with no destination', () => {
    expect(buildGoogleMapsDirectionsUrl({ address: ' ', city: null })).toBeUndefined();
  });
});
