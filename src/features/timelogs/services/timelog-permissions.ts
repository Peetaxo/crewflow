import type { Event, Role, Timelog } from '../../../types';

type TimelogPermissionTarget = Pick<Timelog, 'status' | 'approvals'>;

export const canCreateTimelog = (role: Role) => role === 'crew' || role === 'crewhead';

type ApproverEvent = Pick<Event, 'contactApprovesHours' | 'contactProfileId' | 'timelogApproverProfileId' | 'allowApproverTimelogEdits'>;

export function canReviewEventReport(report: TimelogPermissionTarget, event: ApproverEvent | null | undefined, profileId?: string | null, allowLegacy = true, approvalProfileId = profileId) {
  if (allowLegacy && report.status === 'pending_coo' && !report.approvals?.length) return true;
  if (!profileId) return false;
  const active = report.approvals?.filter(approval => approval.supersededAt === null);
  if (active?.length) return active.length === 1 && (active[0].approverProfileId === profileId || active[0].approverProfileId === approvalProfileId);
  const configured = event?.contactApprovesHours === false ? event.timelogApproverProfileId : event?.contactProfileId;
  return Boolean(configured) && (configured === profileId || configured === approvalProfileId);
}

export function correctionReviewStatus(report: TimelogPermissionTarget) {
  return report.approvals?.some(approval => approval.supersededAt === null && approval.status === 'pending') ? 'pending_coo' : 'pending_ch';
}

export const canEditTimelog = (timelog: TimelogPermissionTarget, role: Role, profileId?: string | null, event?: ApproverEvent | null) => {
  if (role === 'crew') {
    return timelog.status === 'draft'
      || timelog.status === 'rejected'
      || timelog.status === 'pending_crew_confirmation';
  }

  if (role === 'crewhead') {
    return timelog.status === 'pending_ch';
  }

  return role === 'coo' && timelog.status === 'pending_coo' && event?.allowApproverTimelogEdits === true
    && (event.contactApprovesHours !== false ? event.contactProfileId : event.timelogApproverProfileId) === profileId
    && canReviewEventReport(timelog, event, profileId) && Boolean(timelog.approvals?.some(a => a.supersededAt === null && a.status === 'pending'));
};

export const canOpenTimelogDetail = (timelog: TimelogPermissionTarget, role: Role) => (
  role === 'crew' || canEditTimelog(timelog, role)
);

export const canSubmitTimelog = (timelog: TimelogPermissionTarget, role: Role) => (
  role === 'crew'
  && (
    timelog.status === 'draft'
    || timelog.status === 'rejected'
    || timelog.status === 'pending_crew_confirmation'
  )
);

export const canSeeTimelogNote = (role: Role) => role !== 'coo';
