import { NotificationBell } from '../../features/notifications/NotificationCenter';
import MobileSettingsButton from './MobileSettingsButton';
import './mobile-crew-page-header.css';

export default function MobileCrewPageHeader({ title }: { title: string }) {
  return <header className="nodu-crew-page-header">
    <h1><img src="/nodu-mark.svg" alt="" />{title}</h1>
    <span className="nodu-crew-page-role">Crew</span>
    <div className="nodu-crew-page-actions"><NotificationBell /><MobileSettingsButton /></div>
  </header>;
}
