// ============ 代理设置页：代理链列表（逐条测速）+ 自定义模板编辑 + 恢复默认 ============
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  IconButton,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { ArrowBack, CloudQueue, Extension, Refresh, Speed } from '@mui/icons-material';
import { useSettingsStore } from '@/store';
import { toAppError, type ProxyConfig } from '@/types';
import ErrorState from '@/components/ErrorState';
import type { ExtensionProbeResult } from '@/net/types';

/** 默认自定义代理模板（与架构文档 §3.2 net/proxy.ts 冻结值一致；本地定义避免静态依赖包 A） */
const DEFAULT_CUSTOM_PROXY_TEMPLATE = 'https://corsproxy.io/?{{url}}';

/** Allow CORS 扩展（Chrome 应用商店）安装链接 */
const ALLOW_CORS_URL =
  'https://chromewebstore.google.com/detail/allow-cors/nfommabkpincchfljfgedplbfimaipkn';

/** fetchMode 三选项（value 与 settingsStore 冻结取值一致） */
const FETCH_MODE_OPTIONS: { value: 'auto' | 'direct' | 'proxy'; label: string; hint: string }[] = [
  {
    value: 'direct',
    label: '直连优先（推荐）',
    hint: '信任扩展只直连，全部请求直发书源站（最快）',
  },
  {
    value: 'auto',
    label: '自动',
    hint: '每次会话探测到扩展豁免才直连，否则走代理链',
  },
  {
    value: 'proxy',
    label: '仅代理',
    hint: '旧行为：直连失败后按代理链轮换（适合未装扩展时）',
  },
];

export default function ProxySettingsPage() {
  const navigate = useNavigate();
  const proxyList = useSettingsStore((s) => s.proxyList);
  const customProxyTemplate = useSettingsStore((s) => s.customProxyTemplate);
  const fetchMode = useSettingsStore((s) => s.fetchMode);
  const setCustomProxyTemplate = useSettingsStore((s) => s.setCustomProxyTemplate);
  const setProxyList = useSettingsStore((s) => s.setProxyList);
  const setFetchMode = useSettingsStore((s) => s.setFetchMode);
  const resetProxies = useSettingsStore((s) => s.resetProxies);
  const getProxyChain = useSettingsStore((s) => s.getProxyChain);
  const workerProxyTemplate = useSettingsStore((s) => s.workerProxyTemplate);
  const setWorkerProxyTemplate = useSettingsStore((s) => s.setWorkerProxyTemplate);

  const [tpl, setTpl] = useState(customProxyTemplate);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ExtensionProbeResult | null>(null);
  const [workerTpl, setWorkerTpl] = useState(workerProxyTemplate);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [workerTest, setWorkerTest] = useState<string | null>(null);

  const runTest = async (proxy: ProxyConfig): Promise<void> => {
    setTesting(proxy.id);
    try {
      const { testProxy } = await import('@/net/http');
      const r = await testProxy(proxy);
      setResults((prev) => ({ ...prev, [proxy.id]: { ok: r.ok, text: `${r.ms}ms · ${r.detail}` } }));
    } catch (e) {
      setResults((prev) => ({ ...prev, [proxy.id]: { ok: false, text: toAppError(e, 'proxy').message } }));
    } finally {
      setTesting(null);
    }
  };

  /** 全部测速（串行，避免并发触发限流） */
  const testAll = async (): Promise<void> => {
    for (const p of getProxyChain()) {
      await runTest(p);
    }
  };

  const saveTemplate = (): void => {
    if (!tpl.includes('{{url}}') && !tpl.includes('{{raw}}')) {
      setLoadError('模板必须包含 {{url}} 或 {{raw}} 占位符');
      return;
    }
    setLoadError(null);
    setCustomProxyTemplate(tpl);
  };

  /** 探测扩展 CORS 豁免（force=true 跳过缓存强制重探） */
  const runProbe = async (): Promise<void> => {
    setProbing(true);
    try {
      const { probeExtensionSupport } = await import('@/net/http');
      const r = await probeExtensionSupport(true);
      setProbeResult(r);
    } catch (e) {
      setProbeResult({
        supported: false,
        checkedAt: Date.now(),
        detail: toAppError(e, 'proxy').message || '探测失败',
      });
    } finally {
      setProbing(false);
    }
  };

  /** 保存 Worker 转发地址；只填域名时自动补 ?url={{url}} */
  const saveWorker = (): void => {
    const raw = workerTpl.trim();
    if (raw && !/^https?:\/\//i.test(raw) && !raw.includes('{{url}}') && !raw.includes('{{raw}}')) {
      setWorkerError('请填写 http(s) 地址，或含 {{url}} 的模板');
      return;
    }
    setWorkerProxyTemplate(raw);
    setWorkerError(null);
    setWorkerTest(null);
  };

  /** 用固定公开 URL 验证 Worker 的 CORS 转发是否生效 */
  const testWorker = async (): Promise<void> => {
    const tpl = useSettingsStore.getState().workerProxyTemplate;
    if (!tpl) {
      setWorkerTest('请先保存 Worker 地址');
      return;
    }
    setWorkerTest('测试中…');
    const probe = 'https://example.com';
    const url = tpl
      .replace(/\{\{url\}\}/g, encodeURIComponent(probe))
      .replace(/\{\{raw\}\}/g, probe);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      setWorkerTest(res.ok ? `✓ HTTP ${res.status}` : `✗ HTTP ${res.status}`);
    } catch (e) {
      setWorkerTest(`✗ ${toAppError(e, 'proxy').message}`);
    } finally {
      clearTimeout(timer);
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
            代理设置
          </Typography>
          <Tooltip title="全部测速">
            <IconButton onClick={() => void testAll()}>
              <Speed />
            </IconButton>
          </Tooltip>
          <Tooltip title="恢复默认">
            <IconButton
              onClick={() => {
                resetProxies();
                setTpl(DEFAULT_CUSTOM_PROXY_TEMPLATE);
                setWorkerTpl('');
                setWorkerError(null);
                setWorkerTest(null);
              }}
            >
              <Refresh />
            </IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>

      <Box sx={{ p: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          所有网络书源请求都经代理链转发（公共代理在前，自定义在后），失败自动轮换下一个。纯前端无后端，代理可用性随网络环境变化。
        </Typography>

        <Card variant="outlined" sx={{ mb: 3 }}>
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Extension fontSize="small" />
              <Typography variant="subtitle2" fontWeight={700}>
                浏览器扩展 CORS 豁免（推荐）
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              真实书源站全部不带 CORS 响应头，浏览器内直连会被拦截，公共代理又极不稳定。推荐安装
              Allow CORS
              类浏览器扩展（注入 ACAO 头获得豁免），安装后在扩展面板点击 Start 即可生效。
            </Typography>
            <Button
              size="small"
              href={ALLOW_CORS_URL}
              target="_blank"
              rel="noopener noreferrer"
              sx={{ mb: 1.5, alignSelf: 'flex-start' }}
            >
              打开 Chrome 商店安装页 ↗
            </Button>
            <Stack spacing={1}>
              <Box>
                <Button variant="outlined" size="small" onClick={() => void runProbe()} disabled={probing}>
                  {probing ? <CircularProgress size={16} sx={{ mr: 1 }} /> : null}
                  {probing ? '检测中…' : '检测直连连通性'}
                </Button>
              </Box>
              {probeResult && (
                <Typography
                  variant="caption"
                  sx={{ display: 'block', wordBreak: 'break-word', color: probeResult.supported ? 'success.main' : 'warning.main' }}
                >
                  {probeResult.supported ? '✓ ' : '✗ '}
                  {probeResult.detail}
                  {!probeResult.supported && '（请确认扩展已安装并点击 Start，再重新检测）'}
                </Typography>
              )}
            </Stack>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
              抓取模式
            </Typography>
            <FormControl size="small" fullWidth>
              <Select
                labelId="fetch-mode-select"
                value={fetchMode}
                onChange={(e) => setFetchMode(e.target.value as 'auto' | 'direct' | 'proxy')}
              >
                {FETCH_MODE_OPTIONS.map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>
                    <Box>
                      <Typography variant="body2" fontWeight={600}>
                        {opt.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {opt.hint}
                      </Typography>
                    </Box>
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </CardContent>
        </Card>

        <Card variant="outlined" sx={{ mb: 3 }}>
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <CloudQueue fontSize="small" />
              <Typography variant="subtitle2" fontWeight={700}>
                Cloudflare Worker 转发代理（可选）
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              部署 worker/ 目录后填入 workers.dev 地址。Worker 只做转发、不缓存、不解析正文；留空则不加入代理链。
              代理链顺序：公共代理 → 自定义代理 → Worker。
            </Typography>
            <TextField
              fullWidth
              size="small"
              value={workerTpl}
              onChange={(e) => setWorkerTpl(e.target.value)}
              placeholder="https://xxx.workers.dev/?url={{url}}"
              helperText="可只填域名，自动补 ?url={{url}}；支持 {{url}} / {{raw}}"
            />
            {workerError && (
              <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 0.5 }}>
                {workerError}
              </Typography>
            )}
            {workerTest && (
              <Typography
                variant="caption"
                sx={{ display: 'block', mt: 0.5, color: workerTest.startsWith('✓') ? 'success.main' : 'error.main' }}
              >
                {workerTest}
              </Typography>
            )}
            <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
              <Button variant="contained" size="small" onClick={saveWorker}>
                保存 Worker
              </Button>
              <Button variant="outlined" size="small" onClick={() => void testWorker()}>
                测试转发
              </Button>
            </Box>
          </CardContent>
        </Card>

        <List disablePadding sx={{ mb: 3 }}>
          {proxyList.map((p) => {
            const r = results[p.id];
            return (
              <ListItem
                key={p.id}
                secondaryAction={
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <IconButton onClick={() => void runTest(p)} disabled={testing === p.id}>
                      {testing === p.id ? <CircularProgress size={20} /> : <Speed fontSize="small" />}
                    </IconButton>
                    <Switch
                      edge="end"
                      checked={p.enabled}
                      onChange={(e) =>
                        setProxyList(proxyList.map((x) => (x.id === p.id ? { ...x, enabled: e.target.checked } : x)))
                      }
                    />
                  </Box>
                }
              >
                <ListItemText
                  primary={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Typography variant="body2" fontWeight={600}>{p.name}</Typography>
                      <Chip label={p.kind === 'custom' ? '自定义' : '公共'} size="small" variant="outlined" />
                    </Box>
                  }
                  secondary={
                    <>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', wordBreak: 'break-all', pr: 12 }}>
                        {p.urlTemplate}
                      </Typography>
                      {r && (
                        <Typography variant="caption" sx={{ display: 'block', color: r.ok ? 'success.main' : 'error.main' }}>
                          {r.ok ? '✓' : '✗'} {r.text}
                        </Typography>
                      )}
                    </>
                  }
                />
              </ListItem>
            );
          })}
        </List>

        <Typography variant="subtitle2" sx={{ mb: 1 }}>自定义代理模板</Typography>
        <TextField
          fullWidth
          size="small"
          value={tpl}
          onChange={(e) => setTpl(e.target.value)}
          placeholder={DEFAULT_CUSTOM_PROXY_TEMPLATE}
          helperText={'占位符：{{url}}=encodeURIComponent、{{raw}}=原样；必须含其一'}
        />
        {loadError && <ErrorState title="模板无效" message={loadError} />}
        <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
          <Button variant="contained" onClick={saveTemplate}>
            保存模板
          </Button>
        </Box>
      </Box>
    </Box>
  );
}
