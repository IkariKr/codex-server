import { t } from '../i18n';
import { PanelResize } from './PanelResize';

const min = 260;
const hardMax = 520;
const initial = 320;
const computeMax = () => Math.min(hardMax, Math.floor(window.innerWidth * 0.45));

export function SidebarResize() {
  return (
    <PanelResize
      edge="right"
      storageKey="codex-server.sidebarWidth"
      cssVar="--sidebar-width"
      min={min}
      initial={initial}
      hardMax={hardMax}
      computeMax={computeMax}
      controlsId="thread-sidebar"
      label={t('core.sidebarWidth')}
      title={t('core.resizeSidebar')}
    />
  );
}
