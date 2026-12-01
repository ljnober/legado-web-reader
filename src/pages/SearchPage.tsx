// ============ 搜索页：关键字 → searchStore.startSearch 多源并发 → 结果流式上屏 ============
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, LinearProgress, List, Typography } from '@mui/material';
import { countCorsAllowedSources } from '@/net/corsRank';
import { useSearchStore, useSourceStore } from '@/store';
import { ROUTES } from '@/router';
import EmptyState from '@/components/EmptyState';
import SearchBar from '@/components/SearchBar';
import BookCard from '@/components/BookCard';
import type { BookCardData } from '@/components/BookCard';

export default function SearchPage() {
  const navigate = useNavigate();
  const keyword = useSearchStore((s) => s.keyword);
  const results = useSearchStore((s) => s.results);
  const searching = useSearchStore((s) => s.searching);
  const done = useSearchStore((s) => s.done);
  const total = useSearchStore((s) => s.total);
  const startSearch = useSearchStore((s) => s.startSearch);
  const stopSearch = useSearchStore((s) => s.stopSearch);
  const clearResults = useSearchStore((s) => s.clearResults);
  const enabledCount = useSourceStore((s) => countCorsAllowedSources(s.sources));

  const [input, setInput] = useState(keyword);

  // 离开页面时中止搜索并清空（避免后台回调写已卸载页面）
  useEffect(() => {
    return () => {
      stopSearch();
      clearResults();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (): void => {
    const kw = input.trim();
    if (!kw) return;
    void startSearch(kw);
  };

  // 结果只读前 200 条：数千源同时上屏时 DOM 会拖垮主线程；进度变化不再重建卡片
  const visibleResults = useMemo(() => results.slice(0, 200), [results]);
  const cards: BookCardData[] = useMemo(
    () =>
      visibleResults.map((b) => ({
        bookKey: b.bookKey,
        name: b.name,
        author: b.author,
        coverUrl: b.coverUrl || undefined,
        subtitle: `${b.kind || '未知分类'} · 最新：${b.latestChapter || '无'}`,
        onClick: () => navigate(ROUTES.detail(b.bookKey)),
      })),
    [visibleResults, navigate],
  );

  return (
    <Box>
      <SearchBar value={input} onChange={setInput} onSubmit={submit} autoFocus />

      {total > 0 && (
        <Box sx={{ px: 2, py: 1 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
            <Typography variant="caption" color="text.secondary">
              已完成 {done}/{total} 个源
              {searching.length > 0
                ? `，正在搜索：${searching.slice(0, 5).join('、')}${searching.length > 5 ? ` 等 ${searching.length} 个源` : ''}`
                : ''}
            </Typography>
            {searching.length > 0 && (
              <Button size="small" onClick={stopSearch}>
                停止
              </Button>
            )}
          </Box>
          <LinearProgress
            variant="determinate"
            value={total === 0 ? 0 : (done / total) * 100}
            sx={{ borderRadius: 1 }}
          />
        </Box>
      )}

      {results.length === 0 && total === 0 && (
        <EmptyState
          title={keyword ? '没有结果' : '聚合搜索'}
          description={
            enabledCount === 0
              ? '还没有启用的书源，去书源管理页导入后即可搜索'
              : `将在 ${enabledCount} 个启用书源中并发搜索，输入关键字开始`
          }
          actions={
            enabledCount === 0
              ? [{ label: '去导入书源', onClick: () => navigate(ROUTES.sources), variant: 'contained' }]
              : undefined
          }
        />
      )}

      {results.length > 200 && (
        <Typography variant="caption" color="text.secondary" sx={{ px: 2 }}>
          共找到 {results.length} 条，仅显示前 200 条（可缩小关键字）
        </Typography>
      )}
      {cards.length > 0 && (
        <List sx={{ px: 1.5, pt: 1 }} disablePadding>
          {cards.map((c) => (
            <BookCard key={c.bookKey} book={c} />
          ))}
        </List>
      )}
    </Box>
  );
}
