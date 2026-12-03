import { describe, expect, it } from 'vitest';
import type { Database } from './database.types';
import { mapContractor, mapEvent, mapFleetReservation, mapFleetVehicle, mapInvoice, mapProject, mapReceipt, mapTimelog, mapTimelogApproval, mapTimelogDay } from './supabase-mappers';

type EventRow = Database['public']['Tables']['events']['Row'];
type FleetReservationRow = Database['public']['Tables']['fleet_reservations']['Row'];
type FleetVehicleRow = Database['public']['Tables']['fleet_vehicles']['Row'];
type ProfileRow = Database['public']['Tables']['profiles']['Row'];
type ProjectRow = Database['public']['Tables']['projects']['Row'];
type TimelogRow = Database['public']['Tables']['timelogs']['Row'];
type TimelogDayRow = Database['public']['Tables']['timelog_days']['Row'];
type TimelogApprovalRow = Database['public']['Tables']['timelog_approvals']['Row'];
type InvoiceRow = Database['public']['Tables']['invoices']['Row'];
type ReceiptRow = Database['public']['Tables']['receipts']['Row'];

const reportRow = (overrides: Partial<TimelogRow> = {}): TimelogRow => ({
  id: 'report', event_id: 'event', contractor_id: 'person', km: 0, note: '', review_note: '', status: 'draft',
  returned_by_role: null, crew_disputed_at: null, crew_confirmation_snapshot: null, submitted_at: null, approved_at: null,
  created_at: '2026-09-23T10:00:00Z', updated_at: '2026-09-23T12:00:00Z', ...overrides,
});

describe('supabase mappers', () => {
  it('hydrates the stored return stage and accepts legacy rows without it', () => {
    const current = reportRow({ status: 'rejected', returned_by_role: 'crewhead' });
    expect(mapTimelog(current).returnedByRole).toBe('crewhead');
    expect(mapTimelog({ ...current, returned_by_role: 'coo' }).returnedByRole).toBe('coo');
    const legacy = { ...current };
    delete legacy.returned_by_role;
    expect(mapTimelog(legacy).returnedByRole).toBeNull();
  });

  it('keeps submission and approval times separate from subsequent edits', () => {
    const row = reportRow({ submitted_at: '2026-09-23T08:00:00Z', approved_at: '2026-09-23T09:00:00Z' });
    expect(mapTimelog(row)).toMatchObject({ submittedAt: row.submitted_at, approvedAt: row.approved_at });
  });
  it('hydrates both meal fields, stable day ids and preparation types', () => {
    const day = { id: 'day', date: '2026-09-23', time_from: '22:00', time_to: '02:00', day_type: 'pripravy',
      note: 'Příprava', meal: 'obed', meals: ['obed', 'vecere'] } as TimelogDayRow;
    expect(mapTimelogDay(day)).toMatchObject({ id: 'day', type: 'pripravy', f: '22:00', t: '02:00', meal: 'obed', meals: ['obed', 'vecere'], note: 'Příprava' });
  });

  it('hydrates the SQL shared correction snapshot without losing before values', () => {
    const row = reportRow({ id: 'report', event_id: 'event', contractor_id: 'person', updated_at: '2026-09-23T12:00:00Z',
      km: 25, note: 'Po opravě', review_note: 'Doplň čas', status: 'pending_crew_confirmation',
      crew_confirmation_snapshot: { id: 'report', event_id: 'event', contractor_id: 'person', updated_at: '2026-09-23T11:00:00Z',
        km: 12, note: 'Původní', days: [{ id: 'day', date: '2026-09-23', time_from: '08:00', time_to: '12:00',
          day_type: 'pripravy', note: 'Původní den', meal: 'obed', meals: ['obed', 'vecere'] }] } });
    expect(mapTimelog(row).crewConfirmationSnapshot).toEqual({ changedAt: row.updated_at, before: {
      km: 12, note: 'Původní', days: [{ id: 'day', d: '2026-09-23', f: '08:00', t: '12:00', type: 'pripravy',
        note: 'Původní den', meal: 'obed', meals: ['obed', 'vecere'] }],
    } });
  });

  it('preserves the existing client-shaped correction snapshot', () => {
    const snapshot = { changedAt: '2026-09-23T11:00:00Z', before: { km: 5, note: 'Poznámka',
      days: [{ id: 'day', d: '2026-09-23', f: '08:00', t: '12:00', type: 'instal', meal: null, meals: [], note: '' }] } };
    expect(mapTimelog(reportRow({ crew_confirmation_snapshot: snapshot })).crewConfirmationSnapshot).toEqual(snapshot);
  });

  it.each([
    { id: 'someone-else', event_id: 'event', contractor_id: 'person', days: [], km: 0, note: '' },
    { id: 'report', event_id: 'event', contractor_id: 'another-person', days: [], km: 0, note: '' },
    { changedAt: '2026-09-23T11:00:00Z', before: { km: 0, note: '', days: [{ d: '2026-09-23' }] } },
  ])('does not silently discard malformed or foreign correction history', (snapshot) => {
    expect(() => mapTimelog(reportRow({ crew_confirmation_snapshot: snapshot }))).toThrow(/historii/);
  });

  it('rejects a mixed legacy and raw snapshot instead of letting legacy parsing bypass identity checks', () => {
    const legacy = { changedAt: '2026-09-23T11:00:00Z', before: { km: 999, note: 'Cizí poznámka', days: [] } };
    const raw = { id: 'report', event_id: 'event', contractor_id: 'other', km: 5, note: 'Původní', days: [] };
    expect(() => mapTimelog(reportRow({ crew_confirmation_snapshot: { ...legacy, ...raw } }))).toThrow(/historii/);
    expect(() => mapTimelog(reportRow({ crew_confirmation_snapshot: { ...legacy, ...raw, contractor_id: 'person' } }))).toThrow(/historii/);
  });

  it('retains raw job identity separately from a later project display fallback', () => {
    const base = { id: 'event', date_from: '2026-09-23', date_to: '2026-09-23' } as EventRow;
    expect(mapEvent({ ...base, job_number: null })).toHaveProperty('rawJobNumber', null);
    expect(mapEvent({ ...base, job_number: 'JOB' })).toHaveProperty('rawJobNumber', 'JOB');
  });
  it('hydrates scheduling metadata while defaulting legacy rows', () => {
    const row = { id: 'event-uuid', date_from: '2026-09-01', date_to: '2026-09-03' } as EventRow;
    expect(mapEvent(row)).toMatchObject({
      scheduleVersion: 1,
      freeDays: [],
      contactProfileId: null,
      contactApprovesHours: true,
      timelogApproverProfileId: null,
    });
    expect(mapEvent({ ...row, schedule_version: 2, free_days: ['2026-09-02'] })).toMatchObject({
      scheduleVersion: 2, freeDays: ['2026-09-02'], supabaseId: 'event-uuid',
    });
  });

  it('maps linked event contact metadata and preserves contact snapshots', () => {
    const row = {
      id: 'event-uuid',
      date_from: '2026-09-01',
      date_to: '2026-09-03',
      contact_profile_id: '11111111-1111-4111-8111-111111111111',
      contact_person: 'Snapshot Name',
      contact_phone: '+420 777 111 222',
      contact_approves_hours: false,
      timelog_approver_profile_id: '22222222-2222-4222-8222-222222222222',
    } as EventRow;

    expect(mapEvent(row)).toMatchObject({
      contactProfileId: '11111111-1111-4111-8111-111111111111',
      contactPerson: 'Snapshot Name',
      contactPhone: '+420 777 111 222',
      contactApprovesHours: false,
      timelogApproverProfileId: '22222222-2222-4222-8222-222222222222',
    });
  });

  it('maps complete approval history without inventing or rewriting identities', () => {
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      handoff_batch_id: '11111111-1111-4111-8111-111111111111',
      approval_round_id: '22222222-2222-4222-8222-222222222222',
      timelog_id: '33333333-3333-4333-8333-333333333333',
      approver_profile_id: '44444444-4444-4444-8444-444444444444',
      approver_user_id: '55555555-5555-4555-8555-555555555555',
      requested_by_profile_id: '66666666-6666-4666-8666-666666666666',
      requested_by_user_id: '77777777-7777-4777-8777-777777777777',
      status: 'returned',
      requested_at: '2026-09-20T08:00:00Z',
      resolved_at: '2026-09-20T09:00:00Z',
      resolved_timelog_expected_updated_at: '2026-09-20T07:59:00Z',
      resolved_approval_expected_updated_at: '2026-09-20T08:00:00Z',
      superseded_at: null,
      note: 'Doplňte přestávku.',
      updated_at: '2026-09-20T09:00:00Z',
    } satisfies TimelogApprovalRow;

    expect(mapTimelogApproval(row)).toEqual({
      id: row.id,
      approvalRoundId: row.approval_round_id,
      timelogId: row.timelog_id,
      approverProfileId: row.approver_profile_id,
      approverUserId: row.approver_user_id,
      requestedByProfileId: row.requested_by_profile_id,
      requestedByUserId: row.requested_by_user_id,
      status: 'returned',
      requestedAt: row.requested_at,
      resolvedAt: row.resolved_at,
      supersededAt: null,
      note: row.note,
      updatedAt: row.updated_at,
    });
  });

  it('preserves stable invoice and receipt identities and versions', () => {
    const invoice = mapInvoice({
      id: 'invoice-uuid-1',
      updated_at: '2026-04-28T10:00:00Z',
      paid_at: null,
      status: 'draft',
    } as InvoiceRow);
    const receipt = mapReceipt({
      id: 'receipt-uuid-1',
      updated_at: '2026-04-28T11:00:00Z',
      event_id: 'event-uuid-1',
      contractor_id: 'profile-uuid-1',
      job_number: 'JOB-1',
      name: 'Parkovne',
      supplier: null,
      amount: 100,
      paid_at: null,
      note: null,
      status: 'approved',
    } as ReceiptRow);

    expect(invoice).toMatchObject({ id: 'invoice-uuid-1', updatedAt: '2026-04-28T10:00:00Z' });
    expect(receipt).toMatchObject({
      supabaseId: 'receipt-uuid-1',
      updatedAt: '2026-04-28T11:00:00Z',
    });
  });

  it('hydrates the existing invoice header meal amount', () => {
    expect(mapInvoice({ id: 'invoice-meals', amount_hours: 1200, amount_km: 100, amount_meals: 250,
      amount_receipts: 150, total_amount: 1700, status: 'paid' } as InvoiceRow)).toMatchObject({
      hAmt: 1200, kAmt: 100, mealAmt: 250, receiptAmt: 150, total: 1700,
    });
  });

  it('maps contractor rating only from the aggregated profile rating', () => {
    const row: ProfileRow = {
      id: 'profile-uuid-1',
      user_id: 'user-uuid-1',
      first_name: 'Petr',
      last_name: 'Heitzer',
      phone: null,
      email: null,
      ico: null,
      dic: null,
      bank_account: null,
      iban: null,
      billing_street: null,
      billing_zip: null,
      billing_city: 'Praha',
      billing_country: null,
      hourly_rate: null,
      tags: null,
      avatar_color: null,
      avatar_bg: null,
      note: null,
      reliable: true,
      rating: null,
      reliability: 4,
      created_at: '2026-04-27T00:00:00Z',
      updated_at: '2026-04-27T00:00:00Z',
    };

    expect(mapContractor(row).rating).toBeNull();
    expect(mapContractor({ ...row, rating: 8.5 }).rating).toBe(8.5);
  });

  it.each([
    { first_name: 'Anna Marie', last_name: 'van der Berg', name: 'Anna Marie van der Berg', ii: 'AV' },
    { first_name: 'Prince', last_name: '', name: 'Prince', ii: 'P' },
    { first_name: '', last_name: 'van der Berg', name: 'van der Berg', ii: 'V' },
  ])('hydrates exact structured name components from profiles: $name', ({ first_name, last_name, name, ii }) => {
    const member = mapContractor({ id: 'profile-name', first_name, last_name } as ProfileRow);
    expect(member).toMatchObject({ firstName: first_name, lastName: last_name, name, ii });
  });

  it('preserves project_id on mapped events', () => {
    const row: EventRow = {
      id: 'event-uuid-1',
      name: 'Akce',
      project_id: 'project-uuid-1',
      job_number: 'JOB-1',
      client_name: null,
      date_from: '2026-04-27',
      date_to: '2026-04-27',
      time_from: null,
      time_to: null,
      city: 'Praha',
      address: 'Rohanske nabrezi 678/23, Praha',
      place_id: 'ChIJ-event-place',
      location_lat: 50.0929,
      location_lng: 14.4502,
      crew_needed: 1,
      crew_filled: 0,
      status: 'upcoming',
      description: null,
      contact_profile_id: null,
      contact_approves_hours: true,
      allow_approver_timelog_edits: true,
      timelog_approver_profile_id: null,
      contact_person: null,
      contact_phone: null,
      contact_email: null,
      dresscode: null,
      meeting_point: null,
      meal_allowance_enabled: false,
      show_day_types: null,
      allow_crew_time_proposal: null,
      day_types: null,
      phase_times: null,
      phase_schedules: null,
      created_at: '2026-04-27T00:00:00Z',
      updated_at: '2026-04-27T00:00:00Z',
    };

    expect(mapEvent(row).projectId).toBe('project-uuid-1');
    expect(mapEvent(row)).toMatchObject({
      updatedAt: '2026-04-27T00:00:00Z',
      allowApproverTimelogEdits: true,
      address: 'Rohanske nabrezi 678/23, Praha',
      placeId: 'ChIJ-event-place',
      locationLat: 50.0929,
      locationLng: 14.4502,
    });
  });

  it('preserves client_id and supabase id on mapped projects', () => {
    const row: ProjectRow = {
      id: 'project-uuid-1',
      job_number: 'JOB-1',
      name: 'Projekt',
      client_id: 'client-uuid-1',
      note: null,
      created_at: '2026-04-27T00:00:00Z',
      updated_at: '2026-04-27T00:00:00Z',
    };

    expect(mapProject(row, 'Next Level')).toMatchObject({
      id: 'JOB-1',
      supabaseId: 'project-uuid-1',
      clientId: 'client-uuid-1',
      client: 'Next Level',
    });
  });

  it('maps Supabase fleet vehicles to app vehicles', () => {
    const row: FleetVehicleRow = {
      id: 'vehicle-uuid-1',
      slug: 'crafter-1',
      name: 'Crafter 1',
      plate: '4AK 1234',
      type: 'Dodávka 12 m3',
      status: 'available',
      capacity: '3 místa / 12 m3',
      inspection_valid_until: '2026-05-11',
      insurance_valid_until: '2026-11-30',
      service_due_at: '2026-07-15',
      note: 'Hlavní dodávka',
      created_at: '2026-04-28T00:00:00Z',
      updated_at: '2026-04-28T00:00:00Z',
    };

    expect(mapFleetVehicle(row)).toMatchObject({
      id: 'crafter-1',
      supabaseId: 'vehicle-uuid-1',
      name: 'Crafter 1',
      plate: '4AK 1234',
      inspectionValidUntil: '2026-05-11',
    });
  });

  it('maps Supabase fleet reservations to app reservations', () => {
    const row: FleetReservationRow = {
      id: 'reservation-uuid-1',
      vehicle_id: 'vehicle-uuid-1',
      project_id: 'project-uuid-1',
      event_id: 'event-uuid-1',
      responsible_profile_id: 'profile-uuid-1',
      starts_at: '2026-05-02T08:00:00+00:00',
      ends_at: '2026-05-02T18:00:00+00:00',
      note: 'Instalace',
      has_conflict: true,
      created_at: '2026-04-28T00:00:00Z',
      updated_at: '2026-04-28T00:00:00Z',
    };

    expect(mapFleetReservation(row, {
      localId: 7,
      vehicleSlug: 'crafter-1',
      projectJobNumber: 'AKV104',
      eventId: 22,
    })).toMatchObject({
      id: 7,
      supabaseId: 'reservation-uuid-1',
      vehicleId: 'crafter-1',
      projectId: 'AKV104',
      eventId: 22,
      responsibleProfileId: 'profile-uuid-1',
      startsAt: '2026-05-02T08:00:00+00:00',
      endsAt: '2026-05-02T18:00:00+00:00',
      hasConflict: true,
    });
  });

  it('maps optional Supabase timelog day notes', () => {
    const timelogRow: TimelogRow = {
      id: 'timelog-uuid-1',
      event_id: 'event-uuid-1',
      contractor_id: 'profile-uuid-1',
      returned_by_role: null, crew_disputed_at: null, crew_confirmation_snapshot: null,
      km: 0,
      note: null,
      review_note: null,
      status: 'draft',
      submitted_at: null,
      approved_at: null,
      created_at: '2026-04-28T00:00:00Z',
      updated_at: '2026-04-28T00:00:00Z',
    };
    const dayRow: TimelogDayRow = {
      id: 'day-uuid-1',
      timelog_id: 'timelog-uuid-1',
      date: '2026-07-13',
      time_from: '08:00',
      time_to: '17:00',
      day_type: 'instal',
      meal: null,
      meals: [],
      note: 'Příprava mimo standardní plán',
      created_at: '2026-04-28T00:00:00Z',
    };

    expect(mapTimelog(timelogRow, [dayRow]).days[0]).toMatchObject({
      id: 'day-uuid-1',
      d: '2026-07-13',
      note: 'Příprava mimo standardní plán',
    });
    expect(mapTimelog(timelogRow, [dayRow]).updatedAt).toBe(
      '2026-04-28T00:00:00Z',
    );
    expect(mapTimelog(timelogRow, [dayRow]).reviewNote).toBe('');
    expect(mapTimelog(timelogRow, [{ ...dayRow, note: null }]).days[0].note).toBe('');
  });
});
