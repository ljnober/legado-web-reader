// ============ 阅读设置面板（菜单底栏上方弹出）：翻页模式/字号/行距/字体/配色/亮度/预下载 ============
import { Box, Button, Chip, Divider, Slider, Stack, Switch, Typography } from '@mui/material';
import { useSettingsStore } from '@/store';
import { READ_PALETTES } from '@/types';
import type { PageMode } from '@/types';

const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: '系统', value: 'system' },
  { label: '宋体', value: 'serif' },
  { label: '黑体', value: 'sans-serif' },
  { label: '楷体', value: 'KaiTi, STKaiti, serif' },
];

const PAGE_MODES: { label: string; value: PageMode }[] = [
  { label: '滑动', value: 'slide' },
  { label: '点击', value: 'click' },
  { label: '滚动', value: 'scroll' },
];

export interface ReaderSettingsProps {
  /** 面板挂载在菜单层之上，由父级控制显隐 */
  open: boolean;
}

export default function ReaderSettings({ open }: ReaderSettingsProps) {
  const read = useSettingsStore((s) => s.read);
  const setRead = useSettingsStore((s) => s.setRead);
  const dimOpacity = useReaderDim(read.brightness);

  if (!open) return null;
  return (
    <Box
      sx={{
        position: 'fixed',
        left: 0,
        right: 0,
        // 悬浮于阅读菜单底栏之上
        bottom: 'calc(148px + env(safe-area-inset-bottom))',
        mx: 'auto',
        maxWidth: 720,
        bgcolor: 'background.paper',
        borderRadius: 2,
        boxShadow: 6,
        px: 2,
        py: 1.5,
        zIndex: (theme) => theme.zIndex.appBar + 2,
      }}
    >
      <Stack spacing={0.5}>
        {/* 翻页模式 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            翻页
          </Typography>
          {PAGE_MODES.map((m) => (
            <Chip
              key={m.value}
              label={m.label}
              size="small"
              color={read.pageMode === m.value ? 'primary' : 'default'}
              onClick={() => setRead({ pageMode: m.value })}
            />
          ))}
        </Box>

        {/* 字号 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            字号 {read.fontSize}
          </Typography>
          <Slider
            size="small"
            min={12}
            max={32}
            step={1}
            value={read.fontSize}
            onChange={(_, v) => setRead({ fontSize: typeof v === 'number' ? v : read.fontSize })}
            sx={{ flex: 1 }}
          />
        </Box>

        {/* 行距 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            行距 {read.lineHeight.toFixed(1)}
          </Typography>
          <Slider
            size="small"
            min={1.2}
            max={2.6}
            step={0.1}
            value={read.lineHeight}
            onChange={(_, v) => setRead({ lineHeight: typeof v === 'number' ? v : read.lineHeight })}
            sx={{ flex: 1 }}
          />
        </Box>

        {/* 字体 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            字体
          </Typography>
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

        {/* 配色（六档） */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            背景
          </Typography>
          {READ_PALETTES.map((p, i) => (
            <Box
              key={p.id}
              onClick={() => setRead({ palette: i })}
              title={p.name}
              sx={{
                px: 1.25,
                py: 0.5,
                borderRadius: 2,
                cursor: 'pointer',
                fontSize: 12,
                bgcolor: p.bg,
                color: p.text,
                outline: read.palette === i ? '2px solid' : '1px solid',
                outlineColor: read.palette === i ? 'primary.main' : 'divider',
              }}
            >
              {p.name}
            </Box>
          ))}
        </Box>

        <Divider />

        {/* 亮度：1.0=无遮罩；0.2=最暗 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ width: 56 }}>
            亮度
          </Typography>
          <Slider
            size="small"
            min={0.2}
            max={1}
            step={0.05}
            value={read.brightness}
            onChange={(_, v) => setRead({ brightness: typeof v === 'number' ? v : read.brightness })}
            sx={{ flex: 1 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ width: 32 }}>
            {Math.round(read.brightness * 100)}%
          </Typography>
        </Box>

        {/* 预下载下一章 */}
        <Box sx={{ display: 'flex', alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary">
            预下载下一章
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Switch
            size="small"
            checked={read.predownload}
            onChange={(e) => setRead({ predownload: e.target.checked })}
          />
        </Box>

        <Box>
          <Button size="small" onClick={() => useSettingsStore.getState().resetRead()}>
            恢复默认
          </Button>
        </Box>
      </Stack>
      {/* 供调用方取遮罩透明度 */}
      <span data-dim={dimOpacity} style={{ display: 'none' }} />
    </Box>
  );
}

/** 根据亮度计算遮罩透明度（0 = 不遮） */
export function useReaderDim(brightness: number): number {
  return Math.max(0, Math.min(1, 1 - brightness));
}
