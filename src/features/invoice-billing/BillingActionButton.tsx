import type { ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../../components/ui/button';
import styles from './BillingPresentation.module.css';

export function BillingActionButton({ target, className = '', ...props }: ComponentProps<typeof Button> & {
  target?: HTMLElement | null;
}) {
  const button = <Button {...props} className={`${styles.primaryAction} ${className}`} />;
  return target ? createPortal(button, target) : button;
}
