import { useCallback, useLayoutEffect, useRef } from 'react';
import { listenForEdgeSwipe } from '../lib/edge-swipe-touch';
import { useIsMobile } from './use-mobile';

/** The uppermost approval screen handles the same back action as its header. */
export function useApprovalBackSwipe<T extends HTMLElement>(onBack: () => void, enabled = true) {
  const isMobile = useIsMobile();
  const back = useRef(onBack);
  useLayoutEffect(() => { back.current = onBack; }, [onBack]);
  const unlisten = useRef<(() => void) | undefined>(undefined);
  return useCallback((surface: T | null) => {
    unlisten.current?.();
    unlisten.current = undefined;
    if (!surface || !isMobile || !enabled) return;

    let origin: { x: number; y: number } | null = null;
    function track(x: number, y: number) {
      if (!origin) return;
      const dx = x - origin.x;
      const dy = Math.abs(y - origin.y);
      if (dx < -12 || (dy > 12 && dy >= dx) || dy > 64) origin = null;
    }
    unlisten.current = listenForEdgeSwipe(surface, {
      start(x, y, target) {
        if (x > 44 || (target instanceof Element && target.closest('input, textarea, select, [role="slider"], [contenteditable="true"]'))) return false;
        origin = { x, y };
        return true;
      },
      move: track,
      end(x, y) {
        track(x, y);
        if (origin && x - origin.x >= 64) back.current();
        origin = null;
      },
      cancel() { origin = null; },
    });
  }, [enabled, isMobile]);
}
