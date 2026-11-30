import { describe, expect, it } from 'vitest';
import type { Role, TimelogApproval, TimelogStatus } from '../../../types';
import { canEditTimelog, canReviewEventReport, canSeeTimelogNote, canSubmitTimelog } from './timelog-permissions';

const timelogWithStatus = (status: TimelogStatus) => ({ status });

describe('timelog permissions', () => {
  it.each([
    ['crew', 'draft', true],
    ['crew', 'rejected', true],
    ['crew', 'pending_crew_confirmation', true],
    ['crew', 'pending_ch', false],
    ['crewhead', 'draft', false],
    ['crewhead', 'pending_ch', true],
    ['crewhead', 'pending_coo', false],
    ['coo', 'draft', false],
    ['coo', 'pending_ch', false],
    ['coo', 'pending_coo', false],
  ] satisfies [Role, TimelogStatus, boolean][])('returns edit permission for %s and %s', (role, status, expected) => {
    expect(canEditTimelog(timelogWithStatus(status), role)).toBe(expected);
  });

  it('requires both an event grant and the live named approval for a COO correction', () => {
    const handoff = { status: 'pending', approverProfileId: 'assigned', supersededAt: null } as TimelogApproval;
    const report = { status: 'pending_coo' as const, approvals: [handoff] };
    const event = { contactApprovesHours: true, contactProfileId: 'assigned', allowApproverTimelogEdits: true };
    expect(canEditTimelog(report, 'coo', 'assigned', event)).toBe(true);
    expect(canEditTimelog(report, 'coo', 'other', event)).toBe(false);
    expect(canEditTimelog(report, 'coo', 'assigned', { ...event, contactProfileId: 'new-producer' })).toBe(false);
    expect(canEditTimelog(report, 'coo', 'assigned', { ...event, allowApproverTimelogEdits: false })).toBe(false);
    expect(canEditTimelog({ ...report, approvals: [] }, 'coo', 'assigned', event)).toBe(false);
    expect(canReviewEventReport({ ...report, approvals: [] }, undefined, 'other')).toBe(true);
    expect(canReviewEventReport({ status: 'approved' }, event, 'other')).toBe(false);
  });

  it('keeps timelog notes hidden from COO while visible to Crew and CrewHead', () => {
    expect(canSeeTimelogNote('crew')).toBe(true);
    expect(canSeeTimelogNote('crewhead')).toBe(true);
    expect(canSeeTimelogNote('coo')).toBe(false);
  });

  it.each([
    ['crew', 'draft', true],
    ['crew', 'rejected', true],
    ['crew', 'pending_crew_confirmation', true],
    ['crew', 'pending_ch', false],
    ['crewhead', 'draft', false],
    ['crewhead', 'rejected', false],
    ['coo', 'draft', false],
  ] satisfies [Role, TimelogStatus, boolean][])('returns submit permission for %s and %s', (role, status, expected) => {
    expect(canSubmitTimelog(timelogWithStatus(status), role)).toBe(expected);
  });
});
