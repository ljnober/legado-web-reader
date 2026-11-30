// ============ 书架页：网格/列表双视图 + 分组过滤 + 关键词过滤 + 编辑模式（多选删除/置顶/分组） ============
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Box,
  Chip,
  IconButton,
  List,
  Menu,
  MenuItem,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add,
  Delete,
  Done,
  Flag,
  GridOn,
  PushPin,
  Search,
  ViewList,
} from '@mui/icons-material';
import { useBookshelfStore } from '@/store';
import { ROUTES } from '@/router';
import type { BookshelfItem } from '@/types';
import EmptyState from '@/components/EmptyState';
import ConfirmDialog from '@/components/ConfirmDialog';
import { BookGridCard, BookListCard, type BookCardData } from '@/components/BookCard';

const DEFAULT_GROUP = '__default';

/** 进度文案（书架卡片） */
function progressTextOf(item: BookshelfItem): string | undefined {
  if (!item.progress) return undefined;
  const p = item.progress;
  const seg = p.chapterTitle ? `第 ${p.chapterIndex + 1} 章 ${p.chapterTitle}` : `第 ${p.chapterIndex + 1} 章`;
  return `${seg} · ${Math.round(p.percent)}%`;
}

export default function BookshelfPage() {
  const navigate = useNavigate();
  const books = useBookshelfStore((s) => s.books);
  const removeFromShelf = useBookshelfStore((s) => s.removeFromShelf);
  const togglePinned = useBookshelfStore((s) => s.togglePinned);
  const setGroup = useBookshelfStore((s) => s.setGroup);

  const [keyword, setKeyword] = useState('');
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [grid, setGrid] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupAnchor, setGroupAnchor] = useState<{ x: number; y: number; item: BookshelfItem } | null>(null);
  const [moveTarget, setMoveTarget] = useState<BookshelfItem | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [newGroup, setNewGroup] = useState('');

  const groups = useMemo(() => {
    const set = new Set<string>();
    books.forEach((b) => set.add(b.group || DEFAULT_GROUP));
    return Array.from(set).sort();
  }, [books]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    let list = books;
    if (kw) {
      list = list.filter(
        (b) => b.info.name.toLowerCase().includes(kw) || b.info.author.toLowerCase().includes(kw),
      );
    }
    if (groupFilter) list = list.filter((b) => (b.group || DEFAULT_GROUP) === groupFilter);
    // 置顶优先，其次按加入时间倒序
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.addedAt.localeCompare(a.addedAt);
    });
  }, [books, keyword, groupFilter]);

  const toggleSelect = (bookKey: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(bookKey)) next.delete(bookKey);
      else next.add(bookKey);
      return next;
    });
  };

  const openBook = (bookKey: string): void => {
    if (editMode) {
      toggleSelect(bookKey);
      return;
    }
    navigate(ROUTES.read(bookKey));
  };

  const cardData = (item: BookshelfItem): BookCardData => ({
    bookKey: item.bookKey,
    name: item.info.name,
    author: item.info.author,
    coverUrl: item.info.coverUrl || undefined,
    subtitle: grid ? undefined : `作者：${item.info.author || '未知'}`,
    progressText: progressTextOf(item),
    percent: item.progress ? item.progress.percent : null,
    group: item.group,
    selected: selected.has(item.bookKey),
    onClick: () => openBook(item.bookKey),
    onContextMenu: (e) => {
      e.preventDefault();
      setGroupAnchor({ x: e.clientX, y: e.clientY, item });
    },
  });

  const deleteSelected = async (): Promise<void> => {
    for (const key of selected) {
      await removeFromShelf(key);
    }
    setSelected(new Set());
    setEditMode(false);
  };

  return (
    <Box>
      <AppBar
        position="sticky"
        sx={{
          bgcolor: 'background.paper',
          color: 'text.primary',
          pt: 'env(safe-area-inset-top)',
        }}
      >
        <Toolbar sx={{ gap: 1 }}>
          {editMode ? (
            <>
              <Typography variant="subtitle1" sx={{ flex: 1 }}>
                已选 {selected.size} 本
              </Typography>
              <IconButton
                disabled={selected.size === 0}
                color="error"
                onClick={() => setConfirmOpen(true)}
              >
                <Delete />
              </IconButton>
              <IconButton
                onClick={() => {
                  setEditMode(false);
                  setSelected(new Set());
                }}
              >
                <Done />
              </IconButton>
            </>
          ) : (
            <>
              <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                <Search fontSize="small" sx={{ color: 'text.secondary' }} />
                <TextField
                  placeholder="搜索书架"
                  size="small"
                  variant="standard"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  sx={{ flex: 1 }}
                />
              </Box>
              <Tooltip title={grid ? '列表视图' : '网格视图'}>
                <IconButton onClick={() => setGrid((g) => !g)}>
                  {grid ? <ViewList /> : <GridOn />}
                </IconButton>
              </Tooltip>
              <Tooltip title="编辑（多选删除）">
                <IconButton onClick={() => setEditMode(true)}>
                  <Done />
                </IconButton>
              </Tooltip>
            </>
          )}
        </Toolbar>
        {groups.length > 1 && (
          <Box sx={{ px: 2, pb: 1, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Chip
              label="全部"
              size="small"
              color={groupFilter === null ? 'primary' : 'default'}
              onClick={() => setGroupFilter(null)}
            />
            {groups.map((g) => (
              <Chip
                key={g}
                label={g === DEFAULT_GROUP ? '未分组' : g}
                size="small"
                color={groupFilter === g ? 'primary' : 'default'}
                onClick={() => setGroupFilter(groupFilter === g ? null : g)}
              />
            ))}
          </Box>
        )}
      </AppBar>

      {filtered.length === 0 ? (
        <EmptyState
          title={books.length === 0 ? '书架还是空的' : '没有匹配的书籍'}
          description={
            books.length === 0
              ? '去「发现」探索网文，或在「搜索」里找书加入书架'
              : '换个关键词或分组试试'
          }
          actions={
            books.length === 0
              ? [
                  { label: '去搜索', onClick: () => navigate(ROUTES.search), variant: 'contained' },
                  { label: '去发现', onClick: () => navigate(ROUTES.explore) },
                ]
              : [{ label: '清除筛选', onClick: () => setKeyword('') }]
          }
        />
      ) : grid ? (
        <Box sx={{ p: 1.5, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 1.5 }}>
          {filtered.map((item) => (
            <BookGridCard key={item.bookKey} book={cardData(item)} />
          ))}
        </Box>
      ) : (
        <List sx={{ px: 1.5, pt: 1 }} disablePadding>
          {filtered.map((item) => (
            <BookListCard key={item.bookKey} book={cardData(item)} />
          ))}
        </List>
      )}

      {books.length > 0 && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 2 }}>
          <IconButton onClick={() => navigate(ROUTES.search)} color="primary">
            <Add />
          </IconButton>
        </Box>
      )}

      {/* 长按/右键菜单：置顶、移动分组 */}
      <Menu
        open={groupAnchor !== null}
        onClose={() => setGroupAnchor(null)}
        anchorReference="anchorPosition"
        anchorPosition={groupAnchor ? { top: groupAnchor.y, left: groupAnchor.x } : undefined}
      >
        <MenuItem
          onClick={() => {
            if (groupAnchor) void togglePinned(groupAnchor.item.bookKey);
            setGroupAnchor(null);
          }}
        >
          <PushPin fontSize="small" sx={{ mr: 1 }} />
          {groupAnchor?.item.pinned ? '取消置顶' : '置顶'}
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMoveTarget(groupAnchor?.item ?? null);
            setNewGroup(moveTarget?.group === DEFAULT_GROUP ? '' : (moveTarget?.group ?? ''));
            setGroupAnchor(null);
          }}
        >
          <Flag fontSize="small" sx={{ mr: 1 }} />
          移动到分组
        </MenuItem>
      </Menu>

      {/* 分组输入对话框 */}
      <Menu
        open={moveTarget !== null}
        onClose={() => setMoveTarget(null)}
        anchorReference="anchorPosition"
        anchorPosition={{ top: 120, left: 24 }}
        sx={{ '& .MuiPaper-root': { p: 2, minWidth: 260 } }}
      >
        <TextField
          size="small"
          label="分组名（留空 = 未分组）"
          value={newGroup}
          onChange={(e) => setNewGroup(e.target.value)}
          fullWidth
        />
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1, gap: 1 }}>
          <Chip
            label="确定"
            color="primary"
            onClick={() => {
              if (moveTarget) {
                const g = newGroup.trim() || DEFAULT_GROUP;
                void setGroup(moveTarget.bookKey, g);
              }
              setMoveTarget(null);
            }}
          />
        </Box>
      </Menu>

      <ConfirmDialog
        open={confirmOpen}
        title="删除书籍"
        content={`将从书架删除选中的 ${selected.size} 本书籍（正文缓存保留，可重新添加）。`}
        confirmText="删除"
        danger
        onConfirm={() => void deleteSelected()}
        onClose={() => setConfirmOpen(false)}
      />
    </Box>
  );
}
