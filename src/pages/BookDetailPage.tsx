// ============ 详情页：getBookInfo + getChapterList → 封面/简介/目录预览 + 加书架/开始阅读/缓存全部 ============
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AppBar,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { ArrowBack, BookOutlined, Download, EditNote, Login } from '@mui/icons-material';
import { useBookshelfStore } from '@/store';
import { getBookInfo } from '@/source/detail';
import { getChapterList } from '@/source/toc';
import { getContent } from '@/source/content';
import { saveContent } from '@/db/dao';
import { splitBookKey, toAppError, type BookInfo, type Chapter } from '@/types';
import { ROUTES } from '@/router';
import EmptyState from '@/components/EmptyState';
import ErrorState from '@/components/ErrorState';

/** 分页渲染目录，避免长目录一次渲染卡顿 */
function chunkChapters(all: Chapter[], size: number): Chapter[][] {
  const out: Chapter[][] = [];
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size));
  return out;
}

export default function BookDetailPage() {
  const navigate = useNavigate();
  const bookKey = (useParams() as { bookKey: string }).bookKey;
  const shelfBooks = useBookshelfStore((s) => s.books);
  const addToShelf = useBookshelfStore((s) => s.addToShelf);
  const setCurrentBook = useBookshelfStore((s) => s.setCurrentBook);
  const setChapters = useBookshelfStore((s) => s.setChapters);

  const [info, setInfo] = useState<BookInfo | null>(null);
  const [chapters, setChaptersLocal] = useState<Chapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [caching, setCaching] = useState(false);
  const [cacheDone, setCacheDone] = useState(0);

  const { sourceUrl } = splitBookKey(bookKey);
  const isLocal = sourceUrl === 'local://file';
  const inShelf = shelfBooks.some((b) => b.bookKey === bookKey);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      // 本地书不发起网络请求：从书架状态取 info；目录已在导入时写入 chapters 表
      let loadedInfo: BookInfo | null = null;
      let loadedChapters: Chapter[] = [];
      if (isLocal) {
        const item = shelfBooks.find((b) => b.bookKey === bookKey);
        if (!item) throw new Error('本地书未找到，可能已被删除');
        loadedInfo = { ...item.info };
      } else {
        loadedInfo = await getBookInfo({ bookUrl: splitBookKey(bookKey).bookUrl, sourceUrl });
      }
      // 加书架后 chapters 由 bookshelfStore.setChapters 共享；未加书架时直接拉取
      const existing = useBookshelfStore.getState().chapters;
      if (existing.length > 0 && useBookshelfStore.getState().currentBook?.bookKey === bookKey) {
        loadedChapters = existing;
      } else if (!isLocal) {
        loadedChapters = await getChapterList(loadedInfo);
      }
      setInfo(loadedInfo);
      setChaptersLocal(loadedChapters);
      setCurrentBook(loadedInfo);
      setChapters(loadedChapters);
      setPage(0);
    } catch (e) {
      setError(toAppError(e, 'parse').message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddToShelf = async (): Promise<void> => {
    if (!info) return;
    const ok = await addToShelf(info, chapters);
    if (!ok) setError('加入书架失败（存储不可用）');
  };

  const handleRead = (): void => {
    if (info) setCurrentBook(info);
    setChapters(chapters);
    navigate(ROUTES.read(bookKey));
  };

  /** 缓存全部章节正文（大书耗时；逐章写入 Dexie cache 表） */
  const handleCacheAll = async (): Promise<void> => {
    if (!info || chapters.length === 0) return;
    setCaching(true);
    setCacheDone(0);
    try {
      for (let i = 0; i < chapters.length; i++) {
        try {
          const text = await getContent(info, chapters[i].url);
          if (text) {
            await saveContent({
              cacheKey: `${bookKey}::${i}`,
              bookKey,
              chapterIndex: i,
              title: chapters[i].title,
              content: text,
              cachedAt: new Date().toISOString(),
            });
          }
        } catch {
          // 单章失败跳过，不中断整体
        }
        setCacheDone(i + 1);
      }
    } finally {
      setCaching(false);
    }
  };

  const pages = chunkChapters(chapters, 100);
  const pageItems = pages[Math.min(page, pages.length - 1)] ?? [];

  return (
    <Box>
      <AppBar
        position="sticky"
        sx={{ bgcolor: 'background.paper', color: 'text.primary', pt: 'env(safe-area-inset-top)' }}
      >
        <Toolbar>
          <IconButton edge="start" onClick={() => navigate(-1)}>
            <ArrowBack />
          </IconButton>
          <Typography variant="subtitle1" noWrap sx={{ flex: 1, ml: 1 }}>
            {info?.name ?? '书籍详情'}
          </Typography>
        </Toolbar>
      </AppBar>

      {loading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      )}
      {!loading && error && <ErrorState message={error} onRetry={() => void load()} />}
      {!loading && !error && info && (
        <Box sx={{ p: 2 }}>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <Box
              sx={{
                width: 96,
                height: 134,
                borderRadius: 1.5,
                flexShrink: 0,
                background: 'linear-gradient(135deg, #5b7fa6 0%, #37506e 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
              }}
            >
              {info.coverUrl ? (
                <Box
                  component="img"
                  src={info.coverUrl}
                  alt=""
                  sx={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 1.5 }}
                />
              ) : (
                <BookOutlined sx={{ fontSize: 40 }} />
              )}
            </Box>
            <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography variant="h6" fontWeight={700}>{info.name}</Typography>
              <Typography variant="body2" color="text.secondary">作者：{info.author || '未知'}</Typography>
              {info.kind && <Chip label={info.kind} size="small" sx={{ alignSelf: 'flex-start' }} />}
              <Typography variant="body2" color="text.secondary">
                最新：{info.latestChapter || '暂无'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                来源：{isLocal ? '本地文件' : info.sourceUrl}
              </Typography>
            </Box>
          </Box>

          {info.intro && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2, whiteSpace: 'pre-line' }}>
              {info.intro}
            </Typography>
          )}

          <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
            <Button variant="contained" startIcon={<Login />} onClick={handleRead}>
              {inShelf ? '继续阅读' : '开始阅读'}
            </Button>
            {!inShelf && (
              <Button variant="outlined" startIcon={<EditNote />} onClick={() => void handleAddToShelf()}>
                加入书架
              </Button>
            )}
            {!isLocal && chapters.length > 0 && (
              <Tooltip title="逐章抓取全部正文到本地缓存">
                <Button
                  variant="text"
                  startIcon={<Download />}
                  disabled={caching}
                  onClick={() => void handleCacheAll()}
                >
                  {caching ? `缓存中 ${cacheDone}/${chapters.length}` : '缓存全部'}
                </Button>
              </Tooltip>
            )}
          </Box>
          {caching && (
            <LinearProgress
              variant="determinate"
              value={chapters.length ? (cacheDone / chapters.length) * 100 : 0}
              sx={{ mt: 1, borderRadius: 1 }}
            />
          )}

          <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
            目录（{chapters.length} 章）
          </Typography>
          {chapters.length === 0 ? (
            <Typography variant="body2" color="text.secondary">暂无目录</Typography>
          ) : (
            <>
              {pages.length > 1 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 1, maxHeight: 88, overflow: 'auto' }}>
                  {pages.map((_, i) => (
                    <Chip
                      key={i}
                      label={`${i * 100 + 1}-${Math.min((i + 1) * 100, chapters.length)}`}
                      size="small"
                      color={i === page ? 'primary' : 'default'}
                      onClick={() => setPage(i)}
                    />
                  ))}
                </Box>
              )}
              <List dense disablePadding sx={{ maxHeight: 420, overflow: 'auto' }}>
                {pageItems.map((ch) => (
                  <ListItemButton
                    key={ch.index}
                    onClick={() => {
                      setCurrentBook(info);
                      setChapters(chapters);
                      navigate(ROUTES.read(bookKey));
                    }}
                  >
                    <ListItemText
                      primary={ch.title}
                      primaryTypographyProps={{ noWrap: true, variant: 'body2' }}
                    />
                  </ListItemButton>
                ))}
              </List>
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
