// ============ 主布局：ThemeRegistry + 内容区（移动优先 / 桌面 max-width 居中 / 安全区） + 底部 Tab ============
import { useEffect } from 'react';
import { Box } from '@mui/material';
import { Outlet } from 'react-router-dom';
import { hydrateAllStores } from '@/store';
import ThemeRegistry from '@/theme/ThemeRegistry';
import BottomTabBar from './BottomTabBar';

export default function MainLayout() {
  useEffect(() => {
    // 启动时从持久层恢复书源与书架（包 B 聚合入口，内部幂等）
    hydrateAllStores();
  }, []);

  return (
    <ThemeRegistry>
      <Box
        sx={{
          width: '100%',
          maxWidth: 720,
          mx: 'auto',
          minHeight: '100dvh',
          // 预留底部 Tab 高度 + iOS 安全区
          pb: 'calc(64px + env(safe-area-inset-bottom))',
        }}
      >
        <Outlet />
      </Box>
      <BottomTabBar />
    </ThemeRegistry>
  );
}
