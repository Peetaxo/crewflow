import { useEffect, useRef, useState } from 'react';
import type { InvoicePdfFields } from './invoice-pdf-fields';

type PdfRead = { status: 'idle' | 'reading' | 'manual' } | { status: 'ready'; fields: InvoicePdfFields };

export function useInvoicePdfRead(file: File | null, onRead: (file: File, fields: InvoicePdfFields) => void): PdfRead {
  const [result, setResult] = useState<{ file: File; read: PdfRead } | null>(null);
  const handleRead = useRef(onRead);
  useEffect(() => { handleRead.current = onRead; }, [onRead]);
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const { signal } = controller;
    const manual = () => setResult({ file, read: { status: 'manual' } });
    const timer = window.setTimeout(() => {
      manual();
      controller.abort();
    }, 10_000);
    void import('./read-invoice-pdf').then(({ readInvoicePdf }) => {
      if (!signal.aborted) return readInvoicePdf(file, signal);
    }).then((fields) => {
      if (!fields || signal.aborted) return;
      if (!fields.lines.some(Boolean)) {
        manual();
        return;
      }
      handleRead.current(file, fields);
      setResult({ file, read: { status: 'ready', fields } });
    }).catch(() => {
      if (!signal.aborted) manual();
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [file]);
  if (!file) return { status: 'idle' };
  return result?.file === file ? result.read : { status: 'reading' };
}
