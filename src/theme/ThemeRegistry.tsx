// ============ MUI 主题注册：深浅跟随系统 + 手动切换（settingsStore.read.theme） ============
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CssBaseline, ThemeProvider, createTheme, type Theme } from '@mui/material';
import { useSettingsStore } from '@/store';
import type { ThemeMode } from '@/types';

function getSystemMode(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** 当前生效主题模式（手动设置 + 系统跟随），供非 MUI 区域复用 */
export function useResolvedThemeMode(): 'light' | 'dark' {
  const mode = useSettingsStore((s) => s.read.theme);
  const [systemMode, setSystemMode] = useState<'light' | 'dark'>(getSystemMode);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent): void => setSystemMode(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mode === 'system' ? systemMode : mode;
}

export default function ThemeRegistry({ children }: { children: ReactNode }) {
  const mode = useResolvedThemeMode();
  const theme = useMemo<Theme>(
    () =>
      createTheme({
        palette: {
          mode,
          primary: { main: '#1976d2' },
          secondary: { main: '#00897b' },
          background:
            mode === 'dark'
              ? { default: '#101114', paper: '#1a1c1f' }
              : { default: '#f3f4f6', paper: '#ffffff' },
        },
        shape: { borderRadius: 10 },
        typography: {
          fontFamily:
            'system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
          button: { textTransform: 'none' },
        },
        components: {
          MuiButton: { defaultProps: { disableElevation: true } },
          MuiAppBar: { defaultProps: { color: 'inherit', elevation: 0 } },
        },
      }),
    [mode],
  );
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
