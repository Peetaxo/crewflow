import type { Json } from './lib/database.types';

/** Uzivatelska role v systemu */
export type Role = 'crew' | 'crewhead' | 'coo';

/** Status akce */
export type EventStatus = 'upcoming' | 'full' | 'past' | 'planning';

/** Typ prace (faze akce) */
export type TimelogType = 'pripravy' | 'instal' | 'provoz' | 'deinstal';
export type TimelogMeal = 'obed' | 'vecere';

export type EventPhaseTime = {
  from: string;
  to: string;
};

export type EventPhaseSlot = EventPhaseTime & {
  id: string;
  dates: string[];
};

/** Numeric compatibility index or persisted event UUID at legacy boundaries. */
export type EventId = number | string;

/** Akce (event) - konkretni realizace projektu */
export interface Event {
  id: number;
  supabaseId?: string;
  updatedAt?: string;
  projectId?: string | null;
  name: string;
  /** Job Number - propojeni s projektem */
  job: string;
  /** Raw server job before project display fallback; null and an explicit job have distinct workflow identities. */
  rawJobNumber?: string | null;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  /** Verze vychozich casu vykazu; chybejici hodnota zachovava puvodni chovani. */
  scheduleVersion?: 1 | 2;
  city: string;
  address?: string;
  placeId?: string;
  locationLat?: number | null;
  locationLng?: number | null;
  /** Kolik crew clenu je potreba */
  needed: number;
  /** Kolik crew clenu je aktualne obsazeno */
  filled: number;
  status: EventStatus;
  client: string;
  description?: string;
  contactProfileId?: string | null;
  coordinatorProfileId?: string | null;
  contactApprovesHours?: boolean;
  allowApproverTimelogEdits?: boolean;
  timelogApproverProfileId?: string | null;
  contactPerson?: string;
  contactPhone?: string;
  dresscode?: string;
  meetingLocation?: string;
  /** Zobrazovat typy dnů (Instal/Provoz/Deinstal) */
  showDayTypes?: boolean;
  /** Mapovani datum -> typ dne */
  dayTypes?: Record<string, TimelogType>;
  /** Explicitne volne dny; pouzivaji se pouze pri zapnutych typech dnu. */
  freeDays?: string[];
  /** Vychozi casy pro jednotlive typy dnů */
  phaseTimes?: Partial<Record<TimelogType, EventPhaseTime>>;
  /** Konkretni bloky casu pro jednotlive typy dnů */
  phaseSchedules?: Partial<Record<TimelogType, EventPhaseSlot[]>>;
  /** Povoli clenovi crew doplnit planovany prichod/odchod pri prihlasce */
  allowCrewTimeProposal?: boolean;
  /** Povoli ve vykazu prace nahradu za nezajistene jidlo. */
  mealAllowanceEnabled?: boolean;
}

export type EventApplicationStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'withdrawal_requested';

export interface EventApplication {
  id: number;
  supabaseId?: string;
  eventId: number;
  eventSupabaseId?: string;
  contractorProfileId: string;
  status: EventApplicationStatus;
  note?: string;
  plannedFrom?: string | null;
  plannedTo?: string | null;
  createdAt?: string;
}

/** Kontraktor - clen crew */
export interface Contractor {
  id: number;
  profileId?: string;
  userId?: string | null;
  name: string;
  firstName?: string;
  lastName?: string;
  /** Inicialy pro avatar */
  ii: string;
  /** Barva pozadi avataru */
  bg: string;
  /** Barva textu avataru */
  fg: string;
  tags: string[];
  /** Počet akci celkem */
  events: number;
  /** Hodinova sazba v Kc */
  rate: number;
  /** False when hydration used a numeric fallback for an absent or invalid hourly rate. */
  hasKnownRate?: boolean;
  phone: string;
  email: string;
  ico: string;
  dic: string;
  bank: string;
  iban?: string;
  city: string;
  billingName?: string;
  billingStreet?: string;
  billingZip?: string;
  billingCity?: string;
  billingCountry?: string;
  reliable: boolean;
  rating?: number | null;
  note: string;
}

export type CrewRatingSource = 'initial' | 'event';

export interface CrewRating {
  id: string;
  profileId: string;
  eventId: number | null;
  eventSupabaseId?: string | null;
  source: CrewRatingSource;
  rating: number;
  note: string;
  ratedByProfileId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Status vykazu prace */
export type TimelogStatus = 'draft' | 'pending_crew_confirmation' | 'pending_ch' | 'pending_coo' | 'approved' | 'invoiced' | 'paid' | 'rejected';

export type TimelogApprovalStatus = 'pending' | 'approved' | 'returned';

export interface EventContactOption {
  profileId: string;
  name: string;
  phone: string;
  canApproveHours: boolean;
  canCoordinate?: boolean;
}

export interface TimelogApproval {
  id: string;
  approvalRoundId: string;
  timelogId: string;
  approverProfileId: string;
  approverUserId: string;
  status: TimelogApprovalStatus;
  requestedByProfileId: string;
  requestedByUserId: string;
  requestedAt: string;
  resolvedAt: string | null;
  supersededAt: string | null;
  note: string;
  updatedAt: string;
}

/** Jeden den ve vykazu prace */
export interface TimelogDay {
  /** ID radku v databazi nebo docasny klientsky klic */
  id?: string;
  /** Datum (YYYY-MM-DD) */
  d: string;
  /** Cas od (HH:MM) */
  f: string;
  /** Cas do (HH:MM) */
  t: string;
  type: TimelogType;
  meals?: TimelogMeal[] | null;
  meal?: TimelogMeal | null;
  note?: string;
}

export type TimelogTravelEntry = {
  date: string;
  vehicle: 'company' | 'personal';
  km: number;
};

export interface TimelogRevisionValues {
  days: TimelogDay[];
  km: number;
  travel?: TimelogTravelEntry[];
  note: string;
}

export interface TimelogChangeSnapshot {
  changedAt: string;
  before: TimelogRevisionValues;
  previousProposal?: TimelogRevisionValues;
  reason?: string;
  disputeReason?: string;
  revisions?: { before: TimelogRevisionValues; after: TimelogRevisionValues }[];
  confirmedAt?: string;
}

/** Vykaz prace (timelog) */
export interface Timelog {
  id: number;
  /** Stabilni UUID radku vykazu v Supabase */
  supabaseId?: string;
  /** ID akce */
  eid: number;
  /** Stabilni UUID akce v Supabase */
  eventSupabaseId?: string;
  contractorProfileId?: string;
  /** Optimisticka verze radku ze Supabase */
  updatedAt?: string;
  submittedAt?: string;
  approvedAt?: string;
  days: TimelogDay[];
  /** Historické cestovné zadané za celý výkaz. */
  km: number;
  travel?: TimelogTravelEntry[];
  note: string;
  reviewNote?: string;
  returnedByRole?: 'crewhead' | 'coo' | null;
  crewDisputedAt?: string | null;
  status: TimelogStatus;
  crewConfirmationSnapshot?: TimelogChangeSnapshot | null;
  approvals?: TimelogApproval[];
}

/** Prirazeni crew k akci bez detailnich vykazanych dni */
export interface EventCrewAssignment {
  eventId: number;
  eventSupabaseId?: string | null;
  contractorProfileId: string;
  name: string;
  inferredFromTimelog?: boolean;
}

/** Status faktury */
export type InvoiceStatus = 'draft' | 'sent' | 'paid';

export type InvoiceApprovalSource = 'powerapps_document_approval';
export type PowerAppsApprovalStatus = 'pending' | 'approved' | 'rejected' | 'unknown';

export type InvoiceApprovalIndicatorStatus = 'not_found' | 'pending' | 'approved' | 'rejected' | 'needs_review';

export interface InvoiceApprovalDocument {
  id: string;
  source: InvoiceApprovalSource;
  externalId: string | null;
  documentName: string;
  company: string;
  jobNumber: string;
  invoiceNumber: string;
  supplierName: string;
  approvalStatus: PowerAppsApprovalStatus;
  approvalStatusLabel: string;
  comment: string;
  approvers: string[];
  requester: string;
  rawPayload: Record<string, unknown> | null;
  matchedInvoiceId: string | null;
  lastSyncedAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvoiceApprovalIndicator {
  status: InvoiceApprovalIndicatorStatus;
  label: string;
  document?: InvoiceApprovalDocument;
  documents?: InvoiceApprovalDocument[];
  reason?: string;
}

export interface GrasonEventConfirmation {
  id: string;
  source: 'grason';
  sourceMonth: string;
  sourceKey: string;
  eventId: string | null;
  profileId: string | null;
  shiftDate: string;
  sourceTitle: string;
  eventName: string;
  jobNumber: string;
  phase: TimelogType;
  confirmedName: string;
  sourceOccurrenceCount: number;
  rawPayload: Record<string, unknown> | null;
  importedAt: string;
  updatedAt: string;
}

export type InvoiceSupplierSnapshot = {
  profileId: string;
  name: string;
  ico: string;
  dic: string | null;
  bankAccount: string;
  iban?: string | null;
  billingStreet: string;
  billingZip: string;
  billingCity: string;
  billingCountry: string;
  vatPayer: boolean;
};

export type InvoiceCustomerSnapshot = {
  clientId: string;
  name: string;
  ico: string;
  dic: string | null;
  street: string;
  zip: string;
  city: string;
  country: string;
};

/** Persisted monetary allocation; historical amounts must not be recalculated from current rates. */
export interface InvoiceItem {
  id: string;
  jobNumber: string;
  eventSupabaseId?: string;
  work: number;
  travel: number;
  meals: number;
  receipts: number;
  total: number;
}

/** Faktura */
export interface Invoice {
  vat?: { rate: number; baseAmount: number; vatAmount: number };
  billingKind?: 'self_billing' | 'uploaded';
  billingStatementId?: string | null;
  billingDocumentId?: string | null;
  paidByUserId?: string | null;
  paidByProfileId?: string | null;
  paymentRecordedAt?: string | null;
  id: string;
  /** False when persisted header amounts were incomplete or invalid during hydration. */
  hasKnownAmounts?: boolean;
  updatedAt?: string;
  contractorProfileId?: string;
  /** ID akce */
  eid: number;
  hours: number;
  /** Částka za hodiny */
  hAmt: number;
  km: number;
  /** Částka za km */
  kAmt: number;
  /** Částka za jídlo. */
  mealAmt?: number;
  /** Částka za účtenky */
  receiptAmt?: number;
  total: number;
  /** Job Number */
  job: string;
  /** Vsechny job number zahrnute do billing batch faktury */
  jobNumbers?: string[];
  /** Exact project allocations from persisted invoice items; absent on legacy invoices. */
  items?: InvoiceItem[];
  /** Navazane timelogy zahrnute do faktury */
  timelogIds?: number[];
  /** Stabilni Supabase UUID navazanych timelogu */
  timelogSupabaseIds?: string[];
  /** Navazane uctenky zahrnute do faktury */
  receiptIds?: number[];
  /** Stabilni Supabase UUID navazanych uctenek */
  receiptSupabaseIds?: string[];
  /** Vsechny navazane akce zahrnute do faktury */
  eventIds?: number[];
  invoiceNumber?: string;
  issueDate?: string;
  taxableSupplyDate?: string;
  dueDate?: string;
  currency?: 'CZK';
  supplierSnapshot?: InvoiceSupplierSnapshot;
  customerSnapshot?: InvoiceCustomerSnapshot;
  pdfPath?: string | null;
  pdfGeneratedAt?: string | null;
  status: InvoiceStatus;
  sentAt: string | null;
  paidAt?: string | null;
}

/** Status účtenky */
export type ReceiptStatus = 'draft' | 'submitted' | 'approved' | 'attached' | 'reimbursed' | 'rejected';

/** Účtenka / výdaj crew k akci */
export interface ReceiptItem {
  id: number;
  supabaseId?: string;
  updatedAt?: string;
  eventSupabaseId?: string;
  contractorProfileId?: string;
  eid: number;
  job: string;
  title: string;
  vendor: string;
  amount: number;
  paidAt: string;
  note: string;
  status: ReceiptStatus;
}

/** Faze naboru */
export type RecruitmentStage = 'new' | 'interview_scheduled' | 'decision' | 'accepted' | 'rejected';

/** Kandidat v naboru */
export interface Candidate {
  id: number;
  tallySubmissionId?: string | null;
  tallyRespondentId?: string | null;
  submittedAt?: string | null;
  name: string;
  phone: string;
  email: string;
  /** Zdroj (Tally.so apod.) */
  src: string;
  sourceContent?: string | null;
  isAdult?: boolean | null;
  hasIco?: boolean | null;
  hasDrivingLicense?: boolean | null;
  canDriveVan?: boolean | null;
  hasEventExperience?: boolean | null;
  /** Cal.com booking potvrzen */
  calBooked: boolean;
  calBookingUid?: string | null;
  calBookingStatus?: string | null;
  calEventType?: string | null;
  stage: RecruitmentStage;
  interviewAt: string | null;
  note: string;
  rawPayload?: Json | null;
}

export type FleetVehicleStatus = 'available' | 'reserved' | 'service' | 'out_of_order';

export interface FleetVehicle {
  id: string;
  supabaseId?: string;
  name: string;
  plate: string;
  type: string;
  status: FleetVehicleStatus;
  capacity: string;
  inspectionValidUntil: string;
  insuranceValidUntil?: string;
  serviceDueAt?: string;
  note: string;
}

export interface FleetReservation {
  id: number;
  supabaseId?: string;
  vehicleId: string;
  projectId: string;
  eventId: number | null;
  responsibleProfileId: string;
  startsAt: string;
  endsAt: string;
  note: string;
  hasConflict: boolean;
}

export type FleetReservationDraft = Omit<FleetReservation, 'id' | 'hasConflict'> & {
  id?: number;
  hasConflict?: boolean;
};

export interface BudgetPackage {
  id: number;
  supabaseId?: string;
  projectId: string;
  name: string;
  note: string;
  eventIds: number[];
  createdAt: string;
}

export interface BudgetItem {
  id: number;
  supabaseId?: string;
  projectId: string;
  budgetPackageId: number | null;
  eventId: number | null;
  section: string;
  name: string;
  units: string;
  amount: number;
  quantity: number;
  unitPrice: number;
  note: string;
  createdAt: string;
}

export type WarehouseItemStatus = 'active' | 'draft' | 'maintenance' | 'retired';
export type WarehouseReservationStatus = 'draft' | 'reserved' | 'picked_up' | 'returned' | 'cancelled';

export interface WarehouseItem {
  id: string;
  name: string;
  category: string | null;
  description?: string | null;
  imageUrl: string | null;
  priceCents: number;
  currency: 'CZK';
  pricePeriodLabel: string | null;
  quantityTotal: number;
  ownerClientId?: string | null;
  ownerLabel?: string | null;
  status: WarehouseItemStatus;
  booqableProductId?: string | null;
  booqableProductPath?: string | null;
}

export interface WarehouseReservationItem {
  id: string;
  reservationId: string;
  warehouseItemId: string;
  quantity: number;
  unitPriceCents: number;
  pricePeriodLabel: string | null;
  lineTotalCents: number;
  itemNameSnapshot: string;
}

export interface WarehouseReservation {
  id: string;
  projectId?: string | null;
  projectJobNumber: string;
  eventId?: string | null;
  eventLocalId?: number | null;
  reservedByProfileId?: string | null;
  startsAt: string;
  endsAt: string;
  status: WarehouseReservationStatus;
  note: string;
  totalCents: number;
  currency: 'CZK';
  booqableOrderId?: string | null;
  items: WarehouseReservationItem[];
}

export interface WarehouseCartItemDraft {
  warehouseItemId: string;
  quantity: number;
}

export interface WarehouseReservationDraft {
  projectJobNumber: string;
  projectId?: string | null;
  eventId?: string | null;
  eventLocalId?: number | null;
  reservedByProfileId?: string | null;
  startsAt: string;
  endsAt: string;
  note: string;
  items: WarehouseCartItemDraft[];
}

/** Projekt (Job Number) */
export interface Project {
  /** Job Number jako ID */
  id: string;
  supabaseId?: string;
  name: string;
  client: string;
  clientId?: string | null;
  note?: string;
  createdAt: string;
}

/** Klient */
export interface Client {
  id: number;
  supabaseId?: string;
  name: string;
  ico?: string;
  dic?: string;
  street?: string;
  zip?: string;
  city?: string;
  country?: string;
  note?: string;
}
