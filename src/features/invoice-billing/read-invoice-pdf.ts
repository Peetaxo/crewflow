import { readInvoicePdfFields } from './invoice-pdf-fields';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

const maxPages = 15;
const maxTextLength = 100_000;

export async function readInvoicePdf(file: File, signal: AbortSignal) {
  const { getDocument, GlobalWorkerOptions, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (signal.aborted) throw new DOMException('Reading cancelled', 'AbortError');
  const data = new Uint8Array(await file.arrayBuffer());
  if (signal.aborted) throw new DOMException('Reading cancelled', 'AbortError');
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({ data, useWasm: false, useWorkerFetch: false, stopAtErrors: true, verbosity: VerbosityLevel.ERRORS });
  let disposal: Promise<void> | undefined;
  const dispose = () => { disposal ??= task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', dispose, { once: true });

  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new Error('Invoice has too many pages for text extraction');
    const lines: string[] = [];
    let textLength = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if (signal.aborted) throw new DOMException('Reading cancelled', 'AbortError');
      const page = await pdf.getPage(pageNumber);
      const reader = page.streamTextContent().getReader();
      let line = '';
      let previous: { x: number; y: number; right: number } | null = null;
      const finishLine = () => {
        if (line.trim()) lines.push(line);
        line = '';
        previous = null;
      };
      try {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          for (const item of chunk.value.items) {
            if (!('str' in item)) continue;
            if (item.str) {
              const x = item.transform[4];
              const y = item.transform[5];
              const height = Math.abs(item.height) || Math.abs(item.transform[3]);
              if (previous && (Math.abs(previous.y - y) > Math.max(2, height * 0.25) || x < previous.x - 2)) finishLine();
              if (previous && x - previous.right > Math.max(0.5, height * 0.15)) line += ' ';
              textLength += item.str.length + 1;
              if (textLength > maxTextLength) throw new Error('Invoice text exceeds the extraction limit');
              line += item.str;
              previous = { x, y, right: x + item.width };
            }
            if (item.hasEOL) finishLine();
          }
        }
      } finally {
        // The document task closes its streams when it is destroyed.
        reader.releaseLock();
      }
      finishLine();
      lines.push('');
    }
    return readInvoicePdfFields(lines);
  } finally {
    signal.removeEventListener('abort', dispose);
    dispose();
  }
}
