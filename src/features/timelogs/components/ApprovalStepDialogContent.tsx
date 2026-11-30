import type { ComponentPropsWithoutRef } from 'react';
import { DialogContent } from '../../../components/ui/dialog';
import { useApprovalBackSwipe } from '../../../hooks/useApprovalBackSwipe';

export function ApprovalStepDialogContent({ onBack, busy = false, ...props }:
  ComponentPropsWithoutRef<typeof DialogContent> & { onBack: () => void; busy?: boolean }) {
  const ref = useApprovalBackSwipe<HTMLDivElement>(onBack, !busy);
  return <DialogContent ref={ref} data-approval-step closeLabel="Zavřít" {...props} />;
}
