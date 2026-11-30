import MobileTimelogEditModal from './MobileTimelogEditModal';
import SharedTimelogEntry from '../../features/shift-workflows/SharedTimelogEntry';

export { MobileTimelogEditModal as LegacyTimelogEditModal };

const TimelogEditModal = () => <SharedTimelogEntry legacy={<MobileTimelogEditModal />} />;
export default TimelogEditModal;
