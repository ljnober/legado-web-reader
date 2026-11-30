// ============ 书源管理页：列表（启停/删除/测速）+ 导入对话框 ============
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Box,
  Chip,
  CircularProgress,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Switch,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { ArrowBack, Delete, Speed } from '@mui/icons-material';
import { useSourceStore } from '@/store';
import { ROUTES } from '@/router';
import { toAppError, type BookSource } from '@/types';
import EmptyState from '@/components/EmptyState';
import ConfirmDialog from '@/components/ConfirmDialog';
import ImportSourceDialog from '@/components/ImportSourceDialog';

export default function SourceManagePage() {
  const navigate = useNavigate();
  const sources = useSourceStore((s) => s.sources);
  const toggleEnabled = useSourceStore((s) => s.toggleEnabled);
  const removeSource = useSourceStore((s) => s.removeSource);

  const [importOpen, setImportOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<BookSource | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ url: string; text: string; ok: boolean } | null>(null);

  const runTest = async (source: BookSource): Promise<void> => {
    setTesting(source.bookSourceUrl);
    setTestResult(null);
    try {
      // 动态 import：避免静态依赖包 A 实现文件（联调期容错）
      const { testSource } = await import('@/source/testSource');
      const r = await testSource(source);
      setTestResult({ url: source.bookSourceUrl, text: `${r.ms}ms · ${r.detail}`, ok: r.ok });
    } catch (e) {
      setTestResult({ url: source.bookSourceUrl, text: toAppError(e, 'proxy').message, ok: false });
    } finally {
      setTesting(null);
    }
  };

  return (
    <Box>
      <AppBar
        position="sticky"
        sx={{ bgcolor: 'background.paper', color: 'text.primary', pt: 'env(safe-area-inset-top)' }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <IconButton edge="start" onClick={() => navigate(-1)}>
            <ArrowBack />
          </IconButton>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
            书源管理（{sources.length}）
          </Typography>
          <IconButton color="primary" onClick={() => setImportOpen(true)}>
            <Tooltip title="导入书源">
              <Typography variant="button">导入</Typography>
            </Tooltip>
          </IconButton>
        </Toolbar>
      </AppBar>

      {sources.length === 0 ? (
        <EmptyState
          title="还没有书源"
          description={'本应用不内置任何书源。\n从 URL / 剪贴板文本 / 本地文件导入 legado 书源 JSON。'}
          actions={[
            { label: '导入书源', onClick: () => setImportOpen(true), variant: 'contained' },
            { label: '返回我的', onClick: () => navigate(ROUTES.profile) },
          ]}
        />
      ) : (
        <List sx={{ px: 1.5 }} disablePadding>
          {sources.map((s) => (
            <ListItem
              key={s.bookSourceUrl}
              secondaryAction={
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Tooltip title="测速">
                    <IconButton onClick={() => void runTest(s)}>
                      {testing === s.bookSourceUrl ? <CircularProgress size={20} /> : <Speed />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="删除">
                    <IconButton color="error" onClick={() => setPendingDelete(s)}>
                      <Delete />
                    </IconButton>
                  </Tooltip>
                  <Switch
                    edge="end"
                    checked={s.enabled}
                    onChange={(e) => toggleEnabled(s.bookSourceUrl, e.target.checked)}
                  />
                </Box>
              }
            >
              <ListItemText
                primary={
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 12 }}>
                    <Typography variant="body1" fontWeight={600} noWrap>
                      {s.bookSourceName || s.bookSourceUrl}
                    </Typography>
                    {s.enabledExplore && <Chip label="探索" size="small" variant="outlined" />}
                  </Box>
                }
                secondary={
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', pr: 12 }}>
                    {[s.bookSourceGroup, s.bookSourceUrl].filter(Boolean).join(' · ')}
                    {testResult?.url === s.bookSourceUrl && ` · ${testResult.ok ? '✓' : '✗'} ${testResult.text}`}
                  </Typography>
                }
              />
            </ListItem>
          ))}
        </List>
      )}

      <ImportSourceDialog open={importOpen} onClose={() => setImportOpen(false)} />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除书源"
        content={`确定删除书源「${pendingDelete?.bookSourceName ?? ''}」？`}
        confirmText="删除"
        danger
        onConfirm={() => {
          if (pendingDelete) removeSource(pendingDelete.bookSourceUrl);
        }}
        onClose={() => setPendingDelete(null)}
      />
    </Box>
  );
}
