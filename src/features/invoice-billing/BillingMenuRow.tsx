import { ChevronRight, FilePenLine, FileUp, Paperclip } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import styles from './BillingPresentation.module.css';

export function BillingMenuRow({ kind, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind: 'attach' | 'upload' | 'self';
}) {
  const Icon = { attach: Paperclip, upload: FileUp, self: FilePenLine }[kind];
  return <button type="button" className={styles.menuRow} {...props}>
    <Icon size={18} aria-hidden="true" /><span>{children}</span><ChevronRight size={17} aria-hidden="true" />
  </button>;
}
