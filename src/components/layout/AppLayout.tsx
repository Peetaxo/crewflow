import React from 'react';
import { AnimatePresence } from 'framer-motion';
import CrewGettingStartedGate from '../../features/onboarding/CrewGettingStartedGate';
import { useAppContext } from '../../context/useAppContext';
import { useIsMobile } from '../../hooks/use-mobile';
import Sidebar from './Sidebar';
import AppDataFreshness from './AppDataFreshness';
import MobileCrewNav from './MobileCrewNav';
import type { Role } from '../../types';
import { useNavBadgeCounts } from './useNavBadgeCounts';
import { NotificationsProvider } from '../../features/notifications/NotificationsProvider';
import { NotificationCenter,NotificationBell } from '../../features/notifications/NotificationCenter';

import DashboardView from '../../views/DashboardView';
import MyShiftsView from '../../views/MyShiftsView';
import ClientsView from '../../views/ClientsView';
import ProjectsView from '../../views/ProjectsView';
import EventsView from '../../views/EventsView';
import CrewView from '../../views/CrewView';
import TimelogsView from '../../views/TimelogsView';
import InvoicesView from '../../views/InvoicesView';
import ReceiptsView from '../../views/ReceiptsView';
import RecruitmentView from '../../views/RecruitmentView';
import FleetView from '../../views/FleetView';
import WarehouseView from '../../views/WarehouseView';
import SettingsView from '../../views/SettingsView';

import TimelogEditModal from '../modals/TimelogEditModal';
import ProjectEditModal from '../modals/ProjectEditModal';
import ClientEditModal from '../modals/ClientEditModal';
import ReceiptEditModal from '../modals/ReceiptEditModal';
import DeleteConfirmModal from '../modals/DeleteConfirmModal';


function MobileNavigation({ role, hidden }: { role: Role; hidden: boolean }) {
  const badgeCounts = useNavBadgeCounts();
  return hidden ? null : <MobileCrewNav badgeCounts={badgeCounts} role={role} />;
}

const AppLayoutContent: React.FC = () => {
  const {
    darkMode,
    currentTab,
    role,
    selectedEventId,
    selectedProjectIdForStats,
  } = useAppContext();
  const isMobile = useIsMobile();
  const isMobileAppShell = isMobile;
  const isMobileEventDetail = isMobileAppShell && Boolean(selectedEventId)
    && (currentTab === 'events' || (currentTab === 'projects' && Boolean(selectedProjectIdForStats)));
  const renderCurrentView = () => {
    if (currentTab === 'settings') return <SettingsView key="settings" />;

    switch (currentTab) {
      case 'dashboard':
        return <DashboardView key="dashboard" />;
      case 'my-shifts':
        return <MyShiftsView key="my-shifts" />;
      case 'my-timelogs':
        return <TimelogsView key="my-timelogs" scope="mine" />;
      case 'my-invoices':
        return <InvoicesView key="my-invoices" scope="mine" />;
      case 'my-receipts':
        return <ReceiptsView key="my-receipts" scope="mine" />;
      case 'clients':
        return <ClientsView key="clients" />;
      case 'projects':
        return <ProjectsView key="projects" />;
      case 'events':
        return <EventsView key="events" />;
      case 'crew':
        return <CrewView key="crew" />;
      case 'fleet':
        return <FleetView key="fleet" />;
      case 'warehouse':
        return <WarehouseView key="warehouse" />;
      case 'timelogs':
      case 'approvals':
        return <TimelogsView key="timelogs" scope="all" />;
      case 'invoices':
        return <InvoicesView key="invoices" scope="all" />;
      case 'receipts':
        return <ReceiptsView key="receipts" scope="all" />;
      case 'recruitment':
        return <RecruitmentView key="recruitment" />;
      default:
        return <MyShiftsView key="my-shifts-default" />;
    }
  };

  return (
    <div className={`nodu-app-shell ${isMobileAppShell ? 'nodu-app-shell--mobile-crew' : ''} ${darkMode ? 'dark' : ''}`}>
      {!isMobileAppShell && <Sidebar />}

      <main className={`nodu-page-frame ${isMobileAppShell ? 'nodu-page-frame--mobile-crew relative' : ''}`}>
        {isMobileAppShell&&<div className="nodu-mobile-notification-control absolute right-4 z-[45]" style={{top:'max(0.5rem, env(safe-area-inset-top))'}}><NotificationBell/></div>}
        <div className="mx-auto max-w-6xl">
          <AppDataFreshness />
          <AnimatePresence mode="wait">{renderCurrentView()}</AnimatePresence>
        </div>
      </main>

      {isMobileAppShell && <MobileNavigation role={role} hidden={isMobileEventDetail} />}

      <TimelogEditModal />
      <ProjectEditModal />
      <ReceiptEditModal />
      <ClientEditModal />
      <DeleteConfirmModal />
      <NotificationCenter />
    </div>
  );
};

const AppLayout=()=> <NotificationsProvider><CrewGettingStartedGate><AppLayoutContent/></CrewGettingStartedGate></NotificationsProvider>;

export default AppLayout;
