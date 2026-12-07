import React, { StrictMode } from 'react';
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SharedTimelogEntry from './SharedTimelogEntry';
import type { ShiftEvidenceData } from './shift-evidence-loader';
import type { ShiftWorkflowScope } from './shift-workflows.contract';
import { parseBillingSnapshot, type BillingSnapshot } from '../invoice-billing/contract';
import { billingSnapshotFixture } from '../invoice-billing/test-fixtures';
const mocks = vi.hoisted(() => ({ load: vi.fn(), write: vi.fn(), refresh: vi.fn(), close: vi.fn(), create: vi.fn(), date: undefined as string | undefined, reload: vi.fn(), ready: true, currentTab: 'events',
  billingData: null as BillingSnapshot | null,
  scope: { source: 'supabase', role: 'crew', profileId: '00000000-0000-4000-8000-000000000003', userId: '00000000-0000-4000-8000-000000000004' } as ShiftWorkflowScope,
  opened: null as ShiftEvidenceData['context']['timelogs'][number] | null }));
vi.mock('../../context/useAppContext', () => ({ useAppContext: () => ({ editingTimelog: mocks.opened, editingTimelogDate: mocks.date, setEditingTimelog: mocks.close, currentTab: mocks.currentTab }) }));
vi.mock('../timelogs/services/timelogs.service', () => ({ createTimelog: mocks.create, getTimelogs: () => [] }));
vi.mock('../invoice-billing/useBillingActors', () => ({ useBillingActors: () => ({ data: [] }) }));
vi.mock('../timelogs/queries/useTimelogsQuery', () => ({ useTimelogsQuery: () => ({ data: [] }) }));
vi.mock('../invoice-billing/useBilling', () => ({ useBilling: () => ({ scope: mocks.scope, query: { data: mocks.billingData }, capture: () => () => true }) }));
vi.mock('./useShiftWorkflows', () => ({ useShiftWorkflows: () => ({ ready: mocks.ready, scope: mocks.scope, scopeKey: JSON.stringify(mocks.scope), reload: mocks.reload }) }));
vi.mock('./shift-evidence-loader', () => ({ loadShiftEvidenceData: mocks.load }));
vi.mock('./shift-evidence-write', () => ({ writeShiftEvidenceBatch: mocks.write, refreshShiftEvidence: mocks.refresh }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const value = (): ShiftEvidenceData => ({ legacy: false, contractor: { name: 'Current crew', profileId: id(3) } as ShiftEvidenceData['contractor'],
  events: [{ id: 31, supabaseId: id(31), name: 'Own shift', job: 'JOB', startDate: '2026-09-29', endDate: '2026-09-29' }] as ShiftEvidenceData['events'],
  context: { workflowId: null, contractorProfileId: id(3), anchorEventId: id(31), eventIds: [id(31)], activeRound: null,
    timelogs: [{ id: 21, supabaseId: id(21), eid: 31, eventSupabaseId: id(31), contractorProfileId: id(3), status: 'draft', note: '', km: 0,
      updatedAt: '2026-09-29T10:00:00Z', days: [{ id: id(121), d: '2026-09-29', f: '08:00', t: '10:00', type: 'pripravy' }] }] } });
describe('global shared evidence entry', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.ready = true; mocks.date = undefined; mocks.currentTab = 'events'; mocks.scope = { source: 'supabase', role: 'crew', profileId: id(3), userId: id(4) };
    mocks.opened = value().context.timelogs[0]; mocks.billingData = null; mocks.load.mockResolvedValue(value()); mocks.write.mockRejectedValue(new Error('offline')); mocks.refresh.mockResolvedValue(undefined); });
  it('opens the requested day without writing the existing draft', async () => {
    const data = value();
    data.events[0].endDate = '2026-09-30';
    mocks.date = data.events[0].endDate;
    mocks.load.mockResolvedValueOnce(data);
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    expect(await screen.findByRole('button', { name: 'Vybrat den' })).toHaveTextContent('30. 9.');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  function openMissing(linked = false) {
    const data = value();
    mocks.opened = { ...data.context.timelogs[0], id: -1, supabaseId: undefined, days: [] };
    mocks.date = data.events[0].startDate;
    mocks.load.mockResolvedValueOnce({ ...data, context: { ...data.context, workflowId: linked ? id(30) : null, timelogs: [] } });
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    return data.context.timelogs[0];
  }

  it('creates a missing standalone draft only on save and returns to the caller', async () => {
    const report = openMissing();
    mocks.create.mockResolvedValueOnce(report);
    expect(await screen.findByLabelText('Od')).toHaveValue('');
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '08:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await waitFor(() => expect(mocks.close).toHaveBeenCalledWith(null));
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: 'draft', contractorProfileId: id(3), eventSupabaseId: id(31), days: [expect.objectContaining({ f: '08:00', t: '' })],
    }), { requireMissingAssignmentReport: true });
  });

  it('creates a standalone draft then reviews and submits its canonical ID using the shared writer', async () => {
    const report = openMissing();
    mocks.create.mockImplementationOnce(async draft => {
      const saved = { ...report, ...draft, supabaseId: report.supabaseId, days: draft.days.map((day: typeof report.days[number]) => ({ ...day, id: report.days[0].id })) };
      const data = value();
      mocks.load.mockResolvedValueOnce({ ...data, context: { ...data.context, timelogs: [saved] } });
      return saved;
    });
    await screen.findByLabelText('Od');
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Doplňte platný čas');
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '08:00' } });
    fireEvent.change(screen.getByLabelText('Do'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Ujeté kilometry'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Doplňte typ auta a ujeté kilometry');
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Typ auta'), { target: { value: 'personal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
    expect(await screen.findByRole('dialog', { name: 'Souhrn výkazu' })).toBeVisible();
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Poznámka k celému výkazu'), { target: { value: 'Cesta dodávkou' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke schválení' }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledWith(mocks.scope, expect.objectContaining({
      kind: 'submit', timelogs: [expect.objectContaining({ id: report.supabaseId, km: 0, travel: [{ date: '2026-09-29', vehicle: 'personal', km: 12 }], note: 'Cesta dodávkou' })],
    }), expect.any(Function), undefined));
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('keeps a missing linked report in the shared recovery flow', async () => {
    openMissing(true);
    expect(await screen.findByRole('button', { name: 'Znovu načíst evidenci' })).toBeVisible();
    expect(screen.queryByLabelText('Od')).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('creates a live editable session in StrictMode rather than retaining a disposed probe', async () => {
    await act(async () => { render(<StrictMode><SharedTimelogEntry legacy={<div>Old editor</div>} /></StrictMode>); });
    const input = await screen.findByLabelText('Od'); fireEvent.change(input, { target: { value: '07:45' } });
    expect(screen.getByLabelText('Od')).toHaveValue('07:45'); expect(screen.queryByText('Old editor')).not.toBeInTheDocument();
  });
  it('places the loaded Crew report above the mobile event detail and lets Crew close it', async () => {
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    const dialog = await screen.findByRole('dialog', { name: 'Evidence hodin' });
    expect(dialog).toHaveClass('report-screen');
    expect(dialog.previousElementSibling).toHaveClass('z-[90]');
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít evidenci' }));
    expect(mocks.close).toHaveBeenCalledWith(null);
  });
  it('opens the approved billing summary from Evidence práce when the refreshed report was previously pending', async () => {
    mocks.scope = { source: 'supabase', role: 'crew', profileId: id(1), userId: id(2) };
    const data = value();
    const last = { ...data.context.timelogs[0], supabaseId: id(3), contractorProfileId: id(1) };
    mocks.opened = { ...last, status: 'pending_coo' };
    mocks.load.mockResolvedValueOnce({ ...data, context: { ...data.context, contractorProfileId: id(1), timelogs: [{ ...last, status: 'approved' }] } });
    mocks.billingData = parseBillingSnapshot(billingSnapshotFixture(), mocks.scope);
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    expect(await screen.findByRole('dialog', { name: 'Souhrn výkazu' })).toBeVisible();
    expect(screen.getByRole('table', { name: 'Přehled směn' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Vystavit fakturu za mě' })).toBeEnabled();
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it('opens the report screen directly from My reports while checking linked shifts', async () => {
    mocks.currentTab = 'my-timelogs';
    let finish!: (data: ShiftEvidenceData) => void;
    mocks.load.mockReturnValueOnce(new Promise<ShiftEvidenceData>(resolve => { finish = resolve; }));
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    expect(screen.getByRole('dialog')).toHaveClass('report-screen');
    expect(screen.getByRole('button', { name: 'Zavřít výkaz' })).toBeEnabled();
    expect(screen.queryByText(/společné evidence/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Od')).not.toBeInTheDocument();
    await act(async () => { finish(value()); });
    expect(screen.getByLabelText('Od')).toHaveValue('08:00');
  });
  it('shows the sign-in mark after one second and removes it as soon as the report is ready', async () => {
    const startup = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    const intro = startup.querySelector('.nodu-app-loading')!;
    document.body.append(intro);
    vi.useFakeTimers();
    try {
      mocks.currentTab = 'my-timelogs';
      let finish!: (data: ShiftEvidenceData) => void;
      mocks.load.mockReturnValueOnce(new Promise<ShiftEvidenceData>(resolve => { finish = resolve; }));
      render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
      const status = screen.getByRole('status', { name: 'Načítání výkazu' });
      await act(() => vi.advanceTimersByTimeAsync(999));
      expect(status.querySelector('svg')).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(status.querySelector('svg')?.isEqualNode(intro.querySelector('svg'))).toBe(true);
      expect(screen.getByRole('button', { name: 'Zavřít výkaz' })).toBeEnabled();
      await act(async () => { finish(value()); });
      expect(status).not.toBeInTheDocument();
      expect(screen.getByLabelText('Od')).toHaveValue('08:00');
    } finally {
      vi.useRealTimers();
      intro.remove();
    }
  });
  it('masks immediately while identity is switching and rejects its old load result', async () => {
    let finish!: (value: ShiftEvidenceData) => void; mocks.load.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const view = render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    mocks.ready = false; view.rerender(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    await act(async () => { finish(value()); });
    expect(screen.queryByLabelText('Od')).not.toBeInTheDocument(); expect(screen.queryByText('Old editor')).not.toBeInTheDocument();
  });
  it('does not accept a late load from a previously closed editor session', async () => {
    let finish!: (value: ShiftEvidenceData) => void; mocks.load.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const view = render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    await waitFor(() => expect(finish).toBeTypeOf('function')); mocks.opened = null;
    view.rerender(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    await act(async () => { finish(value()); }); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('only uses legacy UI after an authoritative compatible legacy determination', async () => {
    mocks.load.mockResolvedValueOnce({ ...value(), legacy: true });
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    expect(await screen.findByText('Old editor')).toBeInTheDocument(); expect(screen.queryByLabelText('Od')).not.toBeInTheDocument();
  });
  it('keeps failed reads explicit and does not fall back to old writes', async () => {
    mocks.load.mockRejectedValueOnce(new Error('private database detail'));
    render(<SharedTimelogEntry legacy={<div>Old editor</div>} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Evidenci se nepodařilo načíst. Zkuste to znovu.');
    expect(screen.queryByText('private database detail')).not.toBeInTheDocument(); expect(screen.queryByText('Old editor')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zkusit načíst znovu' }));
    expect(await screen.findByLabelText('Od')).toBeInTheDocument();
  });
});
