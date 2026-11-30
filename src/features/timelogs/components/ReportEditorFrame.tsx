import { useLayoutEffect, useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft } from 'lucide-react';
import { ROLE_SHORT_LABELS } from '../../../constants';
import type { Role } from '../../../types';
import './timelog-review.css';
import './manager-correction-shell.css';

interface Props {
  title: string;
  titleId?: string;
  role: Role;
  backLabel: string;
  busy?: boolean;
  onBack: () => void;
  children: ReactNode;
  actions?: ReactNode;
}

export function ReportEditorFrame({ title, titleId, role, backLabel, busy, onBack, children, actions }: Props) {
  const navHeading = useRef<HTMLHeadingElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    navHeading.current?.focus({ preventScroll: true });
  }, [title]);

  return <>
    <header className="report-nav"><div>
      <button type="button" data-approval-back disabled={busy} onClick={onBack} aria-label={backLabel}>
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <Dialog.Title {...(titleId && { id: titleId })} ref={navHeading} tabIndex={-1}>{title}</Dialog.Title>
      <span>{ROLE_SHORT_LABELS[role]}</span>
    </div></header>
    <div ref={scrollArea} className="report-scroll"><div className="report-body correction-body">
      {children}
    </div></div>
    {actions && <footer className="report-actions"><div>{actions}</div></footer>}
  </>;
}
