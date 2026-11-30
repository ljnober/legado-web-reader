// ============ 目录抽屉（readerStore.tocVisible）：章节列表 + 跳章 ============
import { Drawer, IconButton, List, ListItemButton, ListItemText, Toolbar, Typography } from '@mui/material';
import { Close } from '@mui/icons-material';
import { useBookshelfStore } from '@/store';

export interface TocDrawerProps {
  open: boolean;
  onClose: () => void;
  /** 当前章索引（高亮） */
  chapterIndex: number;
  /** 跳转到指定章（ ReaderPage 内部处理恢复位置清零） */
  onJump: (index: number) => void;
}

export default function TocDrawer({ open, onClose, chapterIndex, onJump }: TocDrawerProps) {
  const chapters = useBookshelfStore((s) => s.chapters);

  return (
    <Drawer
      anchor="left"
      open={open}
      onClose={onClose}
      sx={{ '& .MuiDrawer-paper': { width: 300, maxWidth: '82vw' } }}
    >
      <Toolbar sx={{ gap: 1 }}>
        <IconButton edge="start" onClick={onClose}>
          <Close />
        </IconButton>
        <Typography variant="subtitle1">目录（{chapters.length} 章）</Typography>
      </Toolbar>
      <List dense disablePadding>
        {chapters.map((ch) => (
          <ListItemButton
            key={ch.index}
            selected={ch.index === chapterIndex}
            onClick={() => {
              onJump(ch.index);
              onClose();
            }}
          >
            <ListItemText
              primary={ch.title}
              primaryTypographyProps={{
                noWrap: true,
                variant: 'body2',
                color: ch.index === chapterIndex ? 'primary' : 'inherit',
                fontWeight: ch.index === chapterIndex ? 700 : 400,
              }}
            />
          </ListItemButton>
        ))}
        {chapters.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            暂无目录数据
          </Typography>
        )}
      </List>
    </Drawer>
  );
}
