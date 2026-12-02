import { canReviewEventReport } from '../timelogs/services/timelog-permissions';
import { getLocalAppState } from '../../lib/app-data';
import type { Contractor, Event, EventCrewAssignment, Timelog } from '../../types';
import { getLifecycleSnapshotGeneration } from '../event-lifecycle-generation';
import { fetchEventsSnapshot } from '../events/services/events.service';
import { loadTimelogsSnapshot } from '../timelogs/services/timelogs.service';
import { canManageShiftWorkflows, canonicalUuid, ShiftWorkflowError, type ShiftWorkflowScope, type ShiftWorkflowSnapshot } from './shift-workflows.contract';
import { canonicalizeLocalShiftData, localShiftWorkflowId } from './shift-workflows.local';
import { readShiftWorkflowManagerAssignments } from './shift-workflows.management-loader';
import { resolveShiftWorkflowContext, type ShiftWorkflowContext } from './shift-workflows.model';

export interface ShiftEvidenceData {
  context: ShiftWorkflowContext; events: Event[]; contractor: Contractor; legacy: boolean; openedEventId?: string; legacyReport?: Timelog;
}

/** Read-only preparation. Missing canonical reports are never manufactured. */
export async function loadShiftEvidenceData(scope: ShiftWorkflowScope, opened: Timelog,
  readSnapshot: () => Promise<ShiftWorkflowSnapshot>, signal: AbortSignal, fromMyReports = false,
): Promise<ShiftEvidenceData> {
  const profileId = scope.source === 'local' && opened.contractorProfileId
    ? localShiftWorkflowId('profile', opened.contractorProfileId) : opened.contractorProfileId;
  const actorProfile = scope.source === 'local' && scope.profileId ? localShiftWorkflowId('profile', scope.profileId) : scope.profileId;
  const anchor = scope.source === 'local' ? localShiftWorkflowId('event', opened.eid) : opened.eventSupabaseId;
  const assertCurrent = () => {
    if (signal.aborted || (!canManageShiftWorkflows(scope.role) && (scope.role !== 'crew' || actorProfile !== profileId))) {
      throw new ShiftWorkflowError('denied', 'Přístup k evidenci se změnil.');
    }
  };
  assertCurrent();
  if (!canonicalUuid.safeParse(profileId).success || !canonicalUuid.safeParse(anchor).success) {
    throw new ShiftWorkflowError('invalid', 'Evidenci chybí jednoznačná identita. Obnovte data.');
  }
  const generation = getLifecycleSnapshotGeneration();
  const [snapshot, loadedEvents, loadedReports, managerAssignments] = await Promise.all([
    readSnapshot(), fetchEventsSnapshot(), loadTimelogsSnapshot(),
    scope.source === 'supabase' && canManageShiftWorkflows(scope.role)
      ? readShiftWorkflowManagerAssignments(scope, signal, profileId!) : Promise.resolve(null),
  ]);
  assertCurrent();
  if (generation !== getLifecycleSnapshotGeneration()) throw new ShiftWorkflowError('conflict', 'Data se během načítání změnila. Načtěte evidenci znovu.');
  const appState = getLocalAppState();
  const local = scope.source === 'local' ? canonicalizeLocalShiftData(appState) : null;
  const events = local?.events ?? loadedEvents;
  const timelogs = local?.timelogs ?? loadedReports;
  const contractor = appState.contractors.find((c) => (scope.source === 'local' && c.profileId ? localShiftWorkflowId('profile', c.profileId) : c.profileId) === profileId);
  if (!contractor) throw new ShiftWorkflowError('invalid', 'Člena crew se nepodařilo načíst.');
  const assignments: EventCrewAssignment[] = local?.eventCrewAssignments ?? (managerAssignments
    ? managerAssignments.map((a) => ({ eventId: events.find((e) => e.supabaseId === a.event_id)?.id ?? Number.NaN,
      eventSupabaseId: a.event_id, contractorProfileId: a.profile_id, name: '' }))
    : snapshot.assignedEventIds.map((eventId) => ({ eventId: events.find((e) => e.supabaseId === eventId)?.id ?? Number.NaN,
      eventSupabaseId: eventId, contractorProfileId: profileId!, name: '' })));
  let context = resolveShiftWorkflowContext({ anchorEventId: anchor!, contractorProfileId: profileId!,
    workflows: snapshot.workflows, rounds: snapshot.rounds, assignments, events, timelogs });
  if (!context && fromMyReports && scope.role === 'crew' &&
    !assignments.some(item => item.eventSupabaseId === anchor && item.contractorProfileId === profileId)) {
    const reportId = local ? localShiftWorkflowId('timelog', opened.id) : opened.supabaseId;
    const matches = reportId ? timelogs.filter(report => report.supabaseId === reportId) : [];
    const historical = matches[0];
    if (matches.length === 1 && historical.eventSupabaseId === anchor && historical.contractorProfileId === profileId
      && ['approved', 'invoiced', 'paid'].includes(historical.status)
      && events.filter(event => event.supabaseId === anchor).length === 1) {
      context = { workflowId: null, contractorProfileId: profileId!, anchorEventId: anchor!,
        eventIds: [anchor!], activeRound: null, timelogs: [historical] };
    }
  }
  if (!context) throw new ShiftWorkflowError('invalid', 'Části společné evidence nejsou jednoznačné nebo už nejsou dostupné. Obnovte data.');
  const legacy = context.workflowId === null && context.activeRound === null
    && context.timelogs.some((t) => ['pending_ch', 'pending_coo', 'pending_crew_confirmation'].includes(t.status))
    && !snapshot.rounds.some((r) => r.contractorProfileId === profileId && r.eventIds.includes(anchor!));
  let visibleContext = context;
  if (scope.role === 'coo') {
    const permitted = context.timelogs.filter(report =>
      canReviewEventReport(report, events.find(e => e.supabaseId === report.eventSupabaseId), scope.profileId, legacy, actorProfile));
    const eventIds = context.eventIds.filter(id => permitted.some(report => report.eventSupabaseId === id));
    if (!eventIds.includes(anchor!) || context.activeRound?.eventIds.some(id => !eventIds.includes(id))) {
      throw new ShiftWorkflowError('denied', 'Tento výkaz patří jinému schvalovateli.');
    }
    visibleContext = { ...context, anchorEventId: eventIds[0], eventIds, timelogs: permitted };
  }
  const legacyReport = legacy && opened.id < 0
    ? local ? appState.timelogs.find(report => report.id === context.timelogs[0].id) : context.timelogs[0]
    : undefined;
  return { legacyReport, context: visibleContext, openedEventId: anchor!, contractor: structuredClone(contractor),
    events: visibleContext.eventIds.map(id => events.find(event => event.supabaseId === id)!), legacy };
}
