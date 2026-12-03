vi.mock('../../../lib/app-config', () => ({ appDataSource: 'local' }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Timelog } from '../../../types';

const { updateTimelogStatuses } = vi.hoisted(() => ({
  updateTimelogStatuses: vi.fn(),
}));

vi.mock('../services/timelogs.service', () => ({
  updateTimelogStatuses,
}));

import { useTimelogApprovalActions } from './useTimelogApprovalActions';

const pendingCooTimelog = (id: number): Timelog => ({
  id,
  eid: 1,
  contractorProfileId: `crew-${id}`,
  days: [{ d: '2026-09-20', f: '08:00', t: '16:00', type: 'provoz' }],
  km: 0,
  note: '',
  status: 'pending_coo',
});

const pendingChTimelog = (id: number): Timelog => ({
  ...pendingCooTimelog(id),
  status: 'pending_ch',
});

const Harness = ({
  timelogs,
  onSuccess,
  reviewSelection,
  profileId = 'profile-coo',
  identityKey,
  onActions,
}: {
  timelogs: Timelog[];
  onSuccess?: () => void;
  reviewSelection?: (ids: number[]) => boolean;
  profileId?: string;
  identityKey?: string;
  onActions?: (actions: ReturnType<typeof useTimelogApprovalActions>) => void;
}) => {
  const actions = useTimelogApprovalActions({
    currentProfileId: profileId,
    timelogs,
    onSuccess,
    reviewSelection,
    identityKey,
  });
  React.useLayoutEffect(() => { onActions?.(actions); }, [actions, onActions]);

  return (
    <>
      <button type="button" onClick={() => actions.execute(timelogs.map((item) => item.id), 'rej')}>Vrátit</button>
      <button type="button" onClick={() => actions.execute(timelogs.map((item) => item.id), 'coo')}>Schválit</button>
      <span data-testid="pending">{String(actions.isPending)}</span>
      {actions.dialog}
    </>
  );
};

describe('useTimelogApprovalActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateTimelogStatuses.mockResolvedValue([]);
  });

  it('opens the frozen round for review before any list mutation or return dialog', () => {
    const reviewSelection = vi.fn().mockReturnValue(true);
    render(<Harness timelogs={[pendingCooTimelog(4)]} reviewSelection={reviewSelection} />);
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    expect(reviewSelection).toHaveBeenCalledWith([4]);
    expect(updateTimelogStatuses).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('retires queued mutation callbacks across an A to B to A identity change', async () => {
    let captured: { assertCurrent?: () => void } | undefined;
    updateTimelogStatuses.mockImplementation((_ids, _action, options) => {
      captured = options;
      return new Promise(() => undefined);
    });
    const view = render(<Harness timelogs={[pendingCooTimelog(4)]} profileId="A" />);
    fireEvent.click(screen.getByRole('button', { name: 'Schválit' }));
    view.rerender(<Harness timelogs={[pendingCooTimelog(4)]} profileId="B" />);
    view.rerender(<Harness timelogs={[pendingCooTimelog(4)]} profileId="A" />);
    expect(captured?.assertCurrent).toBeTypeOf('function');
    expect(() => captured?.assertCurrent?.()).toThrow(/Přístup/);
  });

  it.each([
    ['A to B', [{ profileId: 'B', identityKey: 'B' }]],
    ['A to B to A', [{ profileId: 'B', identityKey: 'B' }, { profileId: 'A', identityKey: 'A' }]],
    ['same-profile activation change', [{ profileId: 'A', identityKey: 'A-renewed' }]],
  ])('retires saved execute before any review, dialog or write after %s', async (_name, identities) => {
    let retiredExecute: ReturnType<typeof useTimelogApprovalActions>['execute'] | undefined;
    const reviewSelection = vi.fn().mockReturnValue(false);
    const capture = (actions: ReturnType<typeof useTimelogApprovalActions>) => { retiredExecute ??= actions.execute; };
    const view = render(<Harness timelogs={[pendingCooTimelog(4)]} profileId="A" identityKey="A"
      reviewSelection={reviewSelection} onActions={capture} />);
    for (const identity of identities) {
      view.rerender(<Harness timelogs={[{ ...pendingCooTimelog(4), contractorProfileId: 'another-crew' }]}
        {...identity} reviewSelection={reviewSelection} onActions={capture} />);
    }

    await act(async () => { retiredExecute?.([4], 'rej'); retiredExecute?.([4], 'coo'); });

    expect(reviewSelection).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updateTimelogStatuses).not.toHaveBeenCalled();
    expect(screen.getByTestId('pending')).toHaveTextContent('false');
  });

  it('retains the reviewed return targets when a refreshed list reuses their numeric IDs', async () => {
    const original = { ...pendingCooTimelog(4), supabaseId: 'original-uuid', updatedAt: 'first-version' };
    const h = render(<Harness timelogs={[original]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    h.rerender(<Harness timelogs={[{ ...original, supabaseId: 'different-uuid', updatedAt: 'new-version' }]} />);
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: 'Hodiny nesedí' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));
    await waitFor(() => expect(updateTimelogStatuses).toHaveBeenCalledWith([4], 'rej', expect.objectContaining({
      expectedReviewKeys: [expect.stringContaining('original-uuid')],
    })));
  });

  it('requires a trimmed note before returning one or more pending COO reports', async () => {
    render(<Harness timelogs={[pendingCooTimelog(4), pendingCooTimelog(7)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    const dialog = screen.getByRole('dialog', { name: 'Vrátit výkazy k opravě' });
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkazy' }));

    expect(updateTimelogStatuses).not.toHaveBeenCalled();
    expect(screen.getByText('Napiš prosím důvod vrácení.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: '  Opravit přestávku.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkazy' }));

    await waitFor(() => {
      expect(updateTimelogStatuses).toHaveBeenCalledWith([4, 7], 'rej', {
        expectedReviewKeys: expect.any(Array),
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-coo',
        note: 'Opravit přestávku.',
      });
    });
    expect(dialog).not.toBeInTheDocument();
  });

  it('cancels the returned-hours dialog without mutating', () => {
    render(<Harness timelogs={[pendingCooTimelog(4)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zrušit' }));

    expect(screen.queryByRole('dialog', { name: 'Vrátit výkaz k opravě' })).not.toBeInTheDocument();
    expect(updateTimelogStatuses).not.toHaveBeenCalled();
  });

  it('renders the return dialog above mobile event fullscreen layers', () => {
    render(<Harness timelogs={[pendingCooTimelog(4)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));

    const dialog = screen.getByRole('dialog', { name: 'Vrátit výkaz k opravě' });
    const overlay = document.querySelector('[data-state="open"].fixed.inset-0');
    expect(overlay).toHaveClass('z-[100]');
    expect(dialog).toHaveClass('z-[101]');
  });

  it('keeps the dialog open with pending and error feedback, then closes it on success', async () => {
    let rejectRequest: ((error: Error) => void) | undefined;
    updateTimelogStatuses.mockImplementationOnce(() => new Promise((_, reject) => {
      rejectRequest = reject;
    }));
    const onSuccess = vi.fn();
    render(<Harness timelogs={[pendingCooTimelog(4)]} onSuccess={onSuccess} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: 'Chybí pauza.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));

    expect(screen.getByTestId('pending')).toHaveTextContent('true');
    expect(screen.getByRole('button', { name: 'Vracím…' })).toBeDisabled();

    await act(async () => {
      rejectRequest?.(new Error('Síť není dostupná.'));
    });

    expect(screen.getByRole('dialog', { name: 'Vrátit výkaz k opravě' })).toBeInTheDocument();
    expect(screen.getByText('Síť není dostupná.')).toBeInTheDocument();
    expect(screen.getByTestId('pending')).toHaveTextContent('false');

    updateTimelogStatuses.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Vrátit výkaz k opravě' })).not.toBeInTheDocument();
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('sends the CH return reason and routes approvals through the central service', async () => {
    const { unmount } = render(<Harness timelogs={[pendingChTimelog(3)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));

    expect(updateTimelogStatuses).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: '  Doplň konec směny.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));
    await waitFor(() => {
      expect(updateTimelogStatuses).toHaveBeenCalledWith([3], 'rej', {
        note: 'Doplň konec směny.',
        expectedReviewKeys: expect.any(Array),
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-coo',
      });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    unmount();
    vi.clearAllMocks();
    render(<Harness timelogs={[pendingCooTimelog(9)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Schválit' }));

    await waitFor(() => {
      expect(updateTimelogStatuses).toHaveBeenCalledWith([9], 'coo', {
        expectedReviewKeys: expect.any(Array),
        assertCurrent: expect.any(Function),
        currentProfileId: 'profile-coo',
      });
    });
  });

  it('does not write state or call onSuccess after unmount while a request is pending', async () => {
    let resolveRequest: (() => void) | undefined;
    updateTimelogStatuses.mockImplementationOnce(() => new Promise<void>((resolve) => {
      resolveRequest = resolve;
    }));
    const onSuccess = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(<Harness timelogs={[pendingChTimelog(3)]} onSuccess={onSuccess} />);

    fireEvent.click(screen.getByRole('button', { name: 'Vrátit' }));
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: 'Oprav hodiny.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit výkaz' }));
    expect(updateTimelogStatuses).toHaveBeenCalledOnce();
    unmount();
    await act(async () => {
      resolveRequest?.();
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
