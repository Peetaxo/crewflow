import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '../app/providers/useAuth';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog';
import { Client, Project, ReceiptItem, Role, Timelog } from '../types';
import { NAV_BY_ROLE } from '../constants';
import { useIsMobile } from '../hooks/use-mobile';
import { deleteCrew } from '../features/crew/services/crew.service';
import { deleteEvent } from '../features/events/services/events.service';
import { deleteProject } from '../features/projects/services/projects.service';
import { deleteClient } from '../features/clients/services/clients.service';
import { deleteReceipt } from '../features/receipts/services/receipts.service';
import { loadPersistedUiSession, readPersistedUiSession, savePersistedUiSession, type PersistedUiSessionState } from './ui-session-storage';
import { loadUiPreferences, saveUiPreferences } from './ui-preferences-storage';
import { AppContext, type AppContextType, type DeleteConfirmData, type SelectedEventId } from './app-context';
import { billingStatementNotificationId, type NotificationTarget } from '../features/notifications/contract';
import { getTimelogs } from '../features/timelogs/services/timelogs.service';
import { getReceipts } from '../features/receipts/services/receipts.service';

// Both home routes represent one mobile Overview, including after session restore.
const resolveCurrentTab = (tab: string, role: Role, isMobile: boolean): string => (
  isMobile && (tab === 'dashboard' || tab === 'my-shifts') ? NAV_BY_ROLE[role][0] : tab
);

const normalizeUiSessionState = (
  state: PersistedUiSessionState,
  role: Role | null,
): PersistedUiSessionState => {
  const normalizedState: PersistedUiSessionState = { ...state };

  if (role) {
    const allowedTabs = NAV_BY_ROLE[role];
    if (normalizedState.currentTab !== 'settings' && !allowedTabs.includes(normalizedState.currentTab)) {
      normalizedState.currentTab = allowedTabs[0];
    }
  }

  if (normalizedState.currentTab !== 'crew') {
    normalizedState.selectedContractorProfileId = null;
  }

  if (normalizedState.currentTab !== 'events') {
    normalizedState.selectedEventId = null;
    normalizedState.eventTab = 'overview';
  }

  if (normalizedState.currentTab !== 'projects') {
    normalizedState.selectedProjectIdForStats = null;
  }

  if (normalizedState.currentTab !== 'clients') {
    normalizedState.selectedClientIdForStats = null;
  }

  return normalizedState;
};

type EvidenceActivation = { active: boolean; scopeKey: string; ready: boolean };

/** Mask the old editor during render, then retire its state and async callbacks. */
function useScopedPrivateState<T>(scopeKey: string, ready: boolean) {
  const activation = useMemo<EvidenceActivation>(() => ({ active: false, scopeKey, ready }), [scopeKey, ready]);
  const activeRef = useRef<EvidenceActivation | null>(null);
  const [state, setState] = useState<{ activation: EvidenceActivation; value: T | null } | null>(null);

  useLayoutEffect(() => {
    activation.active = activation.ready;
    activeRef.current = activation;
    setState(null);
    return () => {
      activation.active = false;
      if (activeRef.current === activation) activeRef.current = null;
    };
  }, [activation]);

  const setValue = useCallback((next: T | null) => {
    if (!activation.active || activeRef.current !== activation) return;
    setState((current) => {
      if (!activation.active || activeRef.current !== activation) return current;
      return { activation, value: next };
    });
  }, [activation]);

  const value = ready && state?.activation === activation ? state.value : null;
  const isActive = useCallback(() => activation.active && activeRef.current === activation, [activation]);
  return [value, setValue, isActive] as const;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const {
    isAuthRequired, isLoading: isAuthLoading, role: authRole,
    isAuthenticated, isRoleSwitching, currentUserId, currentProfileId,
  } = useAuth();
  const isMobile = useIsMobile();
  const initialUiPreferences = useMemo(() => loadUiPreferences(), []);
  const persistedUiSession = useMemo(() => readPersistedUiSession(), []);
  useLayoutEffect(() => {
    // Scrub before paint, but never mutate storage from a repeatable initializer.
    loadPersistedUiSession();
  }, []);
  const shouldDeferUiRestore = isAuthRequired && isAuthLoading && Boolean(persistedUiSession);
  const pendingDeferredUiSession = useRef<PersistedUiSessionState | null>(shouldDeferUiRestore ? persistedUiSession : null);
  const initialUiSession = useMemo(
    () => (shouldDeferUiRestore
      ? null
      : (persistedUiSession ? normalizeUiSessionState(persistedUiSession, authRole ?? null) : null)),
    [authRole, persistedUiSession, shouldDeferUiRestore],
  );
  const skipInitialSearchReset = useRef(false);
  const initialRole = authRole ?? 'crewhead';
  const [darkMode, setDarkMode] = useState(initialUiPreferences?.darkMode ?? false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialUiPreferences?.sidebarCollapsed ?? false);
  const [role, setRole] = useState<Role>(initialRole);
  const [requestedTab, setCurrentTabState] = useState(
    initialUiSession?.currentTab ?? NAV_BY_ROLE[initialRole][0],
  );
  const currentTab = resolveCurrentTab(requestedTab, role, isMobile);
  const previousTab = useRef(currentTab);
  const [navigationGuardMessage, setNavigationGuardMessage] = useState<string | null>(null);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [settingsSection, setSettingsSection] = useState<'menu' | 'profile' | 'appearance' | 'billing' | 'notifications'>('menu');
  const pendingNotification = useRef<{target:NotificationTarget;scope:string}|null>(null);
  const [searchQuery, setSearchQuery] = useState(initialUiSession?.searchQuery ?? '');
  const [timelogFilter, setTimelogFilter] = useState(initialUiSession?.timelogFilter ?? 'inbox');
  const [projectFilter, setProjectFilter] = useState(initialUiSession?.projectFilter ?? 'all');

  const [selectedContractorProfileId, setSelectedContractorProfileId] = useState<string | null>(initialUiSession?.selectedContractorProfileId ?? null);
  const [selectedEventId, setSelectedEventId] = useState<SelectedEventId | null>(initialUiSession?.selectedEventId ?? null);
  const [selectedProjectIdForStats, setSelectedProjectIdForStats] = useState<string | null>(initialUiSession?.selectedProjectIdForStats ?? null);
  const [selectedClientIdForStats, setSelectedClientIdForStats] = useState<number | null>(initialUiSession?.selectedClientIdForStats ?? null);

  const evidenceScopeKey = JSON.stringify([isAuthRequired, currentUserId, currentProfileId, authRole, role]);
  const evidenceReady = !isAuthRequired || (
    isAuthenticated && !isAuthLoading && !isRoleSwitching
    && Boolean(currentUserId && currentProfileId && authRole) && authRole === role
  );
  const [timelogEditor, setTimelogEditor] = useScopedPrivateState<{ report: Timelog; date?: string }>(evidenceScopeKey, evidenceReady);
  const editingTimelog = timelogEditor?.report ?? null;
  const setEditingTimelog = useCallback((report: Timelog | null, date?: string) => {
    setTimelogEditor(report ? { report, date } : null);
  }, [setTimelogEditor]);
  const [editingProject, setEditingProject] = useScopedPrivateState<Project>(evidenceScopeKey, evidenceReady);
  const [editingReceipt, setEditingReceipt] = useScopedPrivateState<ReceiptItem>(evidenceScopeKey, evidenceReady);
  const [editingClient, setEditingClient] = useScopedPrivateState<Client>(evidenceScopeKey, evidenceReady);
  const [deleteConfirm, setDeleteConfirm, isDeleteScopeActive] = useScopedPrivateState<DeleteConfirmData>(evidenceScopeKey, evidenceReady);
  const [notificationFocus, setNotificationFocus] = useScopedPrivateState<{ tab: string; elementId: string }>(evidenceScopeKey, evidenceReady);
  const [eventTab, setEventTab] = useState<string>(initialUiSession?.eventTab ?? 'overview');
  const [eventsViewMode, setEventsViewMode] = useState<'list' | 'calendar'>(initialUiSession?.eventsViewMode ?? 'list');
  const [eventsCalendarMode, setEventsCalendarMode] = useState<'month' | 'week'>(initialUiSession?.eventsCalendarMode ?? 'month');
  const [eventsFilter, setEventsFilter] = useState<'upcoming' | 'past' | 'all'>(initialUiSession?.eventsFilter ?? 'all');
  const [approvalEventId, setApprovalEventId] = useState<number | string | null>(null);
  const [eventListDate, setEventListDate] = useState<string | null>(null);
  const [eventsCalendarDate, setEventsCalendarDate] = useState<string>(initialUiSession?.eventsCalendarDate ?? '');

  const navigateToTab = useCallback((tab: string) => {
    if (tab === 'timelogs' || tab === 'my-timelogs' || tab === 'approvals') {
      setTimelogFilter('inbox');
      setSearchQuery('');
    }
    setCurrentTabState(tab);
  }, []);

  const setCurrentTab = useCallback((tab: string) => {
    pendingNotification.current=null;
    setNotificationFocus(null);
    if (navigationGuardMessage && tab !== currentTab) {
      setPendingTab(tab);
      return;
    }

    navigateToTab(tab);
  }, [currentTab, navigationGuardMessage, navigateToTab, setNotificationFocus]);

  const applyNotificationTarget = (target:NotificationTarget) => {
    if(!NAV_BY_ROLE[role].includes(target.tab)) {
      toast.info('Pro vyřízení tohoto upozornění přepněte do příslušné pracovní role.');
      return;
    }
    setCurrentTabState(target.tab);
    setSearchQuery(''); setTimelogFilter('all'); setProjectFilter('all');
    setSelectedContractorProfileId(null);setSelectedProjectIdForStats(null);setSelectedClientIdForStats(null);
    setSelectedEventId(target.eventId??null);setEventTab(target.eventTab??'overview');
    if(target.timelogId) {
      const timelog=getTimelogs().find(t=>t.supabaseId===target.timelogId);
      if(timelog) setEditingTimelog(timelog);
      else toast.info('Výkaz už nemusí být dostupný. Zobrazujeme aktuální přehled.');
    }
    if(target.receiptId) {
      const receipt=getReceipts().find(r=>r.supabaseId===target.receiptId);
      if(receipt) setEditingReceipt(receipt);
    }
    if (target.billingStatementId) {
      setNotificationFocus({ tab: target.tab, elementId: billingStatementNotificationId(target.billingStatementId) });
    } else if (target.invoiceId) {
      setNotificationFocus({ tab: target.tab, elementId: `notification-invoice-${target.invoiceId}` });
    }
  };
  const openNotificationTarget = (target:NotificationTarget) => {
    setNotificationFocus(null);
    if(navigationGuardMessage) {
      pendingNotification.current={target,scope:evidenceScopeKey};setPendingTab(target.tab);return;
    }
    applyNotificationTarget(target);
  };

  useLayoutEffect(() => {
    if (!notificationFocus || notificationFocus.tab !== currentTab) return;
    const focusTarget = () => {
      const node = document.getElementById(notificationFocus.elementId);
      if (!node || node.closest('[aria-hidden="true"], [inert]')) return false;
      // Old notifications may point at cards now enclosed in the invoice history.
      for (let details = node.parentElement?.closest('details'); details; details = details.parentElement?.closest('details')) {
        details.open = true;
      }
      node.focus({ preventScroll: true });
      if (document.activeElement !== node) return false;
      node.scrollIntoView?.({ block: 'center' });
      return true;
    };
    if (focusTarget()) return;
    const observer = new MutationObserver(() => { if (focusTarget()) observer.disconnect(); });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-hidden', 'inert'] });
    return () => observer.disconnect();
  }, [currentTab, notificationFocus]);

  useEffect(() => {
    if (previousTab.current === currentTab) return;
    previousTab.current = currentTab;
    if (skipInitialSearchReset.current) {
      skipInitialSearchReset.current = false;
      return;
    }
    setSearchQuery('');
  }, [currentTab]);

  useEffect(() => {
    if (currentTab !== 'crew') setSelectedContractorProfileId(null);
    if (currentTab !== 'events') {
      setSelectedEventId(null);
      setEventTab('overview');
    }
    if (currentTab !== 'projects') setSelectedProjectIdForStats(null);
    if (currentTab !== 'clients') setSelectedClientIdForStats(null);
  }, [currentTab]);

  useEffect(() => {
    if (isAuthRequired && isAuthLoading) {
      return;
    }

    const allowedTabs = NAV_BY_ROLE[role];
    if (currentTab !== 'settings' && !allowedTabs.includes(currentTab)) {
      setCurrentTabState(allowedTabs[0]);
    }
  }, [currentTab, isAuthLoading, isAuthRequired, role]);

  useEffect(() => {
    if (isAuthRequired && authRole && authRole !== role) {
      setRole(authRole);
    }
  }, [authRole, isAuthRequired, role]);

  useEffect(() => {
    if (pendingDeferredUiSession.current && (!isAuthRequired || !isAuthLoading)) {
      const restoredState = normalizeUiSessionState(
        pendingDeferredUiSession.current,
        authRole ?? role ?? null,
      );

      const restoredTab = resolveCurrentTab(restoredState.currentTab, authRole ?? role, isMobile);
      skipInitialSearchReset.current = restoredTab !== currentTab;
      setCurrentTabState(restoredTab);
      setSearchQuery(restoredState.searchQuery);
      setTimelogFilter(restoredState.timelogFilter);
      setProjectFilter(restoredState.projectFilter);
      setSelectedContractorProfileId(restoredState.selectedContractorProfileId);
      setSelectedEventId(restoredState.selectedEventId);
      setSelectedProjectIdForStats(restoredState.selectedProjectIdForStats);
      setSelectedClientIdForStats(restoredState.selectedClientIdForStats);
      setEventTab(restoredState.eventTab);
      setEventsViewMode(restoredState.eventsViewMode);
      setEventsCalendarMode(restoredState.eventsCalendarMode);
      setEventsFilter(restoredState.eventsFilter);
      setApprovalEventId(null);
      setEventListDate(null);
      setEventsCalendarDate(restoredState.eventsCalendarDate);
      pendingDeferredUiSession.current = null;
    }
  }, [authRole, currentTab, isAuthLoading, isAuthRequired, isMobile, role]);

  useEffect(() => {
    saveUiPreferences({ darkMode, sidebarCollapsed });
  }, [darkMode, sidebarCollapsed]);

  useEffect(() => {
    if (
      pendingDeferredUiSession.current
      || (isAuthRequired && isAuthLoading)
      || (isAuthRequired && authRole && authRole !== role)
    ) {
      return;
    }

    savePersistedUiSession(normalizeUiSessionState({
      currentTab,
      searchQuery,
      timelogFilter,
      projectFilter,
      selectedContractorProfileId,
      selectedEventId,
      selectedProjectIdForStats,
      selectedClientIdForStats,
      eventTab,
      eventsViewMode,
      eventsCalendarMode,
      eventsFilter,
      eventsCalendarDate,
      editingTimelog: null,
      editingReceipt,
      editingProject,
      editingClient,
    }, role));
  }, [
    authRole,
    currentTab,
    searchQuery,
    timelogFilter,
    projectFilter,
    selectedContractorProfileId,
    selectedEventId,
    selectedProjectIdForStats,
    selectedClientIdForStats,
    eventTab,
    eventsViewMode,
    eventsCalendarMode,
    eventsFilter,
    eventsCalendarDate,
    editingReceipt,
    editingProject,
    editingClient,
    isAuthLoading,
    isAuthRequired,
    role,
  ]);

  const handleDelete = useCallback(async () => {
    if (!deleteConfirm || !isDeleteScopeActive()) return;
    const { type, id } = deleteConfirm;

    try {
      switch (type) {
        case 'client':
          await deleteClient(Number(id));
          break;
        case 'project':
          await deleteProject(String(id));
          break;
        case 'event':
          await deleteEvent(id);
          break;
        case 'crew':
          await deleteCrew(Number(id));
          break;
        case 'receipt':
          await deleteReceipt(Number(id));
          break;
      }

      if (!isDeleteScopeActive()) return;
      setDeleteConfirm(null);
      toast.success(`${deleteConfirm.name} smazano.`);
    } catch (error) {
      if (!isDeleteScopeActive()) return;
      toast.error(error instanceof Error ? error.message : 'Nepodarilo se polozku smazat.');
    }
  }, [deleteConfirm, isDeleteScopeActive, setDeleteConfirm]);

  const value: AppContextType = {
    darkMode, setDarkMode,
    sidebarCollapsed, setSidebarCollapsed,
    role, setRole,
    currentTab, setCurrentTab,
    setNavigationGuardMessage,
    openNotificationTarget,
    notificationFocus,
    settingsSection, setSettingsSection,
    searchQuery, setSearchQuery,
    timelogFilter, setTimelogFilter,
    projectFilter, setProjectFilter,
    selectedContractorProfileId, setSelectedContractorProfileId,
    selectedEventId, setSelectedEventId,
    selectedProjectIdForStats, setSelectedProjectIdForStats,
    selectedClientIdForStats, setSelectedClientIdForStats,
    editingTimelog, setEditingTimelog, editingTimelogDate: timelogEditor?.date,
    editingProject, setEditingProject,
    editingReceipt, setEditingReceipt,
    editingClient, setEditingClient,
    deleteConfirm, setDeleteConfirm,
    eventTab, setEventTab,
    eventsViewMode, setEventsViewMode,
    eventsCalendarMode, setEventsCalendarMode,
    eventsFilter, setEventsFilter,
    approvalEventId, setApprovalEventId, eventListDate, setEventListDate, eventsCalendarDate, setEventsCalendarDate,
    handleDelete,
  };

  return (
    <AppContext.Provider value={value}>
      {children}
      <AlertDialog open={pendingTab !== null} onOpenChange={(open) => { if (!open) {setPendingTab(null);pendingNotification.current=null;} }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rozpracovane zmeny se neulozi</AlertDialogTitle>
            <AlertDialogDescription>
              {navigationGuardMessage ?? 'Pokud ted odejdes, neulozene zmeny se ztrati.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Zustat</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingTab) {
                  setNavigationGuardMessage(null);
                  if(pendingNotification.current?.scope===evidenceScopeKey) applyNotificationTarget(pendingNotification.current.target);
                  else if(!pendingNotification.current) navigateToTab(pendingTab);
                }
                pendingNotification.current=null;
                setPendingTab(null);
              }}
            >
              Odejit bez ulozeni
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppContext.Provider>
  );
}
