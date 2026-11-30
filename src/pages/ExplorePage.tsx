// ============ 发现页：启用探索的源分类列表 → 点分类加载 exploreBooks 结果 ============
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Box,
  Chip,
  CircularProgress,
  IconButton,
  List,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { ManageSearch, Refresh } from '@mui/icons-material';
import { useSourceStore } from '@/store';
import { parseExploreUrl, exploreBooks } from '@/source/search';
import { toAppError } from '@/types';
import { ROUTES } from '@/router';
import EmptyState from '@/components/EmptyState';
import ErrorState from '@/components/ErrorState';
import { BookListCard, type BookCardData } from '@/components/BookCard';

interface Kind {
  name: string;
  url: string;
  sourceUrl: string;
  sourceName: string;
}

export default function ExplorePage() {
  const navigate = useNavigate();
  const sources = useSourceStore((s) => s.sources);

  const [kinds, setKinds] = useState<Kind[]>([]);
  const [activeKind, setActiveKind] = useState<Kind | null>(null);
  const [books, setBooks] = useState<BookCardData[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exploreSources = sources.filter((s) => s.enabled && s.enabledExplore);

  // 所有探索源的分类展开
  useEffect(() => {
    const list: Kind[] = [];
    for (const s of exploreSources) {
      for (const k of parseExploreUrl(s)) {
        list.push({ name: k.name, url: k.url, sourceUrl: s.bookSourceUrl, sourceName: s.bookSourceName });
      }
    }
    setKinds(list);
    // 源变化后清空当前选择
    setActiveKind(null);
    setBooks([]);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources]);

  const loadKind = useCallback(async (kind: Kind): Promise<void> => {
    setActiveKind(kind);
    setLoading(true);
    setError(null);
    setBooks([]);
    try {
      const source = exploreSources.find((s) => s.bookSourceUrl === kind.sourceUrl);
      if (!source) throw new Error('书源已被禁用或删除');
      const list = await exploreBooks(source, kind.url);
      setBooks(
        list.map((b) => ({
          bookKey: b.bookKey,
          name: b.name,
          author: b.author,
          coverUrl: b.coverUrl || undefined,
          subtitle: `${b.kind || '未知'} · ${b.latestChapter || ''}`,
          onClick: () => navigate(ROUTES.detail(b.bookKey)),
        })),
      );
    } catch (e) {
      setError(toAppError(e, 'parse').message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, navigate]);

  return (
    <Box>
      <AppBar
        position="sticky"
        sx={{ bgcolor: 'background.paper', color: 'text.primary', pt: 'env(safe-area-inset-top)' }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
            发现
          </Typography>
          <Tooltip title="重新加载分类">
            <IconButton onClick={() => activeKind && void loadKind(activeKind)}>
              <Refresh />
            </IconButton>
          </Tooltip>
          <Tooltip title="书源管理">
            <IconButton onClick={() => navigate(ROUTES.sources)}>
              <ManageSearch />
            </IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>

      {exploreSources.length === 0 ? (
        <EmptyState
          title="还没有可探索的书源"
          description="发现功能需要书源开启「支持探索」。去书源管理页导入并启用书源。"
          actions={[
            { label: '去导入书源', onClick: () => navigate(ROUTES.sources), variant: 'contained' },
            { label: '去搜索', onClick: () => navigate(ROUTES.search) },
          ]}
        />
      ) : (
        <>
          <Box sx={{ px: 2, pt: 1, pb: 0.5, display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {kinds.map((k) => (
              <Chip
                key={`${k.sourceUrl}::${k.url}`}
                label={`${k.name} · ${k.sourceName}`}
                size="small"
                color={activeKind === k ? 'primary' : 'default'}
                onClick={() => void loadKind(k)}
              />
            ))}
          </Box>

          {loading && (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={28} />
            </Box>
          )}
          {!loading && error && <ErrorState message={error} onRetry={() => activeKind && void loadKind(activeKind)} />}
          {!loading && !error && books.length === 0 && (
            <EmptyState title="选择一个分类开始探索" description="点上方标签加载对应书源的推荐内容" />
          )}
          {!loading && books.length > 0 && (
            <List sx={{ px: 1.5, pt: 1 }} disablePadding>
              {books.map((b) => (
                <BookListCard key={b.bookKey} book={b} />
              ))}
            </List>
          )}
        </>
      )}
    </Box>
  );
}
