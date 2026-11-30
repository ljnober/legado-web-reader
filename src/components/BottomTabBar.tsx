// ============ 底部三栏 Tab（书架 / 发现 / 我的） ============
import { BottomNavigation, BottomNavigationAction } from '@mui/material';
import { ExploreOutlined, MenuBookOutlined, PersonOutline } from '@mui/icons-material';
import { useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '@/router';

const TABS = [
  { path: ROUTES.shelf, label: '书架', icon: <MenuBookOutlined /> },
  { path: ROUTES.explore, label: '发现', icon: <ExploreOutlined /> },
  { path: ROUTES.profile, label: '我的', icon: <PersonOutline /> },
];

export default function BottomTabBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const value = TABS.find((t) => pathname.startsWith(t.path))?.path ?? false;
  return (
    <BottomNavigation
      value={value}
      showLabels
      onChange={(_, v) => {
        if (typeof v === 'string') navigate(v);
      }}
      sx={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: (theme) => theme.zIndex.appBar + 8,
        borderTop: '1px solid',
        borderColor: 'divider',
        pb: 'env(safe-area-inset-bottom)',
        // 桌面宽屏时与内容区对齐居中
        maxWidth: 720,
        mx: 'auto',
      }}
    >
      {TABS.map((t) => (
        <BottomNavigationAction key={t.path} value={t.path} label={t.label} icon={t.icon} />
      ))}
    </BottomNavigation>
  );
}
