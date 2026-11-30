import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useApprovalBackSwipe } from './useApprovalBackSwipe';

function Surface({ back, busy = false }: { back: () => void; busy?: boolean }) {
  const ref = useApprovalBackSwipe<HTMLDivElement>(back, !busy);
  return <div ref={ref} data-testid="event"><button>Výkaz</button>
    <div role="dialog"><span>Potvrzení</span></div>
  </div>;
}

function swipe(target: HTMLElement, start: number, end: number, drift = 0) {
  fireEvent.touchStart(target, { touches: [{ clientX: start, clientY: 150 }] });
  fireEvent.touchMove(target, { touches: [{ clientX: end, clientY: 150 + drift }] });
  fireEvent.touchEnd(target, { changedTouches: [{ clientX: end, clientY: 150 + drift }] });
}

it('returns exactly one approval level on a left-edge swipe, preserving scrolling, nested dialogs and pending decisions', () => {
  const back = vi.fn();
  const width = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
  try {
    const view = render(<Surface back={back} />);
    const row = screen.getByRole('button');
    swipe(row, 100, 230);
    swipe(row, 5, 130, 135);
    swipe(row, 5, 35);
    swipe(screen.getByText('Potvrzení'), 5, 160);
    expect(back).not.toHaveBeenCalled();
    swipe(row, 5, 160);
    expect(back).toHaveBeenCalledTimes(1);
    view.rerender(<Surface back={back} busy />);
    swipe(row, 5, 160);
    expect(back).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  }
});
