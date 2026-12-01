import React, { useEffect, useMemo, useState } from 'react';
import type { Contractor, Event, Timelog } from '../../types';
import { useAppContext } from '../../context/useAppContext';
import { useTimelogsQuery } from '../timelogs/queries/useTimelogsQuery';
import { useEventsQuery } from '../events/queries/useEventsQuery';
import { useShiftWorkflows } from './useShiftWorkflows';
import { localShiftWorkflowId } from './shift-workflows.local';
import { selectShiftReviewTarget } from './shift-approval-groups';
import type { CrewTimelogListMode } from '../timelogs/components/CrewTimelogRow';
import { SharedApprovalCard } from './SharedApprovalCard';
import { readShiftRoundHistory, type ShiftRoundAction } from './shift-round-history';
import { compareShiftWorkflowTimestamps } from './shift-workflow-time';

import { canReviewEventReport } from '../timelogs/services/timelog-permissions';
import { getApprovalGroups, getApprovalInbox, localCanonicalReport } from './approval-inbox';

/** All list surfaces share membership, presentation and the same global editor. */
export function useSharedApprovals(timelogs: Timelog[], events: Event[], contractors: Contractor[]) {
  const workflows = useShiftWorkflows();
  const allTimelogs = useTimelogsQuery().data ?? timelogs;
  const allEvents = useEventsQuery().data ?? events;
  const { setEditingTimelog, role } = useAppContext();
  const local = workflows.scope.source === 'local';
  const canonical = useMemo(() => local ? allTimelogs.map(localCanonicalReport) : allTimelogs, [local, allTimelogs]);
  const canonicalEvents = useMemo(() => local ? allEvents.map((event) => ({ ...event,
    supabaseId: localShiftWorkflowId('event', event.id),
  })) : allEvents, [allEvents, local]);
  const people = useMemo(() => local ? contractors.map((person) => ({ ...person,
    profileId: person.profileId ? localShiftWorkflowId('profile', person.profileId) : person.profileId,
  })) : contractors, [contractors, local]);
  const snapshot = workflows.ready ? workflows.query.data : undefined;
  const reviewReady = Boolean(snapshot) && !workflows.query.isError;
  const allowedRounds = useMemo(() => {
    if (workflows.scope.role !== 'coo') return new Set(snapshot?.rounds.map(round => round.id));
    const byId = new Map(canonical.map(report => [report.supabaseId, report]));
    const byEvent = new Map(canonicalEvents.map(event => [event.supabaseId, event]));
    const profile = workflows.scope.profileId;
    const approvalProfile = local && profile ? localShiftWorkflowId('profile', profile) : profile;
    return new Set(snapshot?.rounds.filter(round => round.timelogIds.every(id => {
      const report = byId.get(id);
      return report && canReviewEventReport(report, byEvent.get(report.eventSupabaseId), profile, false, approvalProfile);
    })).map(round => round.id));
  }, [workflows.scope.role, workflows.scope.profileId, snapshot, canonical, canonicalEvents, local]);
  const historyKey = JSON.stringify([workflows.scopeKey, snapshot?.rounds.filter(round => allowedRounds.has(round.id)).map((round) => [round.id, round.updatedAt])]);
  const historyIds = JSON.stringify([...allowedRounds]);
  const [history, setHistory] = useState<{ key: string; actions: ShiftRoundAction[]; error?: string } | null>(null);
  useEffect(() => {
    if (!workflows.ready || !snapshot) return;
    const controller = new AbortController();
    let active = true;
    void readShiftRoundHistory(workflows.scope, JSON.parse(historyIds) as string[], controller.signal).then(
      (actions) => { if (active) setHistory({ key: historyKey, actions }); },
      () => { if (active) setHistory({ key: historyKey, actions: [], error: 'Historie schvalování není dostupná.' }); },
    );
    return () => { active = false; controller.abort(); };
  }, [historyKey, snapshot, workflows.ready, workflows.scope, historyIds]);

  const scope = local ? { ...workflows.scope, role } : workflows.scope;
  const groupsFor = (visible: Timelog[]) => {
    const groups = getApprovalGroups(visible, allTimelogs, snapshot?.rounds ?? [], scope);
    return { ...groups, rounds: groups.rounds.filter(group => allowedRounds.has(group.round.id)) };
  };
  const inboxFor = (visible: Timelog[]) => getApprovalInbox(visible, allTimelogs, reviewReady ? snapshot?.rounds : undefined, scope);
  const legacyOnly = (visible: Timelog[]) => snapshot ? groupsFor(visible).legacy : [];
  const cards = (visible: Timelog[], rounds = groupsFor(visible).rounds, eventAction?: (event: Event) => React.ReactNode,
    crewList?: { mode: CrewTimelogListMode; openReport: (report: Timelog) => void }) => <>
    {(!snapshot || workflows.query.isError) && <p role="status" className="mb-3 text-sm">{workflows.query.isError
      ? 'Společné výkazy se nepodařilo načíst. Obnovte data před rozhodnutím.'
      : 'Načítám společné výkazy…'}</p>}
    {rounds.map((group) => {
      const relatedRoundIds = new Set(snapshot?.rounds.filter((round) => allowedRounds.has(round.id) && round.contractorProfileId === group.round.contractorProfileId
        && compareShiftWorkflowTimestamps(round.updatedAt, group.round.updatedAt) <= 0 && (round.id === group.round.id
          || (group.round.workflowId !== null && round.workflowId === group.round.workflowId)
          || round.timelogIds.some((id) => group.round.timelogIds.includes(id))
          || round.eventIds.some((id) => group.round.eventIds.includes(id)))).map((round) => round.id));
      return <SharedApprovalCard key={group.round.id} group={group} contractors={people} crewListMode={crewList?.mode}
        events={canonicalEvents} eventAction={eventAction && (canonicalEvent => {
          const event = local ? allEvents.find(candidate => candidate.id === canonicalEvent.id) : canonicalEvent;
          return event && eventAction(event);
        })} canAct={reviewReady && group.canAct} canOpen={reviewReady} showPerson={role !== 'crew'}
        onOpen={(report) => {
          if (!reviewReady) return;
          (crewList?.openReport ?? setEditingTimelog)(local ? allTimelogs.find((item) => item.id === report.id) ?? report : report);
        }}
        history={history?.key === historyKey ? history.actions.filter((action) => relatedRoundIds.has(action.roundId)) : []} />;
    })}
    {snapshot && history?.key === historyKey && history.error && <p role="status" className="text-xs">{history.error}</p>}
  </>;
  const reviewSelection = (ids: number[]) => {
    if (!workflows.ready || !snapshot || workflows.query.isError) throw new Error('Společné výkazy se ještě nenačetly. Obnovte data a zkuste to znovu.');
    const selected = ids.map((id) => {
      const shown = timelogs.filter((report) => report.id === id);
      if (shown.length !== 1) throw new Error('Výběr výkazů se změnil. Obnovte data.');
      const identity = local ? localCanonicalReport(shown[0]) : shown[0];
      const matches = canonical.filter((report) => identity.supabaseId && report.supabaseId === identity.supabaseId
        && report.eventSupabaseId === identity.eventSupabaseId && report.contractorProfileId === identity.contractorProfileId);
      if (matches.length !== 1) throw new Error('Identita výkazu se změnila. Obnovte data.');
      return matches[0];
    });
    if (scope.role === 'coo' && snapshot.rounds.some(round => !allowedRounds.has(round.id)
      && selected.some(report => round.timelogIds.includes(report.supabaseId!)))) {
      throw new Error('Tento společný výkaz patří jinému schvalovateli.');
    }
    let target = selectShiftReviewTarget(selected.map((report) => report.id), canonical, snapshot);
    if (!target && selected.some((report, index) => report.id !== ids[index])) {
      if (selected.length !== 1) throw new Error('Výběr výkazů se změnil. Otevřete je jednotlivě.');
      target = selected[0];
    }
    if (!target) return false;
    setEditingTimelog(local ? allTimelogs.find((report) => report.id === target.id) ?? target : target);
    return true;
  };
  return { cards, scope, inboxFor, legacyOnly, reviewSelection, groupsFor, ready: reviewReady, identityKey: `${workflows.scopeKey}:${workflows.ready}` };
}
