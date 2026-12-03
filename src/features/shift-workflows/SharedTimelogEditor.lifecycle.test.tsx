import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { Contractor, Event, Timelog } from '../../types';
import { canonicalizeLocalShiftData, createLocalShiftWorkflowStore, localShiftWorkflowId, type LocalShiftData } from './shift-workflows.local';
import { resolveShiftWorkflowContext } from './shift-workflows.model';
import { createShiftBatchWriter } from './shift-workflows.batch-gateway';
import { createShiftEvidenceSession } from './shift-evidence-session';
import type { ShiftWorkflowScope } from './shift-workflows.contract';
import SharedTimelogEditor from './SharedTimelogEditor';

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('completes the real shared crew → CH correction → crew confirmation → CH handoff → COO approval UI without invoicing', async () => {
  const crew: ShiftWorkflowScope = { source: 'local', role: 'crew', profileId: id(1), userId: id(11) };
  const ch: ShiftWorkflowScope = { source: 'local', role: 'crewhead', profileId: id(2), userId: id(12) };
  const coo: ShiftWorkflowScope = { source: 'local', role: 'coo', profileId: id(3), userId: id(13) };
  const data: LocalShiftData = {
    events: [1, 2, 3].map((n) => ({ id: n, name: ['Přípravy', 'Instalace', 'Nepřiřazený deinstal'][n - 1], job: 'JOB',
      startDate: '2026-09-29', endDate: '2026-09-29', contactProfileId: coo.profileId, allowApproverTimelogEdits: true, showDayTypes: true, mealAllowanceEnabled: true }) as Event),
    timelogs: [1, 2, 3].map((n) => ({ id: n, eid: n, contractorProfileId: crew.profileId!, status: 'draft', km: 0, note: '',
      days: [{ id: id(100 + n), d: '2026-09-29', f: '08:00', t: '16:00', type: 'pripravy', note: '', meals: ['obed'], meal: 'obed' }] }) as Timelog),
    eventCrewAssignments: [1, 2].map((n) => ({ eventId: n, contractorProfileId: crew.profileId!, name: 'Test Crew' })),
    invoices: [], contractors: [crew, ch, coo].map((actor, n) => ({ id: n, profileId: actor.profileId, userId: actor.userId, name: 'Test Crew', rate: 300 }) as Contractor),
  };
  const store = createLocalShiftWorkflowStore(() => data, { workflows: [{ id: id(20),
    eventIds: [1, 2, 3].map((n) => localShiftWorkflowId('event', n)), updatedAt: '2026-09-29T08:00:00Z' }] },
  { commitTimelogs: (reports) => { data.timelogs = reports; } });
  const writer = createShiftBatchWriter({ client: null, localWrite: (scope, command) => store.executeBatch(scope, command) });
  const open = (scope: ShiftWorkflowScope, anchor: number) => {
    const canonical = canonicalizeLocalShiftData(data);
    const snapshot = store.read(scope);
    const context = resolveShiftWorkflowContext({ anchorEventId: localShiftWorkflowId('event', anchor), contractorProfileId: crew.profileId!,
      workflows: snapshot.workflows, rounds: snapshot.rounds, assignments: canonical.eventCrewAssignments,
      events: canonical.events, timelogs: canonical.timelogs });
    if (!context) throw new Error('Expected an assigned shared context');
    const session = createShiftEvidenceSession({ context, role: scope.role, actorProfileId: scope.profileId, actorUserId: scope.userId, events: canonical.events, assertCurrent: () => {}, write: (command, current) => writer(scope, command, current) });
    const view = render(<SharedTimelogEditor source={scope.source} data={{ context, openedEventId: localShiftWorkflowId('event', anchor), legacy: false, contractor: data.contractors![0], events: canonical.events.filter((event) => context.eventIds.includes(event.supabaseId)) }}
      role={scope.role} session={session} editorSessionKey={`${scope.role}:${anchor}`} actorProfileId={scope.profileId} actorUserId={scope.userId}
      onClose={() => {}} onReload={() => {}} />);
    return { session, close: () => { view.unmount(); session.dispose(); } };
  };
  const currentStatus = () => data.timelogs.slice(0, 2).map((report) => report.status);
  let editor = open(crew, 2);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.queryByText('Nepřiřazený deinstal')).not.toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Směna' })).toHaveValue(localShiftWorkflowId('event', 2));
  fireEvent.change(screen.getByRole('combobox', { name: 'Směna' }), { target: { value: localShiftWorkflowId('event', 1) } });
  fireEvent.change(screen.getByLabelText('Ujeté kilometry'), { target: { value: '30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Doplňte typ auta a ujeté kilometry');
  fireEvent.change(screen.getByLabelText('Typ auta'), { target: { value: 'company' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
  expect(currentStatus()).toEqual(['draft', 'draft']);
  const summary = within(screen.getByRole('region', { name: 'Instalace' }));
  fireEvent.click(summary.getByRole('button', { name: /^Upravit den/ }));
  expect(screen.getByLabelText('Od')).toHaveValue('08:00');
  fireEvent.change(screen.getByLabelText('Do'), { target: { value: '17:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat výkaz' }));
  expect(screen.getByText('08:00–17:00')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Odeslat ke schválení' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_ch', 'pending_ch']));
  expect(await screen.findByText('Výkaz odeslán ke kontrole')).toBeVisible();
  expect(screen.getAllByRole('table')).toHaveLength(2);
  expect(data.timelogs[0].travel).toEqual([{ date: '2026-09-29', km: 30, vehicle: 'company' }]);
  const roundId = store.read(crew).rounds[0].id;
  editor.close();

  editor = open(ch, 1);
  expect(screen.getByRole('heading', { name: 'Kontrola výkazu' })).toBeInTheDocument();
  expect(screen.queryAllByLabelText('Ujeté kilometry')).toHaveLength(0);
  expect(screen.getByText('08:00–16:00')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Upravovaná směna' }), { target: { value: localShiftWorkflowId('event', 2) } });
  const chFields = within(screen.getByRole('region', { name: 'Instalace' }));
  fireEvent.change(chFields.getByLabelText('Ujeté kilometry'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Doplňte typ auta a ujeté kilometry');
  fireEvent.change(chFields.getByLabelText('Typ auta'), { target: { value: 'personal' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
  expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Důvod úpravy pro crew'), { target: { value: 'Doplněno cestovné instalace' } });
  fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_crew_confirmation', 'pending_crew_confirmation']));
  editor.close();

  editor = open(crew, 1);
  expect(screen.getByRole('heading', { name: 'Potvrzení změn' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Potvrdit a odeslat celé kolo' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_ch', 'pending_ch']));
  expect(store.read(crew).rounds[0].id).toBe(roundId);
  editor.close();

  editor = open(ch, 2);
  fireEvent.click(screen.getByRole('button', { name: 'Předat celé kolo ke schválení' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_coo', 'pending_coo']));
  editor.close();

  editor = open(coo, 1);
  expect(screen.queryAllByLabelText('Ujeté kilometry')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Schválit celé kolo' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Upravovaná směna' }), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.change(within(screen.getByRole('region', { name: 'Instalace' })).getByLabelText('Ujeté kilometry'), { target: { value: '20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
  expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Důvod úpravy pro crew'), { target: { value: 'Oprava cestovného' } });
  fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_crew_confirmation', 'pending_crew_confirmation']));
  editor.close();
  editor = open(crew, 1);
  fireEvent.click(screen.getByRole('button', { name: 'Nesouhlasím se změnou' }));
  fireEvent.change(screen.getByLabelText('Důvod nesouhlasu'), { target: { value: 'Prosím ověřit druhou cestu.' } });
  fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Odeslat nesouhlas' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_coo', 'pending_coo']));
  expect(data.timelogs[1].travel).toEqual([{ date: '2026-09-29', km: 20, vehicle: 'personal' }]);
  expect(data.timelogs[1].reviewNote).toContain('Oprava cestovného\nCrew: Prosím ověřit druhou cestu.');
  editor.close();
  editor = open(coo, 1);
  expect(screen.getAllByText('Nesouhlas Crew').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Schválit celé kolo' })).not.toBeInTheDocument();
  expect(data.timelogs[1].crewDisputedAt).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Upravit výkaz' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Upravovaná směna' }), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.change(within(screen.getByRole('region', { name: 'Instalace' })).getByLabelText('Ujeté kilometry'), { target: { value: '22' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zkontrolovat úpravy' }));
  expect(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Důvod úpravy pro crew'), { target: { value: 'Doplněna druhá cesta.' } });
  fireEvent.change(screen.getByLabelText('Dotčená směna'), { target: { value: localShiftWorkflowId('event', 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Odeslat k potvrzení Crew' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_crew_confirmation', 'pending_crew_confirmation']));
  editor.close();
  editor = open(crew, 1);
  expect(screen.getByRole('heading', { name: 'Potvrzení změn' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Potvrdit a odeslat celé kolo' }));
  await waitFor(() => expect(currentStatus()).toEqual(['pending_coo', 'pending_coo']));
  editor.close();
  editor = open(coo, 1);
  fireEvent.click(screen.getByRole('button', { name: 'Schválit celé kolo' }));
  await waitFor(() => expect(currentStatus()).toEqual(['approved', 'approved']));
  expect(data.timelogs[2].status).toBe('draft');
  expect(data.invoices).toEqual([]);
  editor.close();
}, 15_000);
