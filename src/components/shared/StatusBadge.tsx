import React from 'react';
import { getTimelogStatusLabel } from '../../features/timelogs/services/timelog-status-labels';
import { TimelogStatus } from '../../types';

const StatusBadge = ({ status, label, isCrewOwner }: { status: string; label?: string; isCrewOwner?: boolean }) => {
  const neutral = 'border-[color:rgb(var(--nodu-text-rgb)/0.1)] bg-[color:rgb(var(--nodu-text-rgb)/0.06)] text-[color:var(--nodu-text-soft)]';
  const success = 'border-[color:var(--nodu-success-border)] bg-[color:var(--nodu-success-bg)] text-[color:var(--nodu-success-text)]';
  const info = 'border-[color:var(--nodu-info-border)] bg-[color:var(--nodu-info-bg)] text-[color:var(--nodu-info-text)]';
  const warning = 'border-[color:var(--nodu-warning-border)] bg-[color:var(--nodu-warning-bg)] text-[color:var(--nodu-warning-text)]';
  const decision = 'border-[color:rgb(var(--nodu-accent-rgb)/0.22)] bg-[color:rgb(var(--nodu-accent-rgb)/0.12)] text-[color:var(--nodu-accent)]';

  const pendingReview = 'border-transparent bg-[#F9E6B3] text-[#8A6322]';
  const approved = 'border-transparent bg-[#D7EEDC] text-[#2F7D4F]';
  const toneMap: Record<TimelogStatus, string> = {
    draft: 'border-transparent bg-[#F3F2F1] text-[#705E50]',
    pending_crew_confirmation: pendingReview,
    pending_ch: pendingReview,
    pending_coo: 'border-transparent bg-[#D8EEF4] text-[#357184]',
    approved,
    invoiced: approved,
    paid: approved,
    rejected: 'border-transparent bg-[#F2B39F] text-[#9A3E24]',
  };

  const otherStatusMap: Record<string, [string, string]> = {
    pending: [warning, 'Ve schvalování'],
    needs_review: [warning, 'Ke kontrole'],
    not_found: [neutral, 'Nenalezeno'],
    sent: [info, 'Odesláno'],
    submitted: [warning, 'Čeká na schválení'],
    attached: [info, 'Ve faktuře'],
    reimbursed: [success, 'Proplaceno'],
    upcoming: [info, 'Nadcházející'],
    full: [success, 'Obsazeno'],
    planning: [neutral, 'Plánování'],
    new: [info, 'Nový'],
    interview_scheduled: [warning, 'Pohovor'],
    decision: [decision, 'Rozhodnutí'],
    accepted: [success, 'Přijat'],
    instal: [info, 'Instal'],
    provoz: [success, 'Provoz'],
    deinstal: [warning, 'Deinstal'],
    past: [neutral, 'Uplynulé'],
  };

  const fallbackLabel = status in toneMap ? getTimelogStatusLabel(status as TimelogStatus, { isCrewOwner }) : status;
  const [cls, defaultLabel] = otherStatusMap[status] || [toneMap[status as TimelogStatus] || neutral, fallbackLabel];

  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {label || defaultLabel}
    </span>
  );
};

export default StatusBadge;
