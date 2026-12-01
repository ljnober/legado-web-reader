// ============ 书源导入对话框：URL / 文本 / 文件 三个来源，走 sourceStore 三个 import 动作 ============
import { useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { CheckCircle, Description, Error as ErrorIcon, Link } from '@mui/icons-material';
import { useSourceStore } from '@/store';
import type { SourceImportResult } from '@/types';

type TabKey = 'url' | 'text' | 'file';

const HELPER =
  '支持 legado 书源 JSON：单个对象、数组、或多个对象拼接；URL 需直链（http/https）。' +
  '导入自动去重（按 URL）并剔除空条目，大合集无需预处理；若站点跨越境慢，可用「本地文件」导入。';

/** 结果列表最多展示的条数：避免大合集几千条 DOM 把页面卡死 */
const RESULT_LIST_LIMIT = 20;

/** 把导入结果汇总成简短文案 */
function summarize(results: SourceImportResult[]): { okCount: number; failCount: number; firstError: string } {
  let okCount = 0;
  let failCount = 0;
  let firstError = '';
  for (const r of results) {
    if (r.ok) okCount += 1;
    else {
      failCount += 1;
      if (!firstError) firstError = r.error?.message ?? '未知错误';
    }
  }
  return { okCount, failCount, firstError };
}

export default function ImportSourceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const importFromUrl = useSourceStore((s) => s.importFromUrl);
  const importFromText = useSourceStore((s) => s.importFromText);
  const importFromFile = useSourceStore((s) => s.importFromFile);

  const [tab, setTab] = useState<TabKey>('url');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SourceImportResult[] | null>(null);
  const [fileName, setFileName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = (): void => {
    setUrl('');
    setText('');
    setResult(null);
    setFileName('');
    setBusy(false);
  };

  const close = (): void => {
    reset();
    onClose();
  };

  const finish = (rs: SourceImportResult[]): void => {
    setResult(rs);
    setBusy(false);
  };

  const run = async (): Promise<void> => {
    setBusy(true);
    setResult(null);
    try {
      if (tab === 'url') {
        if (!url.trim()) {
          setBusy(false);
          return;
        }
        finish(await importFromUrl(url.trim()));
      } else if (tab === 'text') {
        if (!text.trim()) {
          setBusy(false);
          return;
        }
        finish(await importFromText(text));
      } else {
        const f = fileRef.current?.files?.[0];
        if (!f) {
          setBusy(false);
          return;
        }
        finish(await importFromFile(f));
      }
    } catch (e) {
      finish([
        {
          ok: false,
          error: { kind: 'parse', message: e instanceof Error ? e.message : String(e) },
        },
      ]);
    }
  };

  const sum = result ? summarize(result) : null;
  // 真实统计来自 store（含去重/去空），仅在本次导入产生结果时展示
  const detail = useSourceStore((s) => s.lastImportResult);

  return (
    <Dialog open={open} onClose={busy ? undefined : close} fullWidth maxWidth="sm">
      <DialogTitle>导入书源</DialogTitle>
      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} variant="fullWidth">
          <Tab value="url" label="网络 URL" />
          <Tab value="text" label="粘贴文本" />
          <Tab value="file" label="本地文件" />
        </Tabs>
      </Box>
      <DialogContent dividers>
        {tab === 'url' && (
          <TextField
            fullWidth
            label="书源 JSON 直链"
            placeholder="https://example.com/legado_sources.json"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            size="small"
            multiline
            maxRows={3}
          />
        )}
        {tab === 'text' && (
          <TextField
            fullWidth
            label="书源 JSON 文本"
            placeholder='[{"bookSourceUrl": "https://…", …}]'
            value={text}
            onChange={(e) => setText(e.target.value)}
            size="small"
            multiline
            minRows={6}
          />
        )}
        {tab === 'file' && (
          <Box>
            <Button variant="outlined" component="label" startIcon={<Description />}>
              选择 JSON 文件
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json,.txt"
                hidden
                onChange={(e) => setFileName(e.target.files?.[0]?.name ?? '')}
              />
            </Button>
            {fileName && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                已选择：{fileName}
              </Typography>
            )}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          {HELPER}
        </Typography>
        {sum && (
          <Box sx={{ mt: 2 }}>
            {sum.okCount > 0 && (
              <Alert severity="success" icon={<CheckCircle fontSize="inherit" />}>
                {detail && (detail.duplicates || detail.invalid || detail.raw !== detail.valid)
                  ? `已导入 ${detail.added} 个新书源${detail.updated ? `、更新 ${detail.updated} 个` : ''}（原始 ${detail.raw} 条，自动去重 ${detail.duplicates} 条、剔除空条目 ${detail.invalid} 条）`
                  : `成功导入 ${sum.okCount} 个书源`}
              </Alert>
            )}
            {sum.failCount > 0 && (
              <Alert severity="error" icon={<ErrorIcon fontSize="inherit" />} sx={{ mt: sum.okCount > 0 ? 1 : 0 }}>
                {sum.failCount} 条失败{sum.firstError ? `：${sum.firstError}` : ''}
              </Alert>
            )}
            {result && result.length > 1 && result.some((r) => r.ok && r.source) && (
              <Box>
                <List dense sx={{ mt: 1, maxHeight: 200, overflow: 'auto' }}>
                  {result
                    .filter((r) => r.ok && r.source)
                    .slice(0, RESULT_LIST_LIMIT)
                    .map((r) => (
                      <ListItem key={r.source!.bookSourceUrl} disableGutters>
                        <ListItemIcon sx={{ minWidth: 32 }}>
                          <Link fontSize="small" />
                        </ListItemIcon>
                        <ListItemText primary={r.source!.bookSourceName} secondary={r.source!.bookSourceUrl} />
                      </ListItem>
                    ))}
                </List>
                {sum.okCount > RESULT_LIST_LIMIT && (
                  <Typography variant="caption" color="text.secondary">
                    仅显示前 {RESULT_LIST_LIMIT} 个，其余 {sum.okCount - RESULT_LIST_LIMIT} 个已导入到书源列表
                  </Typography>
                )}
              </Box>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>关闭</Button>
        <Button onClick={() => void run()} disabled={busy} variant="contained">
          {busy ? '导入中…' : '导入'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
