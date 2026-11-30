// ============ 阅读菜单层：顶栏（返回/换源入口占位/书名）+ 底栏（目录/进度滑块/上一章下一章/设置入口） ============
import { AppBar, Box, Button, Chip, IconButton, Slider, Toolbar, Typography } from '@mui/material';
import { ArrowBack, KeyboardArrowLeft, KeyboardArrowRight, List as ListIcon, Settings, SwapHoriz } from '@mui/icons-material';

export interface ReaderMenuProps {
  bookName: string;
  /** 顶栏副标题：章名 */
  chapterTitle: string;
  chapterIndex: number;
  totalChapters: number;
  /** 进度 0..100 */
  percent: number;
  /** 使用的代理名（空串隐藏） */
  proxyName: string;
  onClose: () => void;
  onOpenToc: () => void;
  onOpenSettings: () => void;
  onSeekPercent: (percent: number) => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
}

export default function ReaderMenu({
  bookName,
  chapterTitle,
  chapterIndex,
  totalChapters,
  percent,
  proxyName,
  onClose,
  onOpenToc,
  onOpenSettings,
  onSeekPercent,
  onPrevChapter,
  onNextChapter,
}: ReaderMenuProps) {
  return (
    <>
      {/* 顶栏 */}
      <AppBar
        position="fixed"
        sx={{ bgcolor: 'background.paper', color: 'text.primary', pt: 'env(safe-area-inset-top)' }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <IconButton edge="start" onClick={onClose}>
            <ArrowBack />
          </IconButton>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle1" noWrap sx={{ lineHeight: 1.2 }}>
              {bookName}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
              {chapterTitle}
              {proxyName ? ` · 代理 ${proxyName}` : ''}
            </Typography>
          </Box>
          {/* 换源入口占位（P2） */}
          <Chip icon={<SwapHoriz />} label="换源" size="small" variant="outlined" clickable={false} />
        </Toolbar>
      </AppBar>

      {/* 底栏 */}
      <Box
        sx={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          bgcolor: 'background.paper',
          borderTop: '1px solid',
          borderColor: 'divider',
          px: 2,
          pt: 1,
          pb: 'calc(12px + env(safe-area-inset-bottom))',
          zIndex: (theme) => theme.zIndex.appBar,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ minWidth: 42, textAlign: 'center' }}>
            {chapterIndex + 1}/{Math.max(totalChapters, chapterIndex + 1)}
          </Typography>
          <Slider
            size="small"
            min={0}
            max={100}
            step={1}
            value={Math.round(percent)}
            onChange={(_, v) => onSeekPercent(typeof v === 'number' ? v : percent)}
            sx={{ flex: 1, mx: 1 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ minWidth: 36, textAlign: 'center' }}>
            {Math.round(percent)}%
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mt: 0.5 }}>
          <IconButton onClick={onOpenToc}>
            <ListIcon />
          </IconButton>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button size="small" startIcon={<KeyboardArrowLeft />} onClick={onPrevChapter} sx={{ minWidth: 96 }}>
              上一章
            </Button>
            <Button size="small" endIcon={<KeyboardArrowRight />} onClick={onNextChapter} sx={{ minWidth: 96 }}>
              下一章
            </Button>
          </Box>
          <IconButton onClick={onOpenSettings}>
            <Settings />
          </IconButton>
        </Box>
      </Box>
    </>
  );
}
