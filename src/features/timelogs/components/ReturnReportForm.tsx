import { useId, type ReactNode } from 'react';
import { DialogDescription, DialogTitle } from '../../../components/ui/dialog';
import './return-report.css';

export function ReturnReportForm({ title, description, label, value, onChange, onCancel, onSubmit, confirmLabel,
  busy, disabled, extra, feedback }: {
  title: string; description: string; label: string; value: string; onChange: (value: string) => void; onCancel: () => void;
  onSubmit: () => void; confirmLabel: string; busy: boolean; disabled?: boolean; extra?: ReactNode; feedback?: ReactNode;
}) {
  const id = useId();
  return <form className="report-return-form" onSubmit={event => { event.preventDefault(); if (!busy && !disabled) onSubmit(); }}>
    <DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription>
    <label htmlFor={id}>{label}</label>
    <textarea autoFocus id={id} rows={3} value={value} onChange={event => onChange(event.target.value)} disabled={busy} />
    {extra}{feedback}
    <footer><button type="button" disabled={busy} onClick={onCancel}>Zrušit</button><button type="submit" disabled={busy || disabled}>{confirmLabel}</button></footer>
  </form>;
}
