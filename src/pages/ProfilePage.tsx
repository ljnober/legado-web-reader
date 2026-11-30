// ============ 我的页：主题切换 / 阅读默认值 / 书源·代理入口 / 本地导入 / 缓存清理 / 关于与免责声明 ============
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Box,
  Button,
  Chip,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Slider,
  Switch,
  Toolbar,
  Typography,
} from '@mui/material';
import {
  AutoStories,
  Brightness4,
  Brightness7,
  Description,
  InfoOutlined,
  SettingsBrightness,
  Storage,
  UploadFile,
  Podcasts,
  NetworkCheck,
} from '@mui/icons-material';
import { useBookshelfStore, useSettingsStore } from '@/store';
import { parseTxt } from '@/import/txt';
import { parseEpub } from '@/import/epub';
import { clearAllCache, saveContent } from '@/db/dao';
import { APP_NAME, APP_VERSION, READ_PALETTES, toAppError } from '@/types';
import { ROUTES } from '@/router';
import ConfirmDialog from '@/components/ConfirmDialog';

const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: '系统字体', value: 'system' },
  { label: '宋体', value: 'serif' },
  { label: '黑体', value: 'sans-serif' },
  { label: '楷体', value: 'KaiTi, STKaiti, serif' },
];

export default function ProfilePage() {
  const navigate = useNavigate();
  const read = useSettingsStore((s) => s.read);
  const setRead = useSettingsStore((s) => s.setRead);
  const resetRead = useSettingsStore((s) => s.resetRead);
  const bookCount = useBookshelfStore((s) => s.books.length);

  const fileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);

  /** 本地 TXT/EPUB 导入 → 加书架 + 写目录 + 逐章正文入缓存表 */
  const handleFile = async (file: File): Promise<void> => {
    setImportMsg(`解析中：${file.name}`);
    try {
      const ext = file.name.toLowerCase().endsWith('.epub') ? 'epub' : 'txt';
      const parsed = ext === 'epub' ? await parseEpub(file) : await parseTxt(file);
      if (!parsed.book) throw new Error(parsed.error?.message ?? '解析失败');
      const p = parsed.book;
      const info = {
        bookKey: `local://file::${p.name}`,
        sourceUrl: 'local://file',
        bookUrl: p.name,
        tocUrl: p.name,
        name: p.name,
        author: p.author || '佚名',
        kind: p.kind || '本地',
        coverUrl: p.coverUrl,
        intro: p.intro || `本地书籍，共 ${p.chapters.length} 章`,
        latestChapter: p.chapters.length ? p.chapters[p.chapters.length - 1].title : '',
      };
      const added = await useBookshelfStore.getState().addToShelf(info, p.chapters);
      if (!added) throw new Error('加入书架失败');
      // 逐章正文写入 cache 表，阅读页零网络
      for (let i = 0; i < p.contents.length; i++) {
        await saveContent({
          cacheKey: `${info.bookKey}::${i}`,
          bookKey: info.bookKey,
          chapterIndex: i,
          title: p.chapters[i]?.title ?? '',
          content: p.contents[i] ?? '',
          cachedAt: new Date().toISOString(),
        });
      }
      setImportMsg(`已导入「${p.name}」（${p.chapters.length} 章）`);
    } catch (e) {
      setImportMsg(`导入失败：${toAppError(e, 'parse').message}`);
    }
  };

  return (
    <Box>
      <AppBar
        position="sticky"
        sx={{ bgcolor: 'background.paper', color: 'text.primary', pt: 'env(safe-area-inset-top)' }}
      >
        <Toolbar>
          <Typography variant="subtitle1" fontWeight={700}>
            我的
          </Typography>
        </Toolbar>
      </AppBar>

      <List sx={{ px: 1 }}>
        <ListItemButton onClick={() => navigate(ROUTES.sources)}>
          <ListItemIcon><Podcasts /></ListItemIcon>
          <ListItemText primary="书源管理" secondary="本应用不内置书源，需自行导入" />
        </ListItemButton>
        <ListItemButton onClick={() => navigate(ROUTES.proxies)}>
          <ListItemIcon><NetworkCheck /></ListItemIcon>
          <ListItemText primary="代理设置" secondary="网络书源依赖 CORS 代理转发" />
        </ListItemButton>

        <Divider sx={{ my: 1 }} />

        {/* 主题 */}
        <Box sx={{ px: 2, py: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <SettingsBrightness fontSize="small" />
            <Typography variant="body1">主题模式</Typography>
            <Box sx={{ flex: 1 }} />
            {(['light', 'dark', 'system'] as const).map((m) => (
              <Chip
                key={m}
                label={m === 'light' ? '浅色' : m === 'dark' ? '深色' : '跟随系统'}
                size="small"
                color={read.theme === m ? 'primary' : 'default'}
                onClick={() => setRead({ theme: m })}
              />
            ))}
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {read.theme === 'dark' ? <Brightness4 fontSize="small" /> : <Brightness7 fontSize="small" />}
            <Typography variant="body2" color="text.secondary">
              当前生效：{read.theme === 'system' ? '系统' : read.theme === 'dark' ? '深色' : '浅色'}
            </Typography>
          </Box>
        </Box>

        <Divider sx={{ my: 1 }} />

        {/* 阅读默认值 */}
        <Box sx={{ px: 2, py: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <AutoStories fontSize="small" />
            <Typography variant="body1">阅读默认设置</Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
            {(['slide', 'click', 'scroll'] as const).map((m) => (
              <Chip
                key={m}
                label={m === 'slide' ? '滑动翻页' : m === 'click' ? '点击翻页' : '上下滚动'}
                size="small"
                color={read.pageMode === m ? 'primary' : 'default'}
                onClick={() => setRead({ pageMode: m })}
              />
            ))}
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
            {FONT_OPTIONS.map((f) => (
              <Chip
                key={f.value}
                label={f.label}
                size="small"
                color={read.fontFamily === f.value ? 'primary' : 'default'}
                onClick={() => setRead({ fontFamily: f.value })}
              />
            ))}
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
            {READ_PALETTES.map((p, i) => (
              <Box
                key={p.id}
                onClick={() => setRead({ palette: i })}
                sx={{
                  px: 1.5,
                  py: 0.5,
                  borderRadius: 2,
                  cursor: 'pointer',
                  outline: read.palette === i ? '2px solid' : '1px solid',
                  outlineColor: read.palette === i ? 'primary.main' : 'divider',
                  bgcolor: p.bg,
                  color: p.text,
                }}
              >
                {p.name}
              </Box>
            ))}
          </Box>
          <Typography variant="caption" color="text.secondary">字号 {read.fontSize}</Typography>
          <Slider
            min={12}
            max={32}
            step={1}
            value={read.fontSize}
            onChange={(_, v) => setRead({ fontSize: typeof v === 'number' ? v : read.fontSize })}
          />
          <Typography variant="caption" color="text.secondary">行距 {read.lineHeight}</Typography>
          <Slider
            min={1.2}
            max={2.6}
            step={0.1}
            value={read.lineHeight}
            onChange={(_, v) => setRead({ lineHeight: typeof v === 'number' ? v : read.lineHeight })}
          />
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2" color="text.secondary">自动预下载下一章</Typography>
            <Box sx={{ flex: 1 }} />
            <Switch checked={read.predownload} onChange={(e) => setRead({ predownload: e.target.checked })} />
          </Box>
          <Button size="small" onClick={resetRead}>恢复默认阅读设置</Button>
        </Box>

        <Divider sx={{ my: 1 }} />

        {/* 本地导入 */}
        <ListItemButton onClick={() => fileRef.current?.click()}>
          <ListItemIcon><UploadFile /></ListItemIcon>
          <ListItemText
            primary="导入本地书籍"
            secondary="支持 TXT / EPUB，导入后离线可读"
          />
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.epub"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleFile(f);
            }}
          />
        </ListItemButton>
        {importMsg && (
          <Typography variant="caption" color="text.secondary" sx={{ px: 2, display: 'block' }}>
            {importMsg}
          </Typography>
        )}

        {/* 缓存清理 */}
        <ListItemButton onClick={() => setClearOpen(true)}>
          <ListItemIcon><Storage /></ListItemIcon>
          <ListItemText primary="清理缓存" secondary="清除全部章节正文缓存（书架与进度不受影响）" />
        </ListItemButton>

        <Divider sx={{ my: 1 }} />

        {/* 关于 */}
        <Box sx={{ px: 2, py: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <InfoOutlined fontSize="small" />
            <Typography variant="body1">关于</Typography>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {APP_NAME} v{APP_VERSION} —— legado（阅读 3.0）的纯前端网页复刻。所有数据仅保存在你的浏览器本地。
          </Typography>
          <Typography variant="body2" color="warning.dark" sx={{ mt: 1 }}>
            免责声明：本应用不内置任何书源；网络书源由用户自行导入，第三方内容依赖 CORS 代理转发，可能不可用或随时失效。请在支持的地方阅读正版书籍。
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
            <Description fontSize="small" />
            <Typography variant="caption" color="text.secondary">
              书架：{bookCount} 本 · 阅读设置保存在浏览器本地
            </Typography>
          </Box>
        </Box>
      </List>

      <ConfirmDialog
        open={clearOpen}
        title="清理缓存"
        content="将清除全部章节正文缓存，阅读时需重新联网抓取。确定继续？"
        confirmText="清除"
        danger
        onConfirm={() => {
          void clearAllCache();
          setImportMsg('缓存已清除');
        }}
        onClose={() => setClearOpen(false)}
      />
    </Box>
  );
}
