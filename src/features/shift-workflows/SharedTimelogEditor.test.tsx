import React, { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SharedTimelogEditor from './SharedTimelogEditor';
import { createShiftEvidenceSession } from './shift-evidence-session';
import { createShiftBatchWriter } from './shift-workflows.batch-gateway';
import { ShiftWorkflowError } from './shift-workflows.contract';
import type { ShiftEvidenceData } from './shift-evidence-loader';
import type { Role } from '../../types';

const { contactOptions, saveEvent } = vi.hoisted(() => ({ contactOptions: vi.fn(), saveEvent: vi.fn() }));
vi.mock('../events/services/events.service', async (original) => ({
  ...await original<object>(), getEventContactOptions: contactOptions, saveEvent,
}));
const { readInvoice, downloadInvoice, preferenceRpc } = vi.hoisted(() => ({
  readInvoice: vi.fn(), downloadInvoice: vi.fn(), preferenceRpc: vi.fn(),
}));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: preferenceRpc } }));
vi.mock('./shift-invoice-attachment', async (importOriginal) => ({
  ...await importOriginal<object>(), readShiftInvoiceAttachment: readInvoice, downloadShiftInvoiceAttachment: downloadInvoice,
}));
vi.mock('./TimelogEvidenceSection', () => ({ default: ({ timelog, readOnly, onChange }: { timelog: { note: string; supabaseId: string }; readOnly: boolean; onChange: (v: unknown) => void }) => (
  <input aria-label={`Hodiny ${timelog.supabaseId}`} disabled={readOnly} value={timelog.note} onChange={(e) => onChange({ ...timelog, note: e.target.value })} />
) }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const time = '2026-09-29T10:00:00Z';
const data = (): ShiftEvidenceData => ({ legacy: false, contractor: { profileId: id(3), name: 'Jan Crew', rate: 300 } as ShiftEvidenceData['contractor'],
  events: [31, 32].map((n) => ({ id: n, supabaseId: id(n), name: n === 31 ? 'Přípravy' : 'Instalace', job: 'JOB', startDate: '2026-09-29', endDate: '2026-09-29' })) as ShiftEvidenceData['events'],
  context: { workflowId: id(10), contractorProfileId: id(3), anchorEventId: id(31), eventIds: [id(31), id(32)], activeRound: null,
    timelogs: [21, 22].map((n) => ({ id: n, supabaseId: id(n), eid: n + 10, eventSupabaseId: id(n + 10), contractorProfileId: id(3),
      updatedAt: time, status: 'draft', km: 0, note: '', days: [{ id: id(n + 100), d: '2026-09-29', f: '08:00', t: '10:00', type: 'pripravy' }] })) } });
const setup = (value = data(), role: Role = 'crew', source: 'local' | 'supabase' = 'local', strict = false, fromMyReports = false) => {
  const write = vi.fn<Parameters<typeof createShiftEvidenceSession>[0]['write']>(async () => { throw new Error('test write blocked'); });
  const session = createShiftEvidenceSession({ context: value.context, role, write, assertCurrent: () => {} });
  const close = vi.fn(); const reload = vi.fn();
  const editor = <SharedTimelogEditor source={source} data={value} role={role} session={session} fromMyReports={fromMyReports} editorSessionKey="one" onClose={close} onReload={reload}
    actorProfileId={id(3)} actorUserId={id(4)} />;
  const view = render(strict ? <StrictMode>{editor}</StrictMode> : editor);
  return { ...view, session, write, close, reload };
};

describe('shared evidence modal composition', () => {
  it('opens the selected shift and reviews both shifts together before enabling submission', () => {
    const h = setup();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Přípravy' })).toBeVisible();
    expect(screen.getByRole('option', { name: 'Instalace · JOB' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Odeslat ke schválení' })).toBeNull();
    review();
    expect(screen.getByRole('heading', { name: 'Souhrn výkazu' })).toBeVisible();
    expect(screen.getAllByRole('table')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Odeslat ke schválení' })).toBeEnabled();
    expect(h.write).not.toHaveBeenCalled();
  });
  it('opens a shared approved report in its read-only summary from Moje výkazy', () => {
    const value = data();
    value.context.timelogs[0].status = 'approved';
    const h = setup(value, 'crew', 'local', false, true);

    expect(screen.getByRole('dialog', { name: 'Souhrn výkazu' })).toBeVisible();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Odeslat|Upravit den/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít výkaz' }));
    expect(h.close).toHaveBeenCalledOnce();
  });

  it('returns to the list after saving a single draft and stays open on a rejected write', async () => {
    const value = data();
    value.context.timelogs = value.context.timelogs.slice(0, 1);
    value.context.eventIds = value.context.eventIds.slice(0, 1);
    value.events = value.events.slice(0, 1);
    const h = setup(value);

    h.write.mockRejectedValueOnce(new ShiftWorkflowError('invalid', 'Výkaz se nepodařilo uložit.'));
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Výkaz se nepodařilo uložit.');
    expect(h.close).not.toHaveBeenCalled();

    h.write.mockResolvedValueOnce({ requestId: id(90), workflowId: id(10), round: null, timelogs: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));
    await waitFor(() => expect(h.close).toHaveBeenCalledOnce());
  });

  it('edits only the matching part and cancels delayed autosave on unmount', async () => {
    vi.useFakeTimers();
    try {
      const h = setup(); editNote('jen první');
      expect(h.session.getSnapshot().context.timelogs.map((t) => t.note)).toEqual(['jen první', '']);
      h.unmount(); await act(async () => { vi.advanceTimersByTime(2000); }); expect(h.write).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it('warns before discarding dirty hours instead of silently closing', () => {
    const h = setup(); editNote('rozpracováno');
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na úpravy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít evidenci' })); expect(h.close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Zahodit neuložené změny' })); expect(h.close).toHaveBeenCalledOnce();
  });
  it('lets crew reload or leave a stale standalone draft rejected by the server', async () => {
    const value = data();
    value.context.workflowId = null;
    value.context.timelogs = value.context.timelogs.slice(0, 1);
    value.context.eventIds = value.context.eventIds.slice(0, 1);
    value.events = value.events.slice(0, 1);
    const h = setup(value, 'crew', 'supabase');
    const rpc = vi.fn(async () => ({ data: null, error: { code: '22023', message: 'shift_workflow_set_invalid' } }));
    const write = createShiftBatchWriter({ client: { rpc }, localWrite: vi.fn() });
    h.write.mockImplementation((command, assertCurrent) => write({ source: 'supabase', role: 'crew',
      profileId: id(3), userId: id(4) }, command, assertCurrent));

    editNote('neuložená změna');
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na úpravy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložit výkaz' }));

    const reload = await screen.findByRole('button', { name: 'Znovu načíst evidenci' });
    expect(screen.getByRole('alert')).toHaveTextContent('Stav výkazu se mezitím změnil. Načtěte evidenci znovu.');
    expect(screen.getByRole('button', { name: 'Uložit výkaz' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Zkontrolovat výkaz' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Zavřít evidenci' }));
    expect(screen.getByRole('dialog', { name: 'Zavřít evidenci?' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Uložit a zavřít' })).not.toBeInTheDocument();
    expect(h.close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovat v úpravách' }));

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      fireEvent.click(reload);
      expect(h.reload).not.toHaveBeenCalled();
      fireEvent.click(reload);
      expect(h.reload).toHaveBeenCalledOnce();
    } finally { confirm.mockRestore(); }

    fireEvent.click(screen.getByRole('button', { name: 'Zavřít evidenci' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zahodit neuložené změny' }));
    expect(h.close).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledOnce();
  });
  it('protects frozen hours while allowing later drafts to be edited and checked', () => {
    const value = data(); value.context.timelogs[0].status = 'pending_ch';
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: [id(31)], timelogIds: [id(21)], note: '', updatedAt: time };
    const h = setup(value);
    expect(screen.queryByLabelText('Od')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Upravit den/ })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Směna' }), { target: { value: id(32) } });
    expect(screen.getByLabelText('Od')).toBeEnabled();
    expect(screen.getByText('Mimo aktuální schvalování')).toBeInTheDocument();
    review();
    expect(screen.getByRole('button', { name: 'Odeslat ke schválení' })).toBeDisabled();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(h.write).not.toHaveBeenCalled();
  });
  it('lets crew review the entire frozen round with read-only days and no approval action', () => {
    const value = data();
    value.context.timelogs.forEach(report => { report.status = 'pending_ch'; });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: value.context.eventIds, timelogIds: [id(21), id(22)], note: '', updatedAt: time };
    const h = setup(value);
    fireEvent.click(screen.getByRole('button', { name: 'Souhrn aktuálního kola' }));
    expect(screen.getAllByRole('table')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'Celkem v aktuálním kole' })).toHaveTextContent('4 h');
    expect(screen.queryByRole('button', { name: /^Upravit den|Odeslat ke schválení/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na směnu' }));
    expect(screen.getByRole('combobox', { name: 'Směna' })).toHaveValue(id(31));
    expect(h.write).not.toHaveBeenCalled();
  });
  it('sums only the submitted draft scope and updates its totals from current edits', () => {
    const value = data(); value.context.timelogs[1].status = 'approved';
    const h = setup(value);
    review();
    const total = within(screen.getByRole('region', { name: 'Souhrn hodin' }));
    expect(total.getByText('2 h')).toBeInTheDocument();
    expect(total.getByText('Celkem včetně náhrad').parentElement).toHaveTextContent(/600.*Kč/);
    act(() => h.session.edit({ ...h.session.getSnapshot().context.timelogs[0], days: [{ ...value.context.timelogs[0].days[0], t: '11:00' }] }));
    expect(total.getByText('3 h')).toBeInTheDocument();
    expect(total.getByText('Celkem včetně náhrad').parentElement).toHaveTextContent(/900.*Kč/);
  });
  it('opens the incomplete shift without submitting any part', () => {
    const value = data(); value.context.timelogs[1].days = [];
    const h = setup(value);
    review();
    expect(screen.getByRole('region', { name: 'Instalace' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Instalace · Doplňte alespoň jeden záznam hodin.');
    expect(screen.queryByRole('button', { name: 'Odeslat ke schválení' })).toBeNull();
    expect(h.write).not.toHaveBeenCalled();
  });
  it('keeps every COO section read-only and offers no correction action', () => {
    const value = data(); value.context.timelogs.forEach((t) => { t.status = 'pending_coo'; });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_coo',
      eventIds: value.context.eventIds, timelogIds: value.context.timelogs.map((t) => t.supabaseId!), note: '', updatedAt: time };
    setup(value, 'coo'); expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByRole('table')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /úpravy/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schválit celé kolo' })).toBeDisabled(); // Missing frozen targeted approval is not approval authority.
  });
  it('keeps a targeted COO decision but hides editing when one shift has a different configured approver', () => {
    const value = data();
    value.context.timelogs.forEach(report => {
      report.status = 'pending_coo';
      report.approvals = [{ id: id(report.id + 300), approvalRoundId: id(40), timelogId: report.supabaseId!, status: 'pending',
        approverProfileId: id(3), approverUserId: id(4), requestedByProfileId: id(5), requestedByUserId: id(6),
        requestedAt: time, updatedAt: time, supersededAt: null, resolvedAt: null, note: '' }];
    });
    value.events.forEach((event, index) => {
      event.allowApproverTimelogEdits = true;
      event.contactProfileId = index === 0 ? id(3) : id(9);
    });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_coo',
      eventIds: value.context.eventIds, timelogIds: value.context.timelogs.map(report => report.supabaseId!), note: '', updatedAt: time };
    setup(value, 'coo');
    expect(screen.getByRole('button', { name: 'Schválit celé kolo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Upravit výkaz' })).not.toBeInTheDocument();
  });

  it('keeps the CH report open when the event contact has no COO account and lets CH explicitly choose a separate approver', async () => {
    const value = data();
    const [report] = value.context.timelogs;
    report.status = 'pending_ch';
    report.contractorProfileId = id(8);
    value.context.contractorProfileId = id(8);
    value.context.workflowId = null;
    value.context.eventIds = [id(31)];
    value.events = value.events.slice(0, 1);
    value.events[0].contactProfileId = id(7);
    value.events[0].contactApprovesHours = true;
    value.events[0].allowApproverTimelogEdits = true;
    value.context.activeRound = { id: id(40), workflowId: null, contractorProfileId: id(8), status: 'pending_ch',
      eventIds: [id(31)], timelogIds: [report.supabaseId!], note: '', updatedAt: time };
    value.context.timelogs = [report];
    const option = (n: number, name: string, canApproveHours: boolean) => ({ profileId: id(n), name, canApproveHours, phone: '' });
    const ineligible = [option(7, 'Kontakt bez účtu', false), option(8, 'Autor', true), option(3, 'Předávající CH', true)];
    contactOptions.mockResolvedValueOnce(ineligible).mockResolvedValueOnce([...ineligible, option(9, 'Jana COO', true)]);
    const h = setup(value, 'crewhead', 'supabase');
    const rpc = vi.fn(async () => ({ data: null, error: { code: '22023', message: 'timelog_approver_unavailable' } }));
    const write = createShiftBatchWriter({ client: { rpc }, localWrite: vi.fn() });
    h.write.mockImplementation((command, assertCurrent) => write({ source: 'supabase', role: 'crewhead',
      profileId: id(3), userId: id(4) }, command, assertCurrent));
    fireEvent.click(screen.getByRole('button', { name: 'Schválit a poslat COO' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('schvalovatel');
    expect(screen.queryByRole('button', { name: 'Opakovat stejný požadavek' })).toBeNull();
    expect(await screen.findByText(/požádejte správce/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Obnovit seznam schvalovatelů' }));
    const picker = await screen.findByRole('combobox', { name: 'Schvalovatel hodin' });
    expect(within(picker).getAllByRole('option').map(o => o.textContent)).toEqual(['Vyberte schvalovatele', 'Jana COO']);
    expect(screen.getByRole('button', { name: 'Uložit schvalovatele akce' })).toBeDisabled();
    fireEvent.change(picker, { target: { value: id(9) } });
    saveEvent.mockResolvedValueOnce(value.events[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Uložit schvalovatele akce' }));
    await waitFor(() => expect(h.reload).toHaveBeenCalledOnce());
    expect(saveEvent).toHaveBeenCalledExactlyOnceWith({ ...value.events[0], contactProfileId: id(7),
      contactApprovesHours: false, timelogApproverProfileId: id(9), allowApproverTimelogEdits: false });
    expect(h.close).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it('asks which event to configure when the server rejects a multi-event handoff', async () => {
    const value = data();
    value.context.timelogs.forEach(report => { report.status = 'pending_ch'; });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: value.context.eventIds, timelogIds: value.context.timelogs.map(t => t.supabaseId!), note: '', updatedAt: time };
    contactOptions.mockResolvedValueOnce([{ profileId: id(9), name: 'Jana COO', canApproveHours: true, phone: '' }]);
    const h = setup(value, 'crewhead', 'supabase');
    const rpc = vi.fn(async () => ({ data: null, error: { code: '22023', message: 'shift_workflow_approver_mismatch' } }));
    const write = createShiftBatchWriter({ client: { rpc }, localWrite: vi.fn() });
    h.write.mockImplementation((command, assertCurrent) => write({ source: 'supabase', role: 'crewhead',
      profileId: id(5), userId: id(6) }, command, assertCurrent));
    fireEvent.click(screen.getByRole('button', { name: 'Předat celé kolo ke schválení' }));
    const eventPicker = await screen.findByRole('combobox', { name: 'Akce' });
    expect(eventPicker).toHaveValue('');
    const chooser = screen.getByRole('combobox', { name: 'Schvalovatel hodin' });
    expect(chooser).toBeDisabled();
    fireEvent.change(eventPicker, { target: { value: id(32) } });
    fireEvent.change(chooser, { target: { value: id(9) } });
    saveEvent.mockRejectedValueOnce(new Error('Akce se mezitím změnila. Obnovte data a zkuste to znovu.'));
    fireEvent.click(screen.getByRole('button', { name: 'Uložit schvalovatele akce' }));
    expect(await screen.findByText('Akce se mezitím změnila. Obnovte data a zkuste to znovu.')).toBeVisible();
    expect(saveEvent).toHaveBeenLastCalledWith(expect.objectContaining({ supabaseId: id(32), timelogApproverProfileId: id(9) }));
    expect(h.reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Znovu načíst evidenci' }));
    expect(h.reload).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it('opens the same person review for a single round and cancels a return without changing the report', () => {
    const value = data();
    const report = value.context.timelogs[0];
    report.status = 'pending_ch';
    value.events = value.events.slice(0, 1);
    value.context.timelogs = [report];
    value.context.workflowId = null;
    value.context.eventIds = [id(31)];
    value.context.activeRound = { id: id(40), workflowId: null, contractorProfileId: id(3), status: 'pending_ch',
      eventIds: [id(31)], timelogIds: [report.supabaseId!], note: '', updatedAt: time };
    const h = setup(value, 'crewhead');
    const review = within(screen.getByRole('dialog', { name: 'Kontrola výkazu' }));
    expect(review.getByRole('heading', { name: 'Jan Crew' })).toBeVisible();
    expect(review.getByText('1 den · 1 úsek')).toBeVisible();
    expect(review.getByRole('button', { name: 'Schválit a poslat COO' })).toBeEnabled();
    expect(review.queryByRole('textbox')).toBeNull();
    fireEvent.click(review.getByRole('button', { name: 'Vrátit k opravě' }));
    const reason = within(screen.getByRole('dialog', { name: 'Vrátit výkaz k opravě' }));
    expect(reason.getByRole('button', { name: 'Vrátit výkaz' })).toBeDisabled();
    fireEvent.click(reason.getByRole('button', { name: 'Zrušit' }));
    expect(review.getByRole('button', { name: 'Upravit výkaz' })).toBeVisible();
    expect(h.write).not.toHaveBeenCalled();
    fireEvent.click(review.getByRole('button', { name: 'Zavřít kontrolu výkazu' }));
    expect(h.close).toHaveBeenCalledOnce();
  });
  it('edits just the frozen report and restores its hours when a manager discards a correction', () => {
    const value = data();
    const report = value.context.timelogs[0];
    report.status = 'pending_ch';
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: [id(31)], timelogIds: [report.supabaseId!], note: '', updatedAt: time };
    const h = setup(value, 'crewhead');
    fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
    expect(screen.getByRole('heading', { name: 'Upravit výkaz' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Jan Crew' })).toBeVisible();
    expect(screen.queryByLabelText('Upravovaná směna')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Instalace' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mimo aktuální schvalování/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Důvod úpravy pro crew')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na detail výkazu' }));
    expect(screen.getByRole('heading', { name: 'Kontrola výkazu' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
    act(() => h.session.edit({ ...h.session.getSnapshot().context.timelogs[0], km: 70 }));
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.queryByLabelText('Dotčená směna')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Důvod úpravy pro crew'), { target: { value: 'Druhá cesta' } });
    expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na úpravy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na detail výkazu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovat v úpravách' }));
    expect(h.session.getSnapshot().context.timelogs[0].km).toBe(70);
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na detail výkazu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zahodit neuložené změny' }));
    expect(screen.getByRole('heading', { name: 'Kontrola výkazu' })).toBeVisible();
    expect(h.session.getSnapshot().dirty).toBe(false);
    expect(h.session.getSnapshot().context.timelogs[0].km).toBe(0);
    expect(h.close).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it('reviews edits across two shifts together and keeps a reason and affected shift for the entire correction', async () => {
    const value = data();
    value.context.timelogs.forEach(report => { report.status = 'pending_ch'; });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: value.context.eventIds, timelogIds: value.context.timelogs.map(report => report.supabaseId!), note: '', updatedAt: time };
    const h = setup(value, 'crewhead');
    fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
    expect(screen.getByRole('region', { name: 'Přípravy' })).toBeVisible();
    act(() => h.session.edit({ ...h.session.getSnapshot().context.timelogs[0], km: 12 }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Upravovaná směna' }), { target: { value: id(32) } });
    expect(screen.getByRole('region', { name: 'Instalace' })).toBeVisible();
    act(() => h.session.edit({ ...h.session.getSnapshot().context.timelogs[1], km: 20 }));
    fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
    expect(screen.getByText('Společná evidence')).toBeVisible();
    expect(screen.getAllByRole('region', { name: 'Změny ve výkazu' })).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Důvod úpravy pro crew'), { target: { value: 'Přepočítaná cesta.' } });
    const send = screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: id(32) } });
    fireEvent.click(send);
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
    expect(h.write.mock.calls[0][0]).toMatchObject({ kind: 'transition', action: 'correct',
      note: 'Přepočítaná cesta.', affectedEventId: id(32),
      corrections: [{ id: id(21), km: 12 }, { id: id(22), km: 20 }] });
  });

  it('requires both reason and affected section for a CH return', async () => {
    const value = data(); value.context.timelogs.forEach((t) => { t.status = 'pending_ch'; });
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: value.context.eventIds, timelogIds: value.context.timelogs.map((t) => t.supabaseId!), note: '', updatedAt: time };
    const h = setup(value, 'crewhead'); fireEvent.click(screen.getByRole('button', { name: 'Vrátit celé kolo' }));
    expect(h.write).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Důvod vrácení'), { target: { value: 'Opravte čas' } });
    fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: id(31) } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrátit celé kolo' }));
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
  });
});

const recipient = { eligible: true, customer_id: id(80), customer_name: 'Produkční odběratel', attachment: null };
const attached = { ...recipient, attachment: { id: id(81), invoice_number: '2026-17', issue_date: '2026-09-29',
  due_date: '2026-10-13', total_amount: 1200.5, storage_path: 'private/faktura.pdf' } };
const review = () => fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
const submit = () => fireEvent.click(screen.getByRole('button', { name: /^Odeslat (znovu )?ke schválení$/ }));
function editNote(value: string) {
  review();
  fireEvent.change(screen.getAllByLabelText('Poznámka k celému výkazu')[0], { target: { value } });
}
const pdf = () => new File(['%PDF-1.7'], 'faktura.pdf', { type: 'application/pdf' });

function fillInvoice(file: File) {
  fireEvent.change(screen.getByLabelText('Originál faktury PDF'), { target: { files: [file] } });
  fireEvent.change(screen.getByLabelText('Číslo originální faktury'), { target: { value: ' FA-3 ' } });
  fireEvent.change(screen.getByLabelText('Datum vystavení'), { target: { value: '2026-09-29' } });
  fireEvent.change(screen.getByLabelText('Datum splatnosti'), { target: { value: '2026-10-13' } });
  fireEvent.change(screen.getByLabelText('Celková částka (Kč)'), { target: { value: '1200,50' } });
}

describe('optional invoice in the crew evidence editor', () => {
  beforeEach(() => { readInvoice.mockReset(); downloadInvoice.mockReset(); });

  it('previews the preference, saves only on confirmation and allows changing it without losing draft hours', async () => {
    readInvoice.mockResolvedValue(recipient);
    preferenceRpc.mockReset().mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
    const h = setup(data(), 'crew', 'supabase');
    editNote('Moje poznámka');
    const choose = await screen.findByRole('button', { name: 'Vystavit fakturu za mě' });
    await waitFor(() => expect(choose).toBeEnabled());
    fireEvent.click(choose);
    const step = within(screen.getByRole('dialog', { name: 'Vystavit fakturu za mě' }));
    expect(step.getByRole('heading', { name: 'Přípravy' })).toBeVisible();
    expect(step.getByRole('heading', { name: 'Instalace' })).toBeVisible();
    expect(step.getByText('Předběžná částka bez DPH').parentElement).toHaveTextContent(/1\s?200\s?Kč/);
    expect(step.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(step.getByRole('button', { name: 'Zpět na souhrn výkazu' }));
    expect(preferenceRpc).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Vystavit fakturu za mě' }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit výběr' }));
    const change = await screen.findByRole('button', { name: /Změnit výběr/ });
    expect(screen.getByText('Vystavení faktury za mě vybráno')).toBeVisible();
    expect(screen.getAllByLabelText('Poznámka k celému výkazu')[0]).toHaveValue('Moje poznámka');
    expect(preferenceRpc).toHaveBeenLastCalledWith('set_crew_invoice_preference', { p_self_billing: true, p_timelog_ids: [id(21), id(22)] });
    fireEvent.click(change);
    fireEvent.click(screen.getByRole('button', { name: 'Zrušit výběr' }));
    expect(await screen.findByRole('button', { name: 'Vystavit fakturu za mě' })).toBeEnabled();
    expect(preferenceRpc).toHaveBeenLastCalledWith('set_crew_invoice_preference', { p_self_billing: false, p_timelog_ids: [id(21), id(22)] });
    expect(h.write.mock.calls.some(([command]) => command.kind === 'submit')).toBe(false);
  });

  it('keeps an unconfirmed preference editable after a network failure and retries the same choice', async () => {
    readInvoice.mockResolvedValue(recipient);
    preferenceRpc.mockReset().mockResolvedValueOnce({ data: false }).mockRejectedValueOnce(new Error('private reason')).mockResolvedValueOnce({ data: true });
    setup(data(), 'crew', 'supabase');
    review();
    const choose = await screen.findByRole('button', { name: 'Vystavit fakturu za mě' });
    await waitFor(() => expect(choose).toBeEnabled());
    fireEvent.click(choose);
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit výběr' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Uložení výběru se nepodařilo ověřit.');
    expect(screen.queryByText('private reason')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdit výběr' }));
    expect(await screen.findByText('Vystavení faktury za mě vybráno')).toBeVisible();
    expect(preferenceRpc.mock.calls[2]).toEqual(preferenceRpc.mock.calls[1]);
  });

  it('rechecks the stored value after leaving an inconclusive write and shows an unknown rate without inventing an amount', async () => {
    readInvoice.mockResolvedValue(recipient);
    preferenceRpc.mockReset().mockResolvedValueOnce({ data: true }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: false });
    const value = data();
    value.contractor.hasKnownRate = false;
    setup(value, 'crew', 'supabase');
    review();
    fireEvent.click(await screen.findByRole('button', { name: /Změnit výběr/ }));
    expect(screen.getByText('Předběžná částka bez DPH').parentElement).toHaveTextContent('Po schválení hodin');
    fireEvent.click(screen.getByRole('button', { name: 'Zrušit výběr' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Uložení výběru se nepodařilo ověřit.');
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na souhrn výkazu' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Vystavit fakturu za mě' })).toBeEnabled());
    expect(preferenceRpc).toHaveBeenLastCalledWith('get_crew_invoice_preference', { p_timelog_ids: [id(21), id(22)] });
    expect(screen.getByRole('button', { name: 'Odeslat ke schválení' })).toBeEnabled();
  });

  it('captures one PDF on submit and replays its exact contents after an inconclusive submit', async () => {
    readInvoice.mockResolvedValue(recipient);
    const h = setup(data(), 'crew', 'supabase', true);
    review();
    h.write.mockRejectedValueOnce(new ShiftWorkflowError('ambiguous', 'Nejistý výsledek'));
    fireEvent.click(await screen.findByRole('button', { name: 'Přiložit vlastní PDF' }));
    expect(screen.getByText('Produkční odběratel')).toBeInTheDocument();
    const file = pdf(); fillInvoice(file);
    expect(await screen.findByRole('heading', { name: 'Přiložit vlastní PDF' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Odeslat ke schválení' })).not.toBeInTheDocument();
    const attach = screen.getByRole('button', { name: 'Přiložit k výkazu' });
    await waitFor(() => expect(attach).toBeEnabled());
    fireEvent.click(attach);
    expect(screen.getByRole('heading', { name: 'Souhrn výkazu' })).toBeVisible();
    expect(h.write).not.toHaveBeenCalled();
    submit();
    const retry = await screen.findByRole('button', { name: 'Opakovat stejný požadavek' });
    expect(screen.getByRole('button', { name: file.name })).toBeDisabled();
    const [hours, , invoice] = h.write.mock.calls[0];
    expect(hours).toMatchObject({ kind: 'submit', timelogs: [{ id: id(21) }, { id: id(22) }] });
    expect(invoice).toMatchObject({ kind: 'replace', file, customerId: id(80), invoiceNumber: 'FA-3',
      issueDate: '2026-09-29', dueDate: '2026-10-13', totalAmount: '1200.50', requestId: expect.any(String) });
    fireEvent.click(retry);
    await waitFor(() => expect(h.write).toHaveBeenCalledTimes(2));
    expect(h.write.mock.calls[1][0]).toEqual(hours);
    expect(h.write.mock.calls[1][2]).toEqual(invoice);
  });

  it('carries the gross and explicit taxable day when attaching a VAT original', async () => {
    readInvoice.mockResolvedValue(recipient);
    const h = setup(data(), 'crew', 'supabase');
    review();
    fireEvent.click(await screen.findByRole('button', { name: 'Přiložit vlastní PDF' }));
    fillInvoice(pdf());
    fireEvent.click(screen.getByRole('checkbox', { name: /Doklad s .* DPH/ }));
    fireEvent.change(screen.getByLabelText(/Datum uskutečnění zdanitelného plnění/), { target: { value: '2026-09-28' } });
    const attach = screen.getByRole('button', { name: 'Přiložit k výkazu' });
    await waitFor(() => expect(attach).toBeEnabled());
    fireEvent.click(attach);
    submit();
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
    expect(h.write.mock.calls[0][2]).toMatchObject({ kind: 'replace', totalAmount: '1200.50', taxableSupplyDate: '2026-09-28' });
  });

  it('shows unavailable attachment support while preserving ordinary report submission', async () => {
    readInvoice.mockRejectedValue(new Error('private backend detail'));
    const h = setup(data(), 'crew', 'supabase');
    review();
    fireEvent.click(await screen.findByRole('button', { name: 'Přiložit vlastní PDF' }));
    expect(await screen.findByText(/Přílohu se nepodařilo načíst/)).toBeInTheDocument();
    expect(screen.queryByText('private backend detail')).not.toBeInTheDocument();
    submit();
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
    expect(h.write.mock.calls[0][2]).toBeUndefined();
  });

  it('keeps a returned PDF through note edits unless the crew member explicitly removes it', async () => {
    readInvoice.mockResolvedValue(attached);
    const value = data(); value.context.timelogs.forEach((t) => { t.status = 'rejected'; });
    const first = setup(value, 'crew', 'supabase');
    editNote('Opravená poznámka');
    expect(await screen.findByText(/2026-17/)).toBeInTheDocument();
    submit();
    await waitFor(() => expect(first.write).toHaveBeenCalledOnce());
    expect(first.write.mock.calls[0][2]).toBeUndefined();
    first.unmount();
    const second = setup(value, 'crew', 'supabase');
    review();
    fireEvent.click(await screen.findByRole('button', { name: 'Odebrat přílohu' }));
    submit();
    await waitFor(() => expect(second.write).toHaveBeenCalledOnce());
    expect(second.write.mock.calls[0][2]).toEqual({ kind: 'remove' });
  });

  it('shows the submitted PDF only for the frozen round while approval is pending', async () => {
    readInvoice.mockResolvedValue(attached);
    const value = data(); value.context.timelogs[0].status = 'pending_ch';
    value.context.activeRound = { id: id(40), workflowId: id(10), contractorProfileId: id(3), status: 'pending_ch',
      eventIds: [id(31)], timelogIds: [id(21)], note: '', updatedAt: time };
    setup(value, 'crew', 'supabase');
    expect(await screen.findByText('Příloha čeká na schválení hodin.')).toBeInTheDocument();
    expect(readInvoice).toHaveBeenLastCalledWith([id(21)], expect.any(Function));
    expect(screen.queryByRole('button', { name: 'Odebrat přílohu' })).not.toBeInTheDocument();
  });

  it('rejects oversized PDFs while letting the crew member cancel the selection and send hours', async () => {
    readInvoice.mockResolvedValue(recipient);
    const h = setup(data(), 'crew', 'supabase');
    review();
    fireEvent.click(await screen.findByRole('button', { name: 'Přiložit vlastní PDF' }));
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'velka.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Originál faktury PDF'), { target: { files: [file] } });
    expect(within(screen.getByRole('region', { name: 'Vlastní faktura' })).getByRole('alert')).toHaveTextContent('do 5 MiB');
    expect(screen.queryByLabelText('Číslo originální faktury')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Přiložit k výkazu' })).toBeDisabled();
    expect(h.write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Zpět na souhrn výkazu' }));
    submit();
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
    expect(h.write.mock.calls[0][2]).toBeUndefined();
  });

  it.each([true, false])('disables new upload when standing consent or an unresolved recipient precludes it (consent=%s)', async (consent) => {
    readInvoice.mockResolvedValue({ ...recipient, eligible: false, ...(consent ? {} : { customer_id: null, customer_name: null }) });
    const h = setup(data(), 'crew', 'supabase');
    review();
    await waitFor(() => expect(screen.queryByText('Načítání údajů k příloze…')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Přiložit vlastní PDF' })).not.toBeInTheDocument();
    if (!consent) expect(screen.getByText(/nelze jednoznačně určit odběratele/)).toBeInTheDocument();
    submit();
    await waitFor(() => expect(h.write).toHaveBeenCalledOnce());
  });

  it('ignores a pending attachment lookup after the editor changes owner in StrictMode', async () => {
    let finishOld: (value: typeof attached) => void;
    readInvoice.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; })).mockResolvedValue(recipient);
    const value = data();
    const session = createShiftEvidenceSession({ context: value.context, role: 'crew', write: vi.fn(), assertCurrent: () => {} });
    const view = (user: string) => <StrictMode><SharedTimelogEditor source="supabase" data={value} role="crew" session={session}
      actorProfileId={id(3)} actorUserId={user} editorSessionKey={user} onClose={vi.fn()} onReload={vi.fn()} /></StrictMode>;
    const editor = render(view(id(4)));
    review();
    await waitFor(() => expect(finishOld).toBeTypeOf('function'));
    const retiredAssert = readInvoice.mock.calls[0][1];
    editor.rerender(view(id(5)));
    await act(async () => { finishOld(attached); });
    expect(retiredAssert).toThrow('Přístup k evidenci se změnil.');
    expect(screen.queryByText(/2026-17/)).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Přiložit vlastní PDF' })).toBeInTheDocument();
  });
});
