import { parseTimelogTravel } from '../features/timelogs/services/timelog-travel';
import type { BudgetItem, BudgetPackage, Candidate, Client, Contractor, Event, FleetReservation, FleetVehicle, Invoice, Project, ReceiptItem, Timelog, TimelogApproval, TimelogDay } from '@/types';
import type { Database, Json } from './database.types';
import { normalizeMealSelection } from '../utils';
import { mapTimelogConfirmationSnapshot } from '../features/timelogs/services/timelog-confirmation-snapshot';

type BudgetItemRow = Database['public']['Tables']['budget_items']['Row'];
type BudgetPackageRow = Database['public']['Tables']['budget_packages']['Row'];
type CandidateRow = Database['public']['Tables']['candidates']['Row'];
type ClientRow = Database['public']['Tables']['clients']['Row'];
type EventRow = Database['public']['Tables']['events']['Row'];
type FleetReservationRow = Database['public']['Tables']['fleet_reservations']['Row'];
type FleetVehicleRow = Database['public']['Tables']['fleet_vehicles']['Row'];
type InvoiceRow = Database['public']['Tables']['invoices']['Row'];
type ProfileRow = Database['public']['Tables']['profiles']['Row'];
type ProjectRow = Database['public']['Tables']['projects']['Row'];
type ReceiptRow = Database['public']['Tables']['receipts']['Row'];
type TimelogRow = Database['public']['Tables']['timelogs']['Row'];
type TimelogApprovalRow = Database['public']['Tables']['timelog_approvals']['Row'];
type TimelogDayRow = Database['public']['Tables']['timelog_days']['Row'];

function asRecord(value: Json | null): Record<string, unknown> | undefined {
  return value && !Array.isArray(value) && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

function initials(firstName: string, lastName: string): string {
  return `${firstName[0] ?? ''}${lastName[0] ?? ''}`.toUpperCase();
}

export function mapCandidate(row: CandidateRow): Candidate {
  const calBookingStatus = row.cal_booking_status ?? null;
  const calBooked = Boolean(row.cal_booking_url || row.cal_booking_uid || row.interview_date)
    && calBookingStatus !== 'cancelled';

  return {
    id: Number.NaN,
    tallySubmissionId: row.tally_submission_id ?? null,
    tallyRespondentId: row.tally_respondent_id ?? null,
    submittedAt: row.submitted_at ?? row.created_at ?? null,
    name: `${row.first_name} ${row.last_name}`.trim(),
    phone: row.phone ?? '',
    email: row.email ?? '',
    src: row.utm_source ?? row.source ?? '',
    sourceContent: row.utm_content ?? null,
    isAdult: row.is_adult ?? null,
    hasIco: row.has_ico ?? null,
    hasDrivingLicense: row.has_driving_license ?? null,
    canDriveVan: row.can_drive_van ?? null,
    hasEventExperience: row.has_event_experience ?? null,
    calBooked,
    calBookingUid: row.cal_booking_uid ?? null,
    calBookingStatus,
    calEventType: row.cal_event_type ?? null,
    stage: row.stage,
    interviewAt: row.interview_date,
    note: row.note ?? '',
    rawPayload: row.raw_payload ?? null,
  };
}

export function mapClient(row: ClientRow): Client {
  return {
    id: Number.NaN,
    supabaseId: row.id,
    name: row.name,
    ico: row.ico ?? '',
    dic: row.dic ?? '',
    street: row.street ?? '',
    zip: row.zip ?? '',
    city: row.city ?? '',
    country: row.country ?? '',
  };
}

export function mapProject(row: ProjectRow, clientName?: string): Project {
  return {
    id: row.job_number,
    supabaseId: row.id,
    name: row.name,
    client: clientName ?? '',
    clientId: row.client_id,
    note: row.note ?? '',
    createdAt: row.created_at,
  };
}

export function mapContractor(row: ProfileRow): Contractor {
  const firstName = row.first_name ?? '';
  const lastName = row.last_name ?? '';

  return {
    id: Number.NaN,
    profileId: row.id,
    userId: row.user_id,
    name: `${firstName} ${lastName}`.trim(),
    firstName,
    lastName,
    ii: initials(firstName, lastName),
    bg: row.avatar_bg ?? '#E0E7FF',
    fg: row.avatar_color ?? '#4338CA',
    tags: row.tags ?? [],
    events: 0,
    rate: Number(row.hourly_rate ?? 0),
    hasKnownRate: row.hourly_rate != null && Number.isFinite(Number(row.hourly_rate)),
    phone: row.phone ?? '',
    email: row.email ?? '',
    ico: row.ico ?? '',
    dic: row.dic ?? '',
    bank: row.bank_account ?? '',
    iban: row.iban ?? '',
    city: row.billing_city ?? '',
    billingName: `${firstName} ${lastName}`.trim(),
    billingStreet: row.billing_street ?? '',
    billingZip: row.billing_zip ?? '',
    billingCity: row.billing_city ?? '',
    billingCountry: row.billing_country ?? '',
    reliable: row.reliable ?? Boolean((row.reliability ?? 0) >= 4),
    rating: row.rating ?? null,
    note: row.note ?? '',
  };
}

export function mapEvent(row: EventRow): Event {
  return {
    id: Number.NaN,
    supabaseId: row.id,
    updatedAt: row.updated_at,
    projectId: row.project_id,
    name: row.name,
    job: row.job_number ?? '',
    rawJobNumber: row.job_number ?? null,
    startDate: row.date_from ?? '',
    endDate: row.date_to ?? '',
    startTime: row.time_from ?? undefined,
    endTime: row.time_to ?? undefined,
    city: row.city ?? '',
    address: row.address ?? undefined,
    placeId: row.place_id ?? undefined,
    locationLat: row.location_lat ?? null,
    locationLng: row.location_lng ?? null,
    needed: row.crew_needed ?? 0,
    filled: row.crew_filled ?? 0,
    status: row.status,
    client: row.client_name ?? '',
    description: row.description ?? undefined,
    contactProfileId: row.contact_profile_id ?? null,
    coordinatorProfileId: row.coordinator_profile_id ?? null,
    contactApprovesHours: row.contact_approves_hours ?? true,
    allowApproverTimelogEdits: row.allow_approver_timelog_edits ?? false,
    timelogApproverProfileId: row.timelog_approver_profile_id ?? null,
    contactPerson: row.contact_person ?? undefined,
    contactPhone: row.contact_phone ?? undefined,
    dresscode: row.dresscode ?? undefined,
    meetingLocation: row.meeting_point ?? undefined,
    showDayTypes: row.show_day_types ?? undefined,
    scheduleVersion: row.schedule_version ?? 1,
    freeDays: row.free_days ?? [],
    mealAllowanceEnabled: row.meal_allowance_enabled ?? false,
    allowCrewTimeProposal: row.allow_crew_time_proposal ?? undefined,
    dayTypes: asRecord(row.day_types) as Event['dayTypes'],
    phaseTimes: asRecord(row.phase_times) as Event['phaseTimes'],
    phaseSchedules: asRecord(row.phase_schedules) as Event['phaseSchedules'],
  };
}

export function mapFleetVehicle(row: FleetVehicleRow): FleetVehicle {
  return {
    id: row.slug,
    supabaseId: row.id,
    name: row.name,
    plate: row.plate,
    type: row.type,
    status: row.status,
    capacity: row.capacity,
    inspectionValidUntil: row.inspection_valid_until,
    insuranceValidUntil: row.insurance_valid_until ?? undefined,
    serviceDueAt: row.service_due_at ?? undefined,
    note: row.note ?? '',
  };
}

export function mapFleetReservation(
  row: FleetReservationRow,
  links: {
    localId: number;
    vehicleSlug: string;
    projectJobNumber: string;
    eventId: number | null;
  },
): FleetReservation {
  return {
    id: links.localId,
    supabaseId: row.id,
    vehicleId: links.vehicleSlug,
    projectId: links.projectJobNumber,
    eventId: links.eventId,
    responsibleProfileId: row.responsible_profile_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    note: row.note ?? '',
    hasConflict: row.has_conflict,
  };
}

export function mapBudgetPackage(
  row: BudgetPackageRow,
  links: {
    localId: number;
    projectJobNumber: string;
    eventIds: number[];
  },
): BudgetPackage {
  return {
    id: links.localId,
    supabaseId: row.id,
    projectId: links.projectJobNumber,
    name: row.name,
    note: row.note ?? '',
    eventIds: links.eventIds,
    createdAt: row.created_at,
  };
}

export function mapBudgetItem(
  row: BudgetItemRow,
  links: {
    localId: number;
    projectJobNumber: string;
    budgetPackageId: number | null;
    eventId: number | null;
  },
): BudgetItem {
  return {
    id: links.localId,
    supabaseId: row.id,
    projectId: links.projectJobNumber,
    budgetPackageId: links.budgetPackageId,
    eventId: links.eventId,
    section: row.section,
    name: row.name,
    units: row.units,
    amount: Number(row.amount),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    note: row.note ?? '',
    createdAt: row.created_at,
  };
}

export function mapTimelogDay(row: TimelogDayRow): TimelogDay {
  const meals = normalizeMealSelection(row);
  return {
    id: row.id,
    d: row.date,
    f: row.time_from ?? '',
    t: row.time_to ?? '',
    type: row.day_type,
    meals,
    meal: meals[0] ?? null,
    note: row.note ?? '',
  };
}

export function mapTimelog(row: TimelogRow, days: TimelogDayRow[] = []): Timelog {
  const travel = parseTimelogTravel(row.travel, Number(row.km ?? 0));
  return {
    ...(travel === undefined ? {} : { travel }),
    id: Number.NaN,
    eid: Number.NaN,
    contractorProfileId: row.contractor_id,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at ?? undefined,
    approvedAt: row.approved_at ?? undefined,
    days: days.map(mapTimelogDay),
    km: Number(row.km ?? 0),
    note: row.note ?? '',
    returnedByRole: row.status === 'rejected' && (row.returned_by_role === 'crewhead' || row.returned_by_role === 'coo') ? row.returned_by_role : null,
    crewDisputedAt: row.crew_disputed_at ?? null,
    reviewNote: row.review_note ?? '',
    crewConfirmationSnapshot: mapTimelogConfirmationSnapshot(row.crew_confirmation_snapshot, row),
    status: row.status,
  };
}

export function mapTimelogApproval(row: TimelogApprovalRow): TimelogApproval {
  return {
    id: row.id,
    approvalRoundId: row.approval_round_id,
    timelogId: row.timelog_id,
    approverProfileId: row.approver_profile_id,
    approverUserId: row.approver_user_id,
    requestedByProfileId: row.requested_by_profile_id,
    requestedByUserId: row.requested_by_user_id,
    status: row.status,
    requestedAt: row.requested_at,
    resolvedAt: row.resolved_at,
    supersededAt: row.superseded_at,
    note: row.note,
    updatedAt: row.updated_at,
  };
}

export function mapInvoice(row: InvoiceRow): Invoice {
  const vat = row.vat_snapshot;
  const tax = vat !== null && typeof vat === 'object' && 'rate' in vat && 'base_amount' in vat && 'vat_amount' in vat
    && typeof vat.rate === 'number' && typeof vat.base_amount === 'number' && typeof vat.vat_amount === 'number'
    && [vat.rate, vat.base_amount, vat.vat_amount].every(Number.isFinite)
    ? { rate: vat.rate, baseAmount: vat.base_amount, vatAmount: vat.vat_amount } : undefined;
  return {
    ...(tax && { vat: tax }),
    billingKind: row.billing_kind ?? 'self_billing',
    billingStatementId: row.billing_statement_id ?? null,
    billingDocumentId: row.billing_document_id ?? null,
    paidByUserId: row.paid_by_user_id ?? null,
    paidByProfileId: row.paid_by_profile_id ?? null,
    paymentRecordedAt: row.payment_recorded_at ?? null,
    id: row.id,
    hasKnownAmounts: [row.amount_hours, row.amount_km, row.total_amount]
      .every((amount) => amount != null && Number.isFinite(Number(amount)))
      && [row.amount_meals, row.amount_receipts]
        .every((amount) => amount == null || Number.isFinite(Number(amount))),
    updatedAt: row.updated_at,
    contractorProfileId: row.contractor_id,
    eid: Number.NaN,
    hours: Number(row.total_hours ?? 0),
    hAmt: Number(row.amount_hours ?? 0),
    km: 0,
    kAmt: Number(row.amount_km ?? 0),
    mealAmt: Number(row.amount_meals ?? 0),
    receiptAmt: Number(row.amount_receipts ?? 0),
    total: Number(row.total_amount ?? 0),
    job: row.job_number ?? '',
    invoiceNumber: row.invoice_number ?? undefined,
    issueDate: row.issue_date ?? undefined,
    taxableSupplyDate: row.taxable_supply_date ?? undefined,
    dueDate: row.due_date ?? undefined,
    currency: (row.currency ?? 'CZK') as 'CZK',
    supplierSnapshot: row.supplier_snapshot as Invoice['supplierSnapshot'],
    customerSnapshot: row.customer_snapshot as Invoice['customerSnapshot'],
    pdfPath: row.pdf_path ?? null,
    pdfGeneratedAt: row.pdf_generated_at ?? null,
    status: row.status,
    sentAt: row.sent_at,
    paidAt: row.paid_at,
  };
}

export function mapReceipt(row: ReceiptRow): ReceiptItem {
  return {
    id: Number.NaN,
    supabaseId: row.id,
    updatedAt: row.updated_at,
    eventSupabaseId: row.event_id ?? undefined,
    contractorProfileId: row.contractor_id,
    eid: Number.NaN,
    job: row.job_number ?? '',
    title: row.name,
    vendor: row.supplier ?? '',
    amount: Number(row.amount),
    paidAt: row.paid_at ?? '',
    note: row.note ?? '',
    status: row.status,
  };
}
