import { parseTimelogTravel, sameTimelogTravel } from './timelog-travel';
import { returnRoleAfterTransition } from './timelog-status-labels';
import { recordTimelogCorrection, returnedTimelogSnapshot } from './timelog-confirmation-snapshot';
import { readCompleteRows } from '../../../lib/read-complete-rows';
import { appDataSource } from '../../../lib/app-config';
import { getLocalAppState, subscribeToLocalAppState, updateLocalAppState } from '../../../lib/app-data';
import { queryClient } from '../../../lib/query-client';
import { queryKeys } from '../../../lib/query-keys';
import type { Database } from '../../../lib/database.types';
import { mapTimelog, mapTimelogApproval } from '../../../lib/supabase-mappers';
import { isSupabaseConfigured, supabase } from '../../../lib/supabase';
import { Contractor, Event, Timelog, TimelogStatus } from '../../../types';
import { getLifecycleSnapshotGeneration, runLifecycleDataMutation } from '../../event-lifecycle-generation';
import {
  deleteTimelogAtomicRpc,
  importApprovedTimelogAtomicRpc,
  saveTimelogAtomicRpc,
  reviewTimelogCorrectionRpc,
  transitionTimelogStatusesAtomicRpc,
} from './timelog-mutation-rpc.service';
import {
  handoffTimelogsForApprovalAtomicRpc,
  resolveTimelogApprovalsAtomicRpc,
  type TimelogApprovalHandoffTarget,
  type TimelogApprovalResolutionTarget,
} from './timelog-approval-rpc.service';
import { getActiveTimelogApproval, getTimelogReviewKey, isTimelogWaitingForProfile } from './timelog-approval-state';
import { assertTimelogComplete } from './timelog-validation';
import { assertLegacyTimelogWrite } from './timelog-shared-write-guard';

export type TimelogAction = 'sub' | 'ch' | 'coo' | 'rej' | 'dispute';
export interface TimelogActionOptions {
  /** One immutable review key per requested numeric ID, in selection order. */
  expectedReviewKeys?: readonly string[];
  billingApproval?: { quoteId: string; targets: TimelogApprovalResolutionTarget[] };
  handoffTargets?: TimelogApprovalHandoffTarget[];
  assertCurrent?: () => void;
  note?: string;
  /** Local/demo identity only. Remote authority always comes from Supabase Auth. */
  currentProfileId?: string;
}
let timelogsHydrationPromise: Promise<void> | null = null;
let timelogsLoaded = false;
let timelogsHydrationEpoch = 0;
let timelogSnapshotGeneration = 0;
const statusMap: Record<Exclude<TimelogAction, 'dispute'>, TimelogStatus> = {
  sub: 'pending_ch',
  ch: 'pending_coo',
  coo: 'approved',
  rej: 'rejected',
};

const assertCompleteForStatus = (timelog: Pick<Timelog, 'days'>, status: TimelogStatus): void => {
  if (['pending_ch', 'pending_coo', 'approved', 'invoiced', 'paid'].includes(status)) {
    assertTimelogComplete(timelog);
  }
};

const sortTimelogDays = (days: Timelog['days']) => (
  [...days].sort((a, b) => `${a.d}${a.f}${a.type}`.localeCompare(`${b.d}${b.f}${b.type}`))
);

const reconcilePersistedTimelog = (
  timelogs: Timelog[],
  events: Event[],
  persistedTimelog: Timelog,
  fallbackLocalId?: number,
): { timelogs: Timelog[]; timelog: Timelog } => {
  const matchesStableId = (timelog: Timelog) => (
    Boolean(persistedTimelog.supabaseId)
    && timelog.supabaseId === persistedTimelog.supabaseId
  );
  const matchesFallbackId = (timelog: Timelog) => (
    !timelog.supabaseId
    && fallbackLocalId !== undefined
    && timelog.id === fallbackLocalId
  );
  const matchesPersistedTimelog = (timelog: Timelog) => (
    matchesStableId(timelog) || matchesFallbackId(timelog)
  );
  const currentTimelog = timelogs.find(matchesStableId) ?? timelogs.find(matchesFallbackId);
  const currentEvent = persistedTimelog.eventSupabaseId
    ? events.find((event) => event.supabaseId === persistedTimelog.eventSupabaseId)
    : events.find((event) => event.id === persistedTimelog.eid);
  const canonicalTimelog = {
    ...persistedTimelog,
    id: currentTimelog?.id ?? Math.max(0, ...timelogs.map((timelog) => timelog.id)) + 1,
    eid: currentEvent?.id ?? currentTimelog?.eid ?? persistedTimelog.eid,
  };
  let inserted = false;
  const reconciledTimelogs = timelogs.flatMap((timelog) => {
    if (!matchesPersistedTimelog(timelog)) return [timelog];
    if (inserted) return [];
    inserted = true;
    return [canonicalTimelog];
  });

  if (!inserted) {
    reconciledTimelogs.push(canonicalTimelog);
  }

  return { timelogs: reconciledTimelogs, timelog: canonicalTimelog };
};

const matchesSearch = (
  timelog: Timelog,
  query: string,
  contractors: Contractor[],
  events: Event[],
) => {
  if (!query) return true;

  const event = events.find((item) => item.id === timelog.eid);
  const contractor = contractors.find((item) => item.profileId === timelog.contractorProfileId);
  if (!event || !contractor) return false;

  return (
    event.name.toLowerCase().includes(query)
    || event.job.toLowerCase().includes(query)
    || contractor.name.toLowerCase().includes(query)
  );
};

type TimelogRow = Database['public']['Tables']['timelogs']['Row'];
type TimelogDayRow = Database['public']['Tables']['timelog_days']['Row'];
type TimelogApprovalRow = Database['public']['Tables']['timelog_approvals']['Row'];
type EventIdentityRow = Pick<Database['public']['Tables']['events']['Row'], 'id'>;

const mapSupabaseTimelogs = (
  timelogRows: TimelogRow[],
  timelogDayRows: TimelogDayRow[],
  timelogApprovalRows: TimelogApprovalRow[],
  eventRows: EventIdentityRow[],
) => {
  const eventIdMap = new Map(
    eventRows.map((row, index) => [row.id, index + 1]),
  );

  const timelogDayRowsByTimelogId = new Map<string, typeof timelogDayRows>();
  for (const dayRow of timelogDayRows) {
    const current = timelogDayRowsByTimelogId.get(dayRow.timelog_id) ?? [];
    current.push(dayRow);
    timelogDayRowsByTimelogId.set(dayRow.timelog_id, current);
  }

  const timelogApprovalsByTimelogId = new Map<string, ReturnType<typeof mapTimelogApproval>[]>();
  for (const approvalRow of timelogApprovalRows) {
    const current = timelogApprovalsByTimelogId.get(approvalRow.timelog_id) ?? [];
    current.push(mapTimelogApproval(approvalRow));
    timelogApprovalsByTimelogId.set(approvalRow.timelog_id, current);
  }

  return timelogRows.map((row, index) => ({
    ...mapTimelog(row, timelogDayRowsByTimelogId.get(row.id) ?? []),
    id: index + 1,
    supabaseId: row.id,
    eid: eventIdMap.get(row.event_id) ?? Number.NaN,
    eventSupabaseId: row.event_id,
    contractorProfileId: row.contractor_id,
    approvals: timelogApprovalsByTimelogId.get(row.id) ?? [],
  }));
};

export const loadTimelogsSnapshot = async (): Promise<Timelog[]> => {
  if (appDataSource !== 'supabase' || !supabase || !isSupabaseConfigured) {
    return getLocalAppState().timelogs ?? [];
  }

  const client = supabase;
  const [reports, days, approvals, events] = await Promise.all([
    readCompleteRows(() => client.from('timelogs').select('*', { count: 'exact' }).order('created_at').order('id'), row => row.id),
    readCompleteRows(() => client.from('timelog_days').select('*', { count: 'exact' }).order('date').order('id'), row => row.id),
    readCompleteRows(() => client.from('timelog_approvals').select('*', { count: 'exact' }).order('requested_at').order('id'), row => row.id),
    readCompleteRows(() => client.from('events').select('id', { count: 'exact' }).order('date_from').order('name').order('id'), row => row.id),
  ]);
  return mapSupabaseTimelogs(reports.data, days.data, approvals.data, events.data);
};

export const fetchTimelogsSnapshot = async (): Promise<Timelog[]> => {
  const hydrationEpoch = timelogsHydrationEpoch;
  const lifecycleGeneration = getLifecycleSnapshotGeneration();
  const timelogGeneration = timelogSnapshotGeneration;
  const supabaseTimelogs = await loadTimelogsSnapshot();

  if (appDataSource !== 'supabase' || !supabase || !isSupabaseConfigured) {
    syncTimelogQueryData(supabaseTimelogs);
    return supabaseTimelogs;
  }

  if (
    hydrationEpoch !== timelogsHydrationEpoch
    ||
    lifecycleGeneration !== getLifecycleSnapshotGeneration()
    || timelogGeneration !== timelogSnapshotGeneration
  ) {
    return getLocalAppState().timelogs ?? [];
  }

  updateLocalAppState((snapshot) => ({
    ...snapshot,
    timelogs: supabaseTimelogs,
  }));
  // Explicit post-save refreshes must also update mounted query consumers.
  syncTimelogQueryData(supabaseTimelogs);

  return supabaseTimelogs;
};

const preserveStableLocalTimelogIds = (authoritativeTimelogs: Timelog[]): Timelog[] => {
  const snapshot = getLocalAppState();
  const currentTimelogs = snapshot.timelogs ?? [];
  const events = snapshot.events ?? [];
  const usedIds = new Set<number>();
  let nextId = Math.max(0, ...currentTimelogs.map((timelog) => timelog.id)) + 1;

  return authoritativeTimelogs.map((timelog) => {
    const currentTimelog = timelog.supabaseId
      ? currentTimelogs.find((current) => current.supabaseId === timelog.supabaseId)
      : undefined;
    const currentEvent = timelog.eventSupabaseId
      ? events.find((event) => event.supabaseId === timelog.eventSupabaseId)
      : undefined;
    let localId = currentTimelog?.id;
    if (localId === undefined || usedIds.has(localId)) {
      while (usedIds.has(nextId)) nextId += 1;
      localId = nextId;
      nextId += 1;
    }
    usedIds.add(localId);

    return {
      ...timelog,
      id: localId,
      eid: currentEvent?.id ?? currentTimelog?.eid ?? timelog.eid,
    };
  });
};

const reloadAuthoritativeTimelogsAfterMutationFailure = async (assertCurrent: () => void): Promise<void> => {
  while (true) {
    assertCurrent();
    const generationAtLoadStart = timelogSnapshotGeneration;
    const authoritativeTimelogs = await loadTimelogsSnapshot();
    assertCurrent();

    if (generationAtLoadStart !== timelogSnapshotGeneration) {
      continue;
    }

    commitAuthoritativeTimelogSnapshot(authoritativeTimelogs);
    return;
  }
};

const runTimelogMutation = async <T,>(
  requestedKeys: string[],
  mutation: (assertCurrent: () => void) => Promise<T>,
  assertActorCurrent?: () => void,
): Promise<T> => {
  const epoch = timelogsHydrationEpoch;
  const assertCurrent = () => {
    assertActorCurrent?.();
    if (epoch !== timelogsHydrationEpoch) throw new Error('Přístup k výkazům se změnil. Otevřete výkaz znovu.');
  };
  return runLifecycleDataMutation(
    requestedKeys.map((key) => `timelog:${key}`),
    async () => {
      assertCurrent();
      timelogSnapshotGeneration += 1;
      try {
        return await mutation(assertCurrent);
      } catch (error) {
        assertCurrent();
        if (appDataSource === 'supabase' && supabase && isSupabaseConfigured) {
          try {
            await reloadAuthoritativeTimelogsAfterMutationFailure(assertCurrent);
          } catch (reloadError) {
            assertCurrent();
            console.error('Authoritative timelog reload failed after mutation error', reloadError);
          }
        }
        throw error;
      }
    },
  );
};

export const loadSupabaseTimelogs = (): Promise<void> => {
  if (appDataSource !== 'supabase' || !supabase || !isSupabaseConfigured) {
    return Promise.resolve();
  }

  if (timelogsLoaded) {
    return Promise.resolve();
  }

  if (timelogsHydrationPromise) {
    return timelogsHydrationPromise;
  }

  const epoch = timelogsHydrationEpoch;
  const request = fetchTimelogsSnapshot()
    .then(() => {
      if (epoch !== timelogsHydrationEpoch) {
        throw new Error('Timelog hydration scope changed.');
      }
      timelogsLoaded = true;
    });
  const sharedRequest = request.finally(() => {
    if (timelogsHydrationPromise === sharedRequest) {
      timelogsHydrationPromise = null;
    }
  });
  timelogsHydrationPromise = sharedRequest;
  return sharedRequest;
};

export const ensureSupabaseTimelogsLoaded = () => {
  void loadSupabaseTimelogs().catch((error) => {
    console.warn('Nepodarilo se nacist timelogy ze Supabase, zustavam na lokalnich datech.', error);
  });
};

const syncTimelogQueryData = (timelogs: Timelog[]) => {
  queryClient.setQueryData(queryKeys.timelogs.all, timelogs);
};

const invalidateTimelogQueries = () => {
  syncTimelogQueryData(getLocalAppState().timelogs ?? []);
  void queryClient.invalidateQueries({ queryKey: queryKeys.timelogs.all });
};

const getSupabaseEventIdMap = async (): Promise<Map<number, string>> => {
  if (!supabase) {
    throw new Error('Supabase klient neni dostupny.');
  }

  const eventRowsQuery = supabase
    .from('events')
    .select('id')
    .order('date_from')
    .order('name');
  const result = typeof eventRowsQuery.order === 'function'
    ? await eventRowsQuery.order('id')
    : await eventRowsQuery;

  if (result.error) {
    console.error('Unable to resolve legacy event identity for timelog mutation', result.error);
    throw new Error('Nepodařilo se spárovat výkaz s databázovým záznamem.');
  }

  return new Map((result.data ?? []).map((row, index) => [index + 1, row.id]));
};

const getSupabaseEventRowId = async ({
  eid,
  eventSupabaseId,
}: Pick<Timelog, 'eid' | 'eventSupabaseId'>): Promise<string | null> => {
  if (eventSupabaseId) {
    return eventSupabaseId;
  }

  const stableEventRowId = (getLocalAppState().events ?? [])
    .find((event) => event.id === eid)?.supabaseId;
  if (stableEventRowId) {
    return stableEventRowId;
  }

  return (await getSupabaseEventIdMap()).get(eid) ?? null;
};

function commitAuthoritativeTimelogSnapshot(timelogs: Timelog[]): Timelog[] {
  const reconciledTimelogs = preserveStableLocalTimelogIds(timelogs);
  updateLocalAppState((snapshot) => ({
    ...snapshot,
    timelogs: reconciledTimelogs,
  }));
  syncTimelogQueryData(reconciledTimelogs);
  return reconciledTimelogs;
}

const findTimelogForMutation = (
  localId: number,
  preferredSupabaseId?: string,
): Timelog | undefined => {
  const timelogs = getLocalAppState().timelogs ?? [];
  return preferredSupabaseId
    ? timelogs.find((timelog) => timelog.supabaseId === preferredSupabaseId)
    : timelogs.find((timelog) => timelog.id === localId);
};

const findTimelogForIdentity = (
  localId: number,
  preferredSupabaseId?: string,
  identityHint?: Pick<Timelog, 'eventSupabaseId' | 'contractorProfileId'>,
): Timelog | undefined => {
  if (preferredSupabaseId) {
    return findTimelogForMutation(localId, preferredSupabaseId);
  }

  const timelogs = getLocalAppState().timelogs ?? [];
  const localMatch = timelogs.find((timelog) => timelog.id === localId);
  const eventSupabaseId = identityHint?.eventSupabaseId;
  const contractorProfileId = identityHint?.contractorProfileId;
  if (!eventSupabaseId || !contractorProfileId) {
    return localMatch;
  }

  if (
    localMatch?.eventSupabaseId === eventSupabaseId
    && localMatch.contractorProfileId === contractorProfileId
  ) {
    return localMatch;
  }

  return timelogs.find((timelog) => (
    timelog.eventSupabaseId === eventSupabaseId
    && timelog.contractorProfileId === contractorProfileId
  ));
};

export const reloadTimelogForEditor = async (reviewed: Timelog): Promise<Timelog> => {
  const epoch = timelogsHydrationEpoch;
  const lifecycleGeneration = getLifecycleSnapshotGeneration();
  const timelogGeneration = timelogSnapshotGeneration;
  await fetchTimelogsSnapshot();
  if (epoch !== timelogsHydrationEpoch) {
    throw new Error('Přístup k výkazům se změnil. Otevřete výkaz znovu.');
  }
  if (lifecycleGeneration !== getLifecycleSnapshotGeneration() || timelogGeneration !== timelogSnapshotGeneration) {
    throw new Error('Výkaz se během načítání změnil. Načtěte aktuální verzi znovu.');
  }
  const current = findTimelogForIdentity(reviewed.id, reviewed.supabaseId, reviewed);
  if (!current) throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
  return current;
};

const getTimelogMutationKeys = (localId: number, supabaseId?: string): string[] => [
  `local:${localId}`,
  ...(supabaseId ? [`timelog:${supabaseId}`] : []),
];

const resolvePersistedTimelog = async (
  localId: number,
  preferredSupabaseId?: string,
  identityHint?: Pick<Timelog, 'eventSupabaseId' | 'contractorProfileId'>,
  assertCurrent: () => void = () => undefined,
): Promise<Timelog> => {
  let timelog = findTimelogForIdentity(localId, preferredSupabaseId, identityHint);
  if (timelog?.supabaseId && timelog.updatedAt && timelog.eventSupabaseId) {
    return timelog;
  }

  try {
    assertCurrent();
    const authoritative = await loadTimelogsSnapshot();
    assertCurrent();
    commitAuthoritativeTimelogSnapshot(authoritative);
  } catch (error) {
    console.error('Unable to refresh timelog identity before mutation', error);
    throw new Error('Výkaz se nepodařilo načíst. Obnovte data a zkuste to znovu.');
  }

  timelog = findTimelogForIdentity(localId, preferredSupabaseId, identityHint ?? timelog);
  if (!timelog?.supabaseId || !timelog.updatedAt) {
    throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
  }

  return timelog;
};

const persistSupabaseTimelogStatus = async (
  localTimelogIds: number[],
  nextStatus: TimelogStatus,
  options: TimelogActionOptions = {},
  requireLegacy = false,
): Promise<Timelog[] | null> => {
  if (appDataSource !== 'supabase' || !supabase || !isSupabaseConfigured) {
    return null;
  }

  const initialTargets = localTimelogIds.map((localId) => ({
    localId,
    timelog: findTimelogForMutation(localId),
  }));
  const keys = initialTargets.flatMap(({ localId, timelog }) => (
    getTimelogMutationKeys(localId, timelog?.supabaseId)
  ));

  return runTimelogMutation(keys, async (assertCurrent) => {
    const missingIdentity = initialTargets.find(({ timelog }) => (
      !timelog?.supabaseId || !timelog.updatedAt || !timelog.eventSupabaseId
    ));
    if (missingIdentity) {
      await resolvePersistedTimelog(
        missingIdentity.localId,
        missingIdentity.timelog?.supabaseId,
        missingIdentity.timelog,
        assertCurrent,
      );
    }

    const targets = initialTargets.map(({ localId, timelog: initialTimelog }) => {
      const timelog = findTimelogForIdentity(
        localId,
        initialTimelog?.supabaseId,
        initialTimelog,
      );
      if (!timelog?.supabaseId || !timelog.updatedAt) {
        throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
      }
      assertCompleteForStatus(timelog, nextStatus);
      return { localId, timelog };
    });
    const expectedStatuses = new Set(targets.map(({ timelog }) => timelog.status));
    if (expectedStatuses.size !== 1) {
      throw new Error('Vybrané výkazy nejsou ve stejném stavu. Obnovte data a zkuste to znovu.');
    }
    const expectedStatus = targets[0]?.timelog.status;
    if (!expectedStatus) {
      return [];
    }

    const guardedTargets = targets.map(({ timelog }) => timelog).filter((timelog) => requireLegacy || !(
      ['approved', 'invoiced'].includes(timelog.status) && ['approved', 'invoiced', 'paid'].includes(nextStatus)
    ));
    if (guardedTargets.length) await assertLegacyTimelogWrite(guardedTargets);
    assertCurrent();
    assertReviewedSelection(localTimelogIds, options.expectedReviewKeys, targets.map(target => target.timelog));
    const results = await transitionTimelogStatusesAtomicRpc({
      targets: targets
        .map(({ timelog }) => ({
          id: timelog.supabaseId as string,
          expectedUpdatedAt: timelog.updatedAt as string,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      expectedStatus,
      nextStatus,
      ...(nextStatus === 'rejected' && options.note ? { returnReason: options.note.trim() } : {}),
    });
    assertCurrent();
    const resultsById = new Map(results.map((result) => [result.id, result]));
    if (resultsById.size !== targets.length) {
      throw new Error('Operaci s výkazy se nepodařilo dokončit.');
    }

    const persistedTargets = targets.map(({ localId, timelog }) => {
      const result = resultsById.get(timelog.supabaseId as string);
      if (!result) {
        throw new Error('Operaci s výkazy se nepodařilo dokončit.');
      }
      return {
        localId,
        rowId: result.id,
        status: result.status,
        returnedByRole: returnRoleAfterTransition(timelog, result.status),
        updatedAt: result.updated_at,
      };
    });

    const updatedTimelogs: Timelog[] = [];
    updateLocalAppState((snapshot) => ({
      ...snapshot,
      timelogs: (snapshot.timelogs ?? []).map((timelog) => {
        const persistedTarget = persistedTargets.find((target) => (
          target.rowId === timelog.supabaseId
          || (!timelog.supabaseId && target.localId === timelog.id)
        ));
        if (!persistedTarget) return timelog;

        const updatedTimelog = {
          ...timelog,
          status: persistedTarget.status,
          returnedByRole: persistedTarget.returnedByRole,
          ...(persistedTarget.status === 'rejected' ? { reviewNote: options.note?.trim(), crewDisputedAt: null, crewConfirmationSnapshot: returnedTimelogSnapshot(timelog.crewConfirmationSnapshot) } : {}),
          updatedAt: persistedTarget.updatedAt,
        };
        updatedTimelogs.push(updatedTimelog);
        return updatedTimelog;
      }),
    }));

    if (updatedTimelogs.length !== new Set(localTimelogIds).size) {
      throw new Error('Výkaz nebyl nalezen.');
    }

    invalidateTimelogQueries();
    return updatedTimelogs;
  }, options.assertCurrent);
};

export const getTimelogs = (search = ''): Timelog[] => {
  ensureSupabaseTimelogsLoaded();
  const snapshot = getLocalAppState();
  const query = search.trim().toLowerCase();
  const safeTimelogs = snapshot.timelogs ?? [];
  const safeContractors = snapshot.contractors ?? [];
  const safeEvents = snapshot.events ?? [];

  if (!query) return safeTimelogs;

  return safeTimelogs.filter((timelog) => (
    matchesSearch(timelog, query, safeContractors, safeEvents)
  ));
};

export const getTimelogById = (id: number | null): Timelog | null => {
  ensureSupabaseTimelogsLoaded();
  if (id == null) return null;
  return (getLocalAppState().timelogs ?? []).find((timelog) => timelog.id === id) ?? null;
};

export const getTimelogDependencies = (): { contractors: Contractor[]; events: Event[] } => {
  ensureSupabaseTimelogsLoaded();
  const snapshot = getLocalAppState();
  return {
    contractors: snapshot.contractors ?? [],
    events: snapshot.events ?? [],
  };
};

const TARGETED_BATCH_MESSAGE = 'Vybrané výkazy nelze schválit společně.';
const TARGETED_APPROVER_MESSAGE = 'Akce nemá nastaveného schvalovatele hodin.';
const TARGETED_ASSIGNEE_MESSAGE = 'Tento výkaz čeká na jiného schvalovatele.';
const TARGETED_AMBIGUOUS_MESSAGE = 'Schválení výkazu není jednoznačné.';
const TARGETED_PROFILE_MESSAGE = 'Nepodařilo se ověřit profil přihlášeného uživatele.';
const RETURN_NOTE_MESSAGE = 'Pro vrácení výkazu doplňte poznámku.';

const uniqueTimelogIds = (ids: number[]): number[] => {
  if (new Set(ids).size !== ids.length) {
    throw new Error(TARGETED_BATCH_MESSAGE);
  }
  return ids;
};

const getRequestedTimelogs = (ids: number[]): Timelog[] => {
  uniqueTimelogIds(ids);
  const timelogs = getLocalAppState().timelogs ?? [];
  return ids.map((id) => {
    const timelog = timelogs.find((item) => item.id === id);
    if (!timelog) throw new Error('Výkaz nebyl nalezen.');
    return timelog;
  });
};

const assertReviewedSelection = (
  ids: number[],
  expectedKeys: readonly string[] | undefined,
  prepared?: Timelog[],
) => {
  if (!expectedKeys) return;
  const snapshot = getLocalAppState().timelogs ?? [];
  const changed = ids.length !== expectedKeys.length || ids.some((id, index) => {
    const matches = snapshot.filter(report => report.id === id);
    if (matches.length !== 1) return true;
    const current = matches[0];
    return (appDataSource === 'supabase' && (!current.supabaseId || !current.updatedAt))
      || getTimelogReviewKey(current) !== expectedKeys[index]
      || (prepared && getTimelogReviewKey(prepared[index]) !== expectedKeys[index]);
  });
  if (changed) throw new Error('Výběr výkazů se změnil. Otevřete výkaz znovu.');
};

const getConfiguredEventApprover = (timelog: Timelog): string => {
  const events = getLocalAppState().events ?? [];
  const event = timelog.eventSupabaseId
    ? events.find((item) => item.supabaseId === timelog.eventSupabaseId)
    : events.find((item) => item.id === timelog.eid);
  const approverProfileId = (event?.contactApprovesHours ?? true)
    ? event?.contactProfileId
    : event?.timelogApproverProfileId;
  if (!approverProfileId) throw new Error(TARGETED_APPROVER_MESSAGE);
  return approverProfileId;
};

const assertApprovalActionShape = (
  timelogs: Timelog[],
  action: TimelogAction,
  options: TimelogActionOptions,
): 'handoff' | 'resolve-approved' | 'resolve-returned' | 'transition' => {
  if ((action === 'ch' || action === 'coo') && timelogs.some(t => t.crewDisputedAt)) {
    throw new Error('Crew s úpravou nesouhlasí. Nejdřív vyřešte připomínku.');
  }
  if (action === 'ch') {
    timelogs.forEach((timelog) => assertCompleteForStatus(timelog, 'pending_coo'));
    if (timelogs.some((timelog) => timelog.status !== 'pending_ch')) {
      throw new Error(TARGETED_BATCH_MESSAGE);
    }
    timelogs.forEach(getConfiguredEventApprover);
    return 'handoff';
  }

  if (action === 'coo') {
    timelogs.forEach((timelog) => assertCompleteForStatus(timelog, 'approved'));
    if (timelogs.some((timelog) => timelog.status !== 'pending_coo')) {
      throw new Error(TARGETED_BATCH_MESSAGE);
    }
    return 'resolve-approved';
  }

  if (action === 'rej') {
    const pendingCooCount = timelogs.filter((timelog) => timelog.status === 'pending_coo').length;
    if (pendingCooCount > 0 && pendingCooCount !== timelogs.length) {
      throw new Error(TARGETED_BATCH_MESSAGE);
    }
    if (pendingCooCount === timelogs.length) {
      if (!options.note?.trim()) throw new Error(RETURN_NOTE_MESSAGE);
      return 'resolve-returned';
    }
  }

  return 'transition';
};

type AuthenticatedProfileClient = {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string } | null };
      error: { message: string } | null;
    }>;
  };
  from: (table: 'profiles') => {
    select: (columns: 'id') => {
      eq: (column: 'user_id', userId: string) => {
        maybeSingle: () => Promise<{
          data: { id: string } | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
};

const getAuthenticatedSupabaseProfileId = async (assertCurrent: () => void = () => undefined): Promise<string> => {
  if (!supabase) throw new Error(TARGETED_PROFILE_MESSAGE);
  assertCurrent();
  const client = supabase as unknown as AuthenticatedProfileClient;
  const userResult = await client.auth.getUser();
  assertCurrent();
  if (userResult.error || !userResult.data.user) {
    throw new Error(TARGETED_PROFILE_MESSAGE);
  }
  const profileResult = await client
    .from('profiles')
    .select('id')
    .eq('user_id', userResult.data.user.id)
    .maybeSingle();
  assertCurrent();
  if (profileResult.error || !profileResult.data?.id) {
    throw new Error(TARGETED_PROFILE_MESSAGE);
  }
  return profileResult.data.id;
};

const getResolutionApprovalTokens = (
  timelog: Timelog,
  currentProfileId: string,
): { approvalId: string | null; approvalUpdatedAt: string | null } => {
  const approvals = timelog.approvals ?? [];
  if (approvals.length === 0) {
    return { approvalId: null, approvalUpdatedAt: null };
  }

  const activeApproval = getActiveTimelogApproval(timelog);
  if (!activeApproval || activeApproval.status !== 'pending') {
    throw new Error(TARGETED_AMBIGUOUS_MESSAGE);
  }
  if (activeApproval.approverProfileId !== currentProfileId) {
    throw new Error(TARGETED_ASSIGNEE_MESSAGE);
  }
  return {
    approvalId: activeApproval.id,
    approvalUpdatedAt: activeApproval.updatedAt,
  };
};

const createApprovalUuid = (): string => {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('Pro schválení výkazu se nepodařilo vytvořit bezpečný identifikátor.');
  }
  return globalThis.crypto.randomUUID();
};

const reloadApprovalMutationResults = async (
  stableIds: string[],
  assertCurrent: () => void,
): Promise<Timelog[]> => {
  assertCurrent();
  const authoritative = await loadTimelogsSnapshot();
  assertCurrent();
  const reconciledTimelogs = commitAuthoritativeTimelogSnapshot(authoritative);
  return stableIds.map((stableId) => {
    const timelog = reconciledTimelogs.find((item) => item.supabaseId === stableId);
    if (!timelog) throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
    return timelog;
  });
};

const persistSupabaseApprovalAction = async (
  ids: number[],
  mode: 'handoff' | 'resolve-approved' | 'resolve-returned',
  options: TimelogActionOptions,
): Promise<Timelog[]> => {
  const initialTargets = getRequestedTimelogs(ids).map((timelog) => ({
    localId: timelog.id,
    supabaseId: timelog.supabaseId,
    identityHint: timelog,
  }));
  const keys = initialTargets.flatMap(({ localId, supabaseId }) => (
    getTimelogMutationKeys(localId, supabaseId)
  ));

  return runTimelogMutation(keys, async (assertCurrent) => {
    const missingIdentity = initialTargets.find(({ supabaseId, identityHint }) => (
      !supabaseId || !identityHint.updatedAt || !identityHint.eventSupabaseId
    ));
    if (missingIdentity) {
      await resolvePersistedTimelog(
        missingIdentity.localId,
        missingIdentity.supabaseId,
        missingIdentity.identityHint,
        assertCurrent,
      );
    }

    const targets = initialTargets.map(({ localId, supabaseId, identityHint }) => {
      const timelog = findTimelogForIdentity(localId, supabaseId, identityHint);
      if (!timelog?.supabaseId || !timelog.updatedAt) {
        throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
      }
      return timelog;
    });
    assertApprovalActionShape(
      targets,
      mode === 'handoff' ? 'ch' : mode === 'resolve-approved' ? 'coo' : 'rej',
      options,
    );
    await assertLegacyTimelogWrite(targets);
    assertCurrent();
    const authenticatedProfileId = await getAuthenticatedSupabaseProfileId(assertCurrent);
    assertCurrent();

    assertReviewedSelection(ids, options.expectedReviewKeys, targets);
    if (mode === 'handoff') {
      const rpcTargets = targets.map((timelog) => ({
        id: timelog.supabaseId as string,
        expectedUpdatedAt: timelog.updatedAt as string,
        approvalId: createApprovalUuid(),
        approvalRoundId: createApprovalUuid(),
      }));
      await handoffTimelogsForApprovalAtomicRpc(rpcTargets);
    } else {
      const rpcTargets = targets.map((timelog) => ({
        id: timelog.supabaseId as string,
        expectedUpdatedAt: timelog.updatedAt as string,
        ...getResolutionApprovalTokens(timelog, authenticatedProfileId),
      }));
      await resolveTimelogApprovalsAtomicRpc({
        targets: rpcTargets,
        resolution: mode === 'resolve-approved' ? 'approved' : 'returned',
        note: mode === 'resolve-returned' ? options.note?.trim() ?? '' : '',
      });
    }

    assertCurrent();
    return reloadApprovalMutationResults(targets.map((timelog) => timelog.supabaseId as string), assertCurrent);
  }, options.assertCurrent);
};

const getLocalActor = (profileId: string | undefined): Contractor => {
  if (!profileId) throw new Error(TARGETED_PROFILE_MESSAGE);
  const actor = (getLocalAppState().contractors ?? []).find((contractor) => (
    contractor.profileId === profileId
  ));
  if (!actor?.profileId || !actor.userId) throw new Error(TARGETED_PROFILE_MESSAGE);
  return actor;
};

const updateLocalApprovalAction = async (
  ids: number[],
  mode: 'handoff' | 'resolve-approved' | 'resolve-returned',
  options: TimelogActionOptions,
): Promise<Timelog[]> => runTimelogMutation(ids.map((id) => `local:${id}`), async (assertCurrent) => {
  const targets = getRequestedTimelogs(ids);
  await assertLegacyTimelogWrite(targets);
  assertCurrent();
  assertReviewedSelection(ids, options.expectedReviewKeys, targets);
  assertApprovalActionShape(
    targets,
    mode === 'handoff' ? 'ch' : mode === 'resolve-approved' ? 'coo' : 'rej',
    options,
  );
  const actor = getLocalActor(options.currentProfileId);
  const now = new Date().toISOString();

  const validated = targets.map((timelog) => {
    if (mode !== 'handoff') {
      return {
        timelog,
        approvalTokens: getResolutionApprovalTokens(timelog, actor.profileId as string),
      };
    }

    const approverProfileId = getConfiguredEventApprover(timelog);
    const approver = (getLocalAppState().contractors ?? []).find((contractor) => (
      contractor.profileId === approverProfileId
    ));
    if (!approver?.profileId || !approver.userId) {
      throw new Error(TARGETED_APPROVER_MESSAGE);
    }
    if (approver.profileId === actor.profileId || approver.profileId === timelog.contractorProfileId) {
      throw new Error('Schvalovatel hodin musí být jiná osoba než CH a člen crew.');
    }
    const activeApprovals = (timelog.approvals ?? []).filter((approval) => approval.supersededAt === null);
    if (activeApprovals.length > 1 || activeApprovals[0]?.status === 'pending') {
      throw new Error(TARGETED_AMBIGUOUS_MESSAGE);
    }
    return { timelog, approver };
  });

  const handoffIds = mode === 'handoff'
    ? validated.map(() => ({ approvalId: createApprovalUuid(), approvalRoundId: createApprovalUuid() }))
    : [];
  const updatedById = new Map<number, Timelog>();
  validated.forEach((target, index) => {
    const { timelog } = target;
    if (mode === 'handoff' && 'approver' in target) {
      const generated = handoffIds[index];
      const historicalApprovals = (timelog.approvals ?? []).map((approval) => (
        approval.supersededAt === null ? { ...approval, supersededAt: now, updatedAt: now } : approval
      ));
      const approval = {
        id: generated.approvalId,
        approvalRoundId: generated.approvalRoundId,
        timelogId: timelog.supabaseId ?? `local-timelog-${timelog.id}`,
        approverProfileId: target.approver.profileId as string,
        approverUserId: target.approver.userId as string,
        status: 'pending' as const,
        requestedByProfileId: actor.profileId as string,
        requestedByUserId: actor.userId as string,
        requestedAt: now,
        resolvedAt: null,
        supersededAt: null,
        note: '',
        updatedAt: now,
      };
      updatedById.set(timelog.id, {
        ...timelog,
        status: 'pending_coo',
        updatedAt: now,
        approvals: [...historicalApprovals, approval],
      });
      return;
    }

    const approvalId = 'approvalTokens' in target ? target.approvalTokens.approvalId : null;
    const isApproved = mode === 'resolve-approved';
    const note = isApproved ? '' : options.note?.trim() ?? '';
    updatedById.set(timelog.id, {
      ...timelog,
      status: isApproved ? 'approved' : 'rejected',
      returnedByRole: isApproved ? null : 'coo',
      approvedAt: isApproved ? now : undefined,
      reviewNote: isApproved ? undefined : note,
      crewConfirmationSnapshot: isApproved ? timelog.crewConfirmationSnapshot : returnedTimelogSnapshot(timelog.crewConfirmationSnapshot),
      crewDisputedAt: null,
      updatedAt: now,
      approvals: (timelog.approvals ?? []).map((approval) => (
        approval.id === approvalId
          ? {
              ...approval,
              status: isApproved ? 'approved' : 'returned',
              note,
              resolvedAt: now,
              updatedAt: now,
            }
          : approval
      )),
    });
  });

  updateLocalAppState((snapshot) => ({
    ...snapshot,
    timelogs: (snapshot.timelogs ?? []).map((timelog) => updatedById.get(timelog.id) ?? timelog),
  }));
  invalidateTimelogQueries();
  return ids.map((id) => updatedById.get(id) as Timelog);
}, options.assertCurrent);

const updateTimelogStatusesTo = async (
  ids: number[],
  nextStatus: TimelogStatus,
  options: TimelogActionOptions = {},
  requireLegacy = false,
): Promise<Timelog[]> => {
  if (ids.length === 0) return [];

  const initialTimelogs = getLocalAppState().timelogs ?? [];
  ids.forEach((id) => {
    const timelog = initialTimelogs.find((item) => item.id === id);
    if (timelog) assertCompleteForStatus(timelog, nextStatus);
  });
  const persistedTimelogs = await persistSupabaseTimelogStatus(ids, nextStatus, options, requireLegacy);
  if (persistedTimelogs) {
    return persistedTimelogs;
  }

  return runTimelogMutation(ids.map((id) => `local:${id}`), async (assertCurrent) => {
    const targets = getRequestedTimelogs(ids);
    const guardedTargets = requireLegacy ? targets : targets.filter((timelog) => !(
      ['approved', 'invoiced'].includes(timelog.status) && ['approved', 'invoiced', 'paid'].includes(nextStatus)
    ));
    if (guardedTargets.length) await assertLegacyTimelogWrite(guardedTargets);
    assertCurrent();
    assertReviewedSelection(ids, options.expectedReviewKeys, targets);
    const currentTimelogs = getLocalAppState().timelogs ?? [];
    ids.forEach((id) => {
      const timelog = currentTimelogs.find((item) => item.id === id);
      if (!timelog) throw new Error('Výkaz nebyl nalezen.');
      assertCompleteForStatus(timelog, nextStatus);
    });
    const updatedTimelogs: Timelog[] = [];
    updateLocalAppState((snapshot) => ({
      ...snapshot,
      timelogs: (snapshot.timelogs ?? []).map((timelog) => {
        if (!ids.includes(timelog.id)) return timelog;
        const updatedTimelog = { ...timelog, status: nextStatus, returnedByRole: returnRoleAfterTransition(timelog, nextStatus) };
        if (nextStatus === 'rejected') {
          updatedTimelog.crewDisputedAt = null;
          updatedTimelog.reviewNote = options.note?.trim();
          updatedTimelog.crewConfirmationSnapshot = returnedTimelogSnapshot(timelog.crewConfirmationSnapshot);
        }
        if (nextStatus === 'pending_ch') updatedTimelog.submittedAt = new Date().toISOString();
        if (nextStatus === 'approved' && timelog.status === 'pending_coo') updatedTimelog.approvedAt = new Date().toISOString();
        updatedTimelogs.push(updatedTimelog);
        return updatedTimelog;
      }),
    }));

    if (updatedTimelogs.length !== new Set(ids).size) {
      throw new Error('Výkaz nebyl nalezen.');
    }

    invalidateTimelogQueries();
    return updatedTimelogs;
  }, options.assertCurrent);
};

export const updateTimelogStatuses = async (
  ids: number[],
  action: TimelogAction,
  options: TimelogActionOptions = {},
): Promise<Timelog[]> => {
  if (ids.length === 0) return [];
  options.assertCurrent?.();
  if (action === 'dispute' || (action === 'sub' && getRequestedTimelogs(ids).some(t => t.status === 'pending_crew_confirmation'))) {
    if (ids.length !== 1) throw new Error('Opravu potvrďte u jednotlivého výkazu.');
    const selected = getRequestedTimelogs(ids)[0];
    return runTimelogMutation(getTimelogMutationKeys(selected.id, selected.supabaseId), async assertCurrent => {
      const current = getRequestedTimelogs(ids)[0];
      await assertLegacyTimelogWrite([current]);
      assertCurrent();
      assertReviewedSelection(ids, options.expectedReviewKeys, [current]);
      if (current.status !== 'pending_crew_confirmation' || !options.currentProfileId
        || options.currentProfileId !== current.contractorProfileId) throw new Error('Tento výkaz čeká na potvrzení svého autora.');
      const reason = options.note?.trim() ?? '';
      if (action === 'dispute' && !reason) throw new Error('Napište důvod nesouhlasu.');
      if (appDataSource === 'supabase' && supabase && isSupabaseConfigured) {
        await reviewTimelogCorrectionRpc(current, action === 'dispute' ? 'dispute' : 'confirm', reason);
        return reloadApprovalMutationResults([current.supabaseId!], assertCurrent);
      }
      const updated: Timelog = { ...current,
        status: getActiveTimelogApproval(current)?.status === 'pending' ? 'pending_coo' : 'pending_ch',
        crewDisputedAt: action === 'dispute' ? new Date().toISOString() : null,
        crewConfirmationSnapshot: current.crewConfirmationSnapshot && {
          ...current.crewConfirmationSnapshot,
          ...(action === 'dispute' ? { reason: current.reviewNote ?? '', disputeReason: reason } : { confirmedAt: new Date().toISOString() }),
        },
        reviewNote: action === 'dispute' ? [current.reviewNote, 'Crew: ' + reason].filter(Boolean).join('\n') : current.reviewNote,
        updatedAt: new Date().toISOString(),
      };
      updateLocalAppState(snapshot => ({ ...snapshot, timelogs: snapshot.timelogs.map(t => t.id === updated.id ? updated : t) }));
      invalidateTimelogQueries();
      return [updated];
    }, options.assertCurrent);
  }
  if (options.handoffTargets) {
    if (action !== 'ch' || appDataSource !== 'supabase' || !supabase || !isSupabaseConfigured
      || !options.currentProfileId || options.handoffTargets.length !== ids.length || options.expectedReviewKeys?.length !== ids.length) {
      throw new Error(TARGETED_BATCH_MESSAGE);
    }
    const targets = structuredClone(options.handoffTargets);
    const stableIds = targets.map(target => target.id);
    if (new Set(stableIds).size !== ids.length || new Set(ids).size !== ids.length) throw new Error(TARGETED_BATCH_MESSAGE);
    const keys = [...options.expectedReviewKeys];
    return runTimelogMutation(stableIds.map(id => `timelog:${id}`), async assertCurrent => {
      const actor = await getAuthenticatedSupabaseProfileId(assertCurrent);
      if (actor !== options.currentProfileId) throw new Error(TARGETED_PROFILE_MESSAGE);
      const snapshot = getLocalAppState().timelogs;
      const reports = stableIds.map(id => {
        const matches = snapshot.filter(report => report.supabaseId === id);
        if (matches.length !== 1) throw new Error(TARGETED_BATCH_MESSAGE);
        return matches[0];
      });
      await assertLegacyTimelogWrite(reports);
      assertCurrent();
      // A lost response may leave the reviewed reports under new numeric IDs.
      // Only the identical approval IDs for the authenticated requester authorize replay.
      const replay = reports.every((report, index) => {
        const active = getActiveTimelogApproval(report);
        return active?.requestedByProfileId === actor
          && active.timelogId === targets[index].id && active.id === targets[index].approvalId
          && active.approvalRoundId === targets[index].approvalRoundId;
      });
      if (!replay) {
        assertReviewedSelection(ids, keys, reports);
        assertApprovalActionShape(reports, 'ch', options);
        if (reports.some((report, index) => report.updatedAt !== targets[index].expectedUpdatedAt)) throw new Error(TARGETED_BATCH_MESSAGE);
      }
      await handoffTimelogsForApprovalAtomicRpc(targets);
      assertCurrent();
      return reloadApprovalMutationResults(stableIds, assertCurrent);
    }, options.assertCurrent);
  }
  if (action === 'coo' && options.billingApproval && appDataSource === 'supabase' && supabase && isSupabaseConfigured) {
    // The reviewed quote and stable UUID targets own retries. A successful first
    // attempt may already have approved/reindexed the reports before its reply
    // reaches us; current local status is not replay authority.
    const command = structuredClone(options.billingApproval);
    return runTimelogMutation(command.targets.map((target) => `timelog:${target.id}`), async (assertCurrent) => {
      assertCurrent();
      await resolveTimelogApprovalsAtomicRpc({ targets: command.targets, resolution: 'approved', billingQuoteId: command.quoteId });
      assertCurrent();
      return reloadApprovalMutationResults(command.targets.map((target) => target.id), assertCurrent);
    }, options.assertCurrent);
  }
  if (options.expectedReviewKeys) {
    options = { ...options, expectedReviewKeys: [...options.expectedReviewKeys] };
    assertReviewedSelection(ids, options.expectedReviewKeys);
  }
  const mode = assertApprovalActionShape(getRequestedTimelogs(ids), action, options);
  if (mode === 'transition') {
    return updateTimelogStatusesTo(ids, statusMap[action], options, true);
  }
  if (appDataSource === 'supabase' && supabase && isSupabaseConfigured) {
    return persistSupabaseApprovalAction(ids, mode, options);
  }
  return updateLocalApprovalAction(ids, mode, options);
};

export const updateTimelogStatus = async (
  id: number,
  action: TimelogAction,
  options: TimelogActionOptions = {},
): Promise<Timelog> => {
  const [updatedTimelog] = await updateTimelogStatuses([id], action, options);
  if (!updatedTimelog) {
    throw new Error('Výkaz nebyl nalezen.');
  }
  return updatedTimelog;
};

export const approveAllTimelogsForEvent = async (
  eventId: number,
  options: TimelogActionOptions = {},
): Promise<Timelog[]> => {
  const safeTimelogs = getLocalAppState().timelogs ?? [];
  const currentProfileId = appDataSource === 'supabase' && supabase && isSupabaseConfigured
    ? await getAuthenticatedSupabaseProfileId()
    : getLocalActor(options.currentProfileId).profileId as string;
  const selectedTimelogs = safeTimelogs
    .filter((timelog) => (
      timelog.eid === eventId
      && isTimelogWaitingForProfile(timelog, currentProfileId)
    ));
  selectedTimelogs.forEach((timelog) => assertCompleteForStatus(timelog, 'approved'));
  const localTimelogIds = selectedTimelogs.map((timelog) => timelog.id);

  if (localTimelogIds.length === 0) {
    return [];
  }

  return updateTimelogStatuses(localTimelogIds, 'coo', options);
};

export const createTimelog = async (
  timelog: Omit<Timelog, 'id'>, options: { requireMissingAssignmentReport?: boolean } = {},
): Promise<Timelog> => {
  assertCompleteForStatus(timelog, timelog.status);
  const normalizedDays = sortTimelogDays(timelog.days);
  if (normalizedDays.length === 0) {
    throw new Error('Vykaz musi obsahovat alespon jeden den.');
  }

  if (!timelog.contractorProfileId) {
    throw new Error('Nepodarilo se dohledat UUID identitu clena crew.');
  }

  const persistsToSupabase = appDataSource === 'supabase' && Boolean(supabase) && isSupabaseConfigured;
  if (persistsToSupabase && !timelog.eventSupabaseId) {
    throw new Error('Nepodarilo se sparovat akci s databazovym zaznamem.');
  }
  const mutationKey = persistsToSupabase
    ? `create:${timelog.eventSupabaseId}:${timelog.contractorProfileId}`
    : 'local:create';

  return runTimelogMutation([mutationKey], async (assertCurrent) => {
    await assertLegacyTimelogWrite([timelog]);
    assertCurrent();
    const normalizedTimelog: Timelog = {
      ...timelog,
      ...(timelog.travel === undefined ? {} : { travel: parseTimelogTravel(timelog.travel, timelog.km) }),
      returnedByRole: null,
      id: Math.max(0, ...(getLocalAppState().timelogs ?? []).map((item) => item.id)) + 1,
      days: normalizedDays,
    };
    if (options.requireMissingAssignmentReport && !persistsToSupabase) {
      const current = getLocalAppState();
      if (current.timelogs.some(report => report.eid === timelog.eid && report.contractorProfileId === timelog.contractorProfileId)) {
        throw new Error('Výkaz již existuje. Načtěte evidenci znovu.');
      }
      if (!current.eventCrewAssignments.some(row => row.eventId === timelog.eid && row.contractorProfileId === timelog.contractorProfileId)) {
        throw new Error('Přiřazení ke směně se změnilo. Načtěte evidenci znovu.');
      }
    }
    let persistedTimelog = normalizedTimelog;

    if (persistsToSupabase && supabase) {
      const eventRowId = normalizedTimelog.eventSupabaseId;
      const contractorProfileId = normalizedTimelog.contractorProfileId;
      if (!eventRowId || !contractorProfileId) {
        throw new Error('Nepodarilo se sparovat vykaz s databazovym zaznamem.');
      }
    const currentEvent = (getLocalAppState().events ?? [])
      .find((event) => event.supabaseId === eventRowId);

      if (!currentEvent) {
        throw new Error('Nepodarilo se sparovat akci s databazovym zaznamem.');
      }

      const result = await saveTimelogAtomicRpc({
        timelogId: null,
        eventId: eventRowId,
        contractorId: contractorProfileId,
        expectedUpdatedAt: null,
        expectedStatus: null,
        km: normalizedTimelog.km,
        ...(normalizedTimelog.travel === undefined ? {} : { travel: normalizedTimelog.travel }),
        note: normalizedTimelog.note,
        status: normalizedTimelog.status,
        days: normalizedTimelog.days,
      });

      persistedTimelog = {
        ...normalizedTimelog,
        eid: currentEvent.id,
        supabaseId: result.id,
        eventSupabaseId: eventRowId,
        updatedAt: result.updated_at,
        status: result.status,
      };
    }

    assertCurrent();
    updateLocalAppState((snapshot) => {
      if (persistsToSupabase) {
        const reconciled = reconcilePersistedTimelog(
          snapshot.timelogs ?? [],
          snapshot.events ?? [],
          persistedTimelog,
        );
        persistedTimelog = reconciled.timelog;
        return {
          ...snapshot,
          timelogs: reconciled.timelogs,
        };
      }

      return {
        ...snapshot,
        timelogs: [...(snapshot.timelogs ?? []), persistedTimelog],
      };
    });

    invalidateTimelogQueries();
    return persistedTimelog;
  });
};

type ApprovedTimelogImport = Omit<Timelog, 'id'> & { id?: number };

export const importApprovedTimelog = async (
  imported: ApprovedTimelogImport,
): Promise<Timelog> => {
  assertTimelogComplete(imported);
  const normalizedDays = sortTimelogDays(imported.days);
  if (normalizedDays.length === 0) {
    throw new Error('Vykaz musi obsahovat alespon jeden den.');
  }
  if (!imported.eventSupabaseId || !imported.contractorProfileId) {
    throw new Error('Nepodarilo se sparovat vykaz s databazovym zaznamem.');
  }

  const initialSnapshot = getLocalAppState();
  const initialTimelog = imported.supabaseId
    ? (initialSnapshot.timelogs ?? []).find((timelog) => timelog.supabaseId === imported.supabaseId)
    : (initialSnapshot.timelogs ?? []).find((timelog) => (
      (imported.id !== undefined && timelog.id === imported.id)
      || (
        timelog.eventSupabaseId === imported.eventSupabaseId
        && timelog.contractorProfileId === imported.contractorProfileId
      )
    ));
  const normalizedImport: ApprovedTimelogImport = {
    ...imported,
    id: initialTimelog?.id ?? imported.id,
    eid: initialTimelog?.eid ?? imported.eid,
    days: normalizedDays,
    status: 'approved',
  };
  const persistsToSupabase = appDataSource === 'supabase' && Boolean(supabase) && isSupabaseConfigured;
  if (!persistsToSupabase) {
    if (initialTimelog) {
      return saveTimelog({
        ...initialTimelog,
        ...normalizedImport,
        id: initialTimelog.id,
      });
    }
    const { id: _unusedId, ...newTimelog } = normalizedImport;
    return createTimelog(newTimelog);
  }

  const mutationKeys = initialTimelog
    ? getTimelogMutationKeys(initialTimelog.id, initialTimelog.supabaseId)
    : [`create:${imported.eventSupabaseId}:${imported.contractorProfileId}`];

  return runTimelogMutation(mutationKeys, async (assertCurrent) => {
    let currentTimelog = initialTimelog
      ? findTimelogForIdentity(
        initialTimelog.id,
        initialTimelog.supabaseId,
        initialTimelog,
      )
      : (getLocalAppState().timelogs ?? []).find((timelog) => (
        timelog.eventSupabaseId === imported.eventSupabaseId
        && timelog.contractorProfileId === imported.contractorProfileId
      ));
    if (currentTimelog && (!currentTimelog.supabaseId || !currentTimelog.updatedAt || !currentTimelog.eventSupabaseId)) {
      currentTimelog = await resolvePersistedTimelog(
        currentTimelog.id,
        currentTimelog.supabaseId,
        currentTimelog,
        assertCurrent,
      );
    }

    await assertLegacyTimelogWrite([currentTimelog ?? { ...normalizedImport, id: undefined }]);
    assertCurrent();
    const result = await importApprovedTimelogAtomicRpc({
      timelogId: currentTimelog?.supabaseId ?? null,
      eventId: imported.eventSupabaseId,
      contractorId: imported.contractorProfileId,
      expectedUpdatedAt: currentTimelog?.updatedAt ?? null,
      expectedStatus: currentTimelog?.status ?? null,
      km: normalizedImport.km,
      note: normalizedImport.note,
      days: normalizedDays,
    });
    assertCurrent();
    const currentEvent = (getLocalAppState().events ?? [])
      .find((event) => event.supabaseId === imported.eventSupabaseId);
    let persistedTimelog: Timelog = {
      ...normalizedImport,
      id: currentTimelog?.id
        ?? normalizedImport.id
        ?? Math.max(0, ...(getLocalAppState().timelogs ?? []).map((timelog) => timelog.id)) + 1,
      eid: currentEvent?.id ?? currentTimelog?.eid ?? normalizedImport.eid,
      supabaseId: result.id,
      eventSupabaseId: imported.eventSupabaseId,
      contractorProfileId: imported.contractorProfileId,
      updatedAt: result.updated_at,
      status: result.status,
    };

    updateLocalAppState((snapshot) => {
      const reconciled = reconcilePersistedTimelog(
        snapshot.timelogs ?? [],
        snapshot.events ?? [],
        persistedTimelog,
        currentTimelog?.id ?? normalizedImport.id,
      );
      persistedTimelog = reconciled.timelog;
      return { ...snapshot, timelogs: reconciled.timelogs };
    });
    invalidateTimelogQueries();
    return persistedTimelog;
  });
};

const assertReviewedTimelogVersion = (reviewedUpdatedAt: string | undefined, current: Timelog) => {
  if (reviewedUpdatedAt && reviewedUpdatedAt !== current.updatedAt) {
    throw new Error('Výkaz se mezitím změnil. Načtěte aktuální verzi a zkontrolujte změny.');
  }
};

export const saveTimelog = async (updated: Timelog): Promise<Timelog> => {
  const hydrationEpoch = timelogsHydrationEpoch;
  const reviewedUpdatedAt = updated.updatedAt;
  // Submission must fail before the empty-draft deletion path or any identity refresh.
  assertCompleteForStatus(updated, updated.status);
  const persistsToSupabase = appDataSource === 'supabase' && Boolean(supabase) && isSupabaseConfigured;
  const findExistingTimelog = (timelogs: Timelog[]) => {
    if (updated.supabaseId) {
      return timelogs.find((timelog) => timelog.supabaseId === updated.supabaseId);
    }
    if (updated.eventSupabaseId && updated.contractorProfileId) {
      return timelogs.find((timelog) => (
        timelog.eventSupabaseId === updated.eventSupabaseId
        && timelog.contractorProfileId === updated.contractorProfileId
      ));
    }
    return timelogs.find((timelog) => timelog.id === updated.id);
  };

  let snapshot = getLocalAppState();
  let existingTimelog = findExistingTimelog(snapshot.timelogs ?? []);
  if (
    !existingTimelog
    && persistsToSupabase
    && updated.eventSupabaseId
    && updated.contractorProfileId
  ) {
    try {
      const authoritative = await loadTimelogsSnapshot();
      if (hydrationEpoch !== timelogsHydrationEpoch) throw new Error('Přístup k výkazům se změnil.');
      commitAuthoritativeTimelogSnapshot(authoritative);
    } catch (error) {
      console.error('Unable to refresh timelog identity before save', error);
      throw new Error('Výkaz se nepodařilo načíst. Obnovte data a zkuste to znovu.');
    }
    snapshot = getLocalAppState();
    existingTimelog = findExistingTimelog(snapshot.timelogs ?? []);
  }
  const snapshotEvent = existingTimelog
    ? (snapshot.events ?? []).find((event) => event.id === existingTimelog.eid)
    : undefined;
  const preferredEventSupabaseId = updated.eventSupabaseId
    ?? snapshotEvent?.supabaseId
    ?? existingTimelog?.eventSupabaseId;
  const canonicalEvent = preferredEventSupabaseId
    ? (snapshot.events ?? []).find((event) => event.supabaseId === preferredEventSupabaseId)
    : snapshotEvent;
  const normalizedTimelog = {
    ...updated,
    id: existingTimelog?.id ?? updated.id,
    eid: canonicalEvent?.id ?? existingTimelog?.eid ?? updated.eid,
    eventSupabaseId: preferredEventSupabaseId,
    days: sortTimelogDays(updated.days),
    ...(updated.travel === undefined ? {} : { travel: parseTimelogTravel(updated.travel, updated.km) }),
  };
  if (!existingTimelog) {
    const { id: _unsavedId, ...timelogToCreate } = normalizedTimelog;
    return createTimelog(timelogToCreate);
  }

  if (normalizedTimelog.days.length === 0) {
    if ((normalizedTimelog.travel ?? existingTimelog.travel)?.length) {
      throw new Error('Doplňte časový úsek nebo odstraňte cestovné z výkazu.');
    }
    if (existingTimelog.status !== 'draft' && existingTimelog.status !== 'rejected') throw new Error('Výkaz musí obsahovat alespoň jeden časový úsek.');
    await deleteTimelog(existingTimelog.id, reviewedUpdatedAt);
    return normalizedTimelog;
  }

  if (!normalizedTimelog.contractorProfileId) {
    throw new Error('Nepodarilo se dohledat UUID identitu clena crew.');
  }

  const mutationKeys = getTimelogMutationKeys(existingTimelog.id, existingTimelog.supabaseId);

  return runTimelogMutation(mutationKeys, async (assertCurrent) => {
    let currentTimelog = existingTimelog.supabaseId
      ? findTimelogForMutation(existingTimelog.id, existingTimelog.supabaseId)
      : findTimelogForMutation(existingTimelog.id);
    if (persistsToSupabase && (!currentTimelog?.supabaseId || !currentTimelog.updatedAt || !currentTimelog.eventSupabaseId)) {
      currentTimelog = await resolvePersistedTimelog(
        existingTimelog.id,
        updated.supabaseId ?? existingTimelog.supabaseId,
        existingTimelog,
        assertCurrent,
      );
    }
    if (!currentTimelog) {
      throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
    }
    assertReviewedTimelogVersion(reviewedUpdatedAt, currentTimelog);

    let persistedTimelog: Timelog = {
      ...normalizedTimelog,
      ...(normalizedTimelog.travel === undefined && currentTimelog.travel !== undefined ? { travel: currentTimelog.travel } : {}),
      returnedByRole: returnRoleAfterTransition(currentTimelog, normalizedTimelog.status),
      id: currentTimelog.id,
      eid: currentTimelog.eid,
      supabaseId: currentTimelog.supabaseId,
      eventSupabaseId: normalizedTimelog.eventSupabaseId ?? currentTimelog.eventSupabaseId,
      contractorProfileId: normalizedTimelog.contractorProfileId
        ?? currentTimelog.contractorProfileId,
    };
    await assertLegacyTimelogWrite([currentTimelog, persistedTimelog]);
    assertCurrent();

    const correcting = ['pending_ch', 'pending_coo'].includes(currentTimelog.status)
      && persistedTimelog.status === 'pending_crew_confirmation';
    const confirming = currentTimelog.status === 'pending_crew_confirmation'
      && ['pending_ch','pending_coo'].includes(persistedTimelog.status);
    if (correcting || confirming) {
      if (confirming && !sameTimelogTravel(currentTimelog.travel, persistedTimelog.travel)) {
        throw new Error('Změněné cestovné může Crew potvrdit nebo vrátit s důvodem.');
      }
      const reason = correcting ? persistedTimelog.reviewNote?.trim() ?? '' : '';
      if (correcting && !reason) throw new Error('Uveďte důvod úpravy pro crew.');
      assertTimelogComplete(persistedTimelog);
      if (persistsToSupabase) {
        await reviewTimelogCorrectionRpc(currentTimelog, correcting ? 'correct' : 'confirm', reason, persistedTimelog);
        const [result] = await reloadApprovalMutationResults([currentTimelog.supabaseId!], assertCurrent);
        return result;
      }
      if (correcting) {
        if (currentTimelog.status === 'pending_coo' && (!canonicalEvent?.allowApproverTimelogEdits || getActiveTimelogApproval(currentTimelog)?.status !== 'pending')) throw new Error('Úprava pro tuto akci není povolena.');
        const annotatedDays = (days: Timelog['days']) => days.filter(day => day.note).map(day => JSON.stringify([day.id ?? day.d, day.note])).sort();
        if (persistedTimelog.note !== currentTimelog.note
          || JSON.stringify(annotatedDays(currentTimelog.days)) !== JSON.stringify(annotatedDays(persistedTimelog.days))) {
          throw new Error('Původní poznámku crew nelze změnit.');
        }
        persistedTimelog.crewConfirmationSnapshot = recordTimelogCorrection(currentTimelog, persistedTimelog, new Date().toISOString(), reason);
      } else {
        if (currentTimelog.crewConfirmationSnapshot) {
          persistedTimelog.crewConfirmationSnapshot = { ...currentTimelog.crewConfirmationSnapshot, confirmedAt: new Date().toISOString() };
        }
        persistedTimelog.status = getActiveTimelogApproval(currentTimelog)?.status === 'pending' ? 'pending_coo' : 'pending_ch';
      }
      persistedTimelog.crewDisputedAt = null;
      persistedTimelog.updatedAt = new Date().toISOString();
    }

    if (persistsToSupabase) {
      const timelogRowId = currentTimelog.supabaseId;
      const expectedUpdatedAt = reviewedUpdatedAt ?? currentTimelog.updatedAt;
      const eventRowId = await getSupabaseEventRowId(persistedTimelog);
      assertCurrent();
      const contractorRowId = persistedTimelog.contractorProfileId;
      if (!timelogRowId || !expectedUpdatedAt || !contractorRowId || !eventRowId) {
        throw new Error('Nepodarilo se sparovat vykaz s databazovym zaznamem.');
      }

      const result = await saveTimelogAtomicRpc({
        timelogId: timelogRowId,
        eventId: eventRowId,
        contractorId: contractorRowId,
        expectedUpdatedAt,
        expectedStatus: currentTimelog.status,
        km: persistedTimelog.km,
        ...(normalizedTimelog.travel === undefined ? {} : { travel: persistedTimelog.travel }),
        note: persistedTimelog.note,
        status: persistedTimelog.status,
        days: persistedTimelog.days,
      });

      persistedTimelog = {
        ...persistedTimelog,
        eid: (getLocalAppState().events ?? [])
          .find((event) => event.supabaseId === eventRowId)?.id ?? persistedTimelog.eid,
        supabaseId: result.id,
        eventSupabaseId: eventRowId,
        updatedAt: result.updated_at,
        status: result.status,
      };
    }

    assertCurrent();
    updateLocalAppState((currentSnapshot) => {
      if (persistsToSupabase) {
        const reconciled = reconcilePersistedTimelog(
          currentSnapshot.timelogs ?? [],
          currentSnapshot.events ?? [],
          persistedTimelog,
          currentTimelog.id,
        );
        persistedTimelog = reconciled.timelog;
        return { ...currentSnapshot, timelogs: reconciled.timelogs };
      }

      return {
        ...currentSnapshot,
        timelogs: currentSnapshot.timelogs.map((timelog) => (
          timelog.id === currentTimelog.id ? persistedTimelog : timelog
        )),
      };
    });

    invalidateTimelogQueries();
    return persistedTimelog;
  });
};

export const deleteTimelog = async (id: number, reviewedUpdatedAt?: string): Promise<{ id: number }> => {
  const persistsToSupabase = appDataSource === 'supabase' && Boolean(supabase) && isSupabaseConfigured;
  const initialTimelog = findTimelogForMutation(id);
  if (!initialTimelog) {
    throw new Error('Výkaz nebyl nalezen.');
  }
  const mutationKeys = getTimelogMutationKeys(initialTimelog.id, initialTimelog.supabaseId);

  return runTimelogMutation(mutationKeys, async (assertCurrent) => {
    let currentTimelog = initialTimelog.supabaseId
      ? findTimelogForMutation(initialTimelog.id, initialTimelog.supabaseId)
      : findTimelogForMutation(initialTimelog.id);
    if (persistsToSupabase && (!currentTimelog?.supabaseId || !currentTimelog.updatedAt || !currentTimelog.eventSupabaseId)) {
      currentTimelog = await resolvePersistedTimelog(
        initialTimelog.id,
        initialTimelog.supabaseId,
        initialTimelog,
        assertCurrent,
      );
    }
    if (!currentTimelog) {
      throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
    }
    assertReviewedTimelogVersion(reviewedUpdatedAt, currentTimelog);

    await assertLegacyTimelogWrite([currentTimelog]);
    assertCurrent();

    if (persistsToSupabase) {
      if (!currentTimelog.supabaseId || !currentTimelog.updatedAt) {
        throw new Error('Výkaz už neexistuje nebo k němu nemáte přístup.');
      }
      await deleteTimelogAtomicRpc({
        id: currentTimelog.supabaseId,
        expectedUpdatedAt: reviewedUpdatedAt ?? currentTimelog.updatedAt,
        expectedStatus: currentTimelog.status,
      });
    }

    assertCurrent();
    updateLocalAppState((snapshot) => ({
      ...snapshot,
      timelogs: snapshot.timelogs.filter((timelog) => (
        currentTimelog.supabaseId
          ? timelog.supabaseId !== currentTimelog.supabaseId
          : timelog.id !== currentTimelog.id
      )),
    }));
    invalidateTimelogQueries();
    return { id: currentTimelog.id };
  });
};

export const markApprovedTimelogsAsInvoiced = async (): Promise<Timelog[]> => {
  const localTimelogIds = (getLocalAppState().timelogs ?? [])
    .filter((timelog) => timelog.status === 'approved')
    .map((timelog) => timelog.id);
  return updateTimelogStatusesTo(localTimelogIds, 'invoiced');
};

export const markTimelogsAsInvoiced = async (timelogIds: number[]): Promise<Timelog[]> => {
  return updateTimelogStatusesTo(timelogIds, 'invoiced');
};

export const markTimelogsAsApproved = async (timelogIds: number[]): Promise<Timelog[]> => {
  return updateTimelogStatusesTo(timelogIds, 'approved');
};

export const markTimelogsAsPaidForInvoice = async (
  eventId: number,
  contractorProfileId: string,
): Promise<Timelog[]> => {
  const localTimelogIds = (getLocalAppState().timelogs ?? [])
    .filter((timelog) => timelog.eid === eventId && timelog.contractorProfileId === contractorProfileId && timelog.status === 'invoiced')
    .map((timelog) => timelog.id);

  return updateTimelogStatusesTo(localTimelogIds, 'paid');
};

export const markTimelogsAsPaid = async (timelogIds: number[]): Promise<Timelog[]> => {
  return updateTimelogStatusesTo(timelogIds, 'paid');
};

export const subscribeToTimelogChanges = (listener: () => void): (() => void) => {
  ensureSupabaseTimelogsLoaded();
  return subscribeToLocalAppState(() => listener());
};

export const resetSupabaseTimelogsHydration = () => {
  timelogsHydrationEpoch += 1;
  timelogsHydrationPromise = null;
  timelogsLoaded = false;
};
