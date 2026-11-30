// ============ 阅读器主页面：三模式排版 + 菜单/设置/目录 + 亮度遮罩 + 进度记忆 ============
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import { useBookshelfStore, useReaderStore, useSettingsStore } from '@/store';
import { READ_PALETTES } from '@/types';
import { useBookKeyParam } from '@/router';
import { PagedPager, ScrollPager, type PagerHandle } from './paginate';
import ReaderMenu from './ReaderMenu';
import ReaderSettings from './ReaderSettings';
import TocDrawer from './TocDrawer';

/** 待恢复的位置：openChapter 完成后由渲染效应消费一次 */
interface PendingRestore {
  chapterIndex: number;
  /** scroll = px；分页 = 0..1 章内比例 */
  pos: number;
}

export default function ReaderPage() {
  const navigate = useNavigate();
  const bookKey = useBookKeyParam();

  // ---- store ----
  const read = useSettingsStore((s) => s.read);
  const content = useReaderStore((s) => s.content);
  const loading = useReaderStore((s) => s.loading);
  const error = useReaderStore((s) => s.error);
  const chapterIndex = useReaderStore((s) => s.chapterIndex);
  const totalChapters = useReaderStore((s) => s.totalChapters);
  const menuVisible = useReaderStore((s) => s.menuVisible);
  const settingsVisible = useReaderStore((s) => s.settingsVisible);
  const tocVisible = useReaderStore((s) => s.tocVisible);
  const openChapter = useReaderStore((s) => s.openChapter);
  const nextChapter = useReaderStore((s) => s.nextChapter);
  const prevChapter = useReaderStore((s) => s.prevChapter);
  const setMenuVisible = useReaderStore((s) => s.setMenuVisible);
  const setSettingsVisible = useReaderStore((s) => s.setSettingsVisible);
  const setTocVisible = useReaderStore((s) => s.setTocVisible);
  const resetReader = useReaderStore((s) => s.resetReader);

  const books = useBookshelfStore((s) => s.books);
  const chapters = useBookshelfStore((s) => s.chapters);

  // ---- 本地状态 ----
  const pagerRef = useRef<PagerHandle>(null);
  const pendingRestoreRef = useRef<PendingRestore | null>(null);
  const [initialPos, setInitialPos] = useState(0);
  /** 章内百分比 0..100（菜单全书进度 = (chapterIndex + 章内) / total） */
  const [chapPct, setChapPct] = useState(0);
  /** 菜单自动隐藏计时基准（任何交互 bump 一下重新计时） */
  const [menuTick, setMenuTick] = useState(0);

  const shelfItem = books.find((b) => b.bookKey === bookKey);
  const chapterList = chapters.length > 0 ? chapters : [];
  const total = Math.max(totalChapters, chapterList.length);
  const palette = READ_PALETTES[read.palette] ?? READ_PALETTES[0];
  const dim = Math.max(0, Math.min(1, 1 - read.brightness));
  const isScroll = read.pageMode === 'scroll';

  const typography: CSSProperties = {
    fontSize: read.fontSize,
    lineHeight: read.lineHeight,
    fontFamily: read.fontFamily === 'system' ? undefined : read.fontFamily,
    color: palette.text,
  };

  /** 兜底保存进度（退页/切章前调用；节流上报可能遗漏最后位置） */
  const finalSave = useCallback((): void => {
    const pager = pagerRef.current;
    const pos = pager ? pager.currentPos() : 0;
    const rs = useReaderStore.getState();
    const bs = useBookshelfStore.getState();
    const chs = bs.chapters;
    const t = Math.max(rs.totalChapters, chs.length, rs.chapterIndex + 1);
    void bs.saveProgress(bookKey, {
      chapterIndex: rs.chapterIndex,
      chapterTitle: chs[rs.chapterIndex]?.title ?? '',
      pos,
      percent: (rs.chapterIndex / t) * 100,
      updatedAt: new Date().toISOString(),
      status: rs.chapterIndex + 1 >= t ? 'finished' : 'reading',
    });
  }, [bookKey]);

  // ---- 初始化：打开上次阅读章节，恢复位置；退页时兜底保存 + resetReader ----
  useEffect(() => {
    const init = async (): Promise<void> => {
      const bs = useBookshelfStore.getState();
      // 深链接直进 /read/:bookKey 时 MainLayout 不挂载，兜底 hydrate 一次
      if (bs.books.length === 0) await bs.hydrate();
      const shelf = useBookshelfStore.getState();
      const item = shelf.books.find((b) => b.bookKey === bookKey);
      if (item) {
        // readerStore 的 nextChapter/prevChapter/onScroll 依赖 currentBook.bookKey
        shelf.setCurrentBook(item.info);
      }
      const prog = item?.progress ?? null;
      pendingRestoreRef.current = prog
        ? { chapterIndex: prog.chapterIndex, pos: prog.pos }
        : { chapterIndex: 0, pos: 0 };
      await useReaderStore.getState().openChapter(bookKey, pendingRestoreRef.current.chapterIndex);
    };
    void init();
    return () => {
      finalSave();
      useReaderStore.getState().resetReader();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey]);

  // ---- 内容就绪后消费待恢复位置（仅一次） ----
  useEffect(() => {
    if (loading || !content) return;
    const pend = pendingRestoreRef.current;
    if (pend && pend.chapterIndex === chapterIndex) {
      setInitialPos(isScroll ? Math.max(0, pend.pos) : Math.max(0, Math.min(1, pend.pos)));
      pendingRestoreRef.current = null;
    } else {
      setInitialPos(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, loading, chapterIndex]);

  // ---- 菜单 6s 无操作自动隐藏（任何交互 bump menuTick 重置） ----
  useEffect(() => {
    if (!menuVisible) return;
    const timer = setTimeout(() => {
      setMenuVisible(false);
      setSettingsVisible(false);
    }, read.menuTimeoutMs);
    return () => clearTimeout(timer);
  }, [menuVisible, menuTick, read.menuTimeoutMs, setMenuVisible, setSettingsVisible]);

  const bumpMenu = useCallback((): void => {
    setMenuTick(Date.now());
  }, []);

  // ---- 翻页/滚动位置上报（store 内部节流 saveProgress） ----
  const handlePosition = useCallback(
    (pos: number, pct: number): void => {
      setChapPct(pct);
      useReaderStore.getState().onScroll(pos);
    },
    [],
  );

  // ---- 中央呼出/收起菜单 ----
  const toggleMenu = useCallback((): void => {
    const rs = useReaderStore.getState();
    if (rs.settingsVisible) {
      rs.setSettingsVisible(false);
      return;
    }
    rs.setMenuVisible(!rs.menuVisible);
    if (!rs.menuVisible) setMenuTick(Date.now());
  }, [setMenuVisible, setSettingsVisible]);

  // ---- 分区翻页：到章边界自动切章 ----
  const gotoPrevPage = useCallback((): void => {
    if (!pagerRef.current?.prevPage()) void prevChapter();
  }, [prevChapter]);

  const gotoNextPage = useCallback((): void => {
    if (!pagerRef.current?.nextPage()) void nextChapter();
  }, [nextChapter]);

  // ---- 菜单滑块跳转（全书百分比 → 目标章 + 章内比例） ----
  const seekBookPercent = useCallback(
    (pct: number): void => {
      const t = Math.max(1, total);
      const targetChapter = Math.min(t - 1, Math.floor((pct / 100) * t));
      const frac = (pct / 100) * t - targetChapter;
      finalSave();
      if (targetChapter === chapterIndex) {
        pagerRef.current?.seekPos(isScroll ? frac : frac);
      } else {
        pendingRestoreRef.current = { chapterIndex: targetChapter, pos: isScroll ? 0 : frac };
        void openChapter(bookKey, targetChapter);
      }
    },
    [bookKey, chapterIndex, finalSave, isScroll, openChapter, total],
  );

  // ---- 目录跳章 ----
  const jumpToChapter = useCallback(
    (index: number): void => {
      finalSave();
      pendingRestoreRef.current = { chapterIndex: index, pos: 0 };
      void openChapter(bookKey, index);
    },
    [bookKey, finalSave, openChapter],
  );

  const retry = useCallback((): void => {
    void openChapter(bookKey, chapterIndex).catch(() => {});
  }, [bookKey, chapterIndex, openChapter]);

  // ---- 渲染 ----
  if (!shelfItem && !content && !loading && books.length > 0) {
    // bookKey 不在书架且无内容：疑似直接访问无效链接
    return (
      <Box sx={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, bgcolor: 'background.default' }}>
        <Typography variant="body1">书籍不存在或已从书架移除</Typography>
        <Button variant="contained" onClick={() => navigate(-1)}>返回</Button>
      </Box>
    );
  }

  const pagerProps = {
    content,
    typography,
    onPosition: handlePosition,
    initialPos,
    onCenterTap: toggleMenu,
  };

  return (
    <Box
      sx={{
        position: 'fixed',
        inset: 0,
        bgcolor: palette.bg,
        transition: 'background-color 0.2s',
        // 桌面宽屏阅读区同样 max-width 居中
        '& > .reader-viewport': { maxWidth: 760, mx: 'auto', width: '100%' },
      }}
    >
      <Box className="reader-viewport" sx={{ position: 'relative', height: '100%' }}>
        {/* 正文引擎：scroll 与 slide/click 两种布局 */}
        {!loading && !error && content && (
          <>
            {/* pageMode 变化时卸载重建，保证 measure/reset 正确 */}
            {isScroll ? (
              <ScrollPager key={`scroll-${chapterIndex}`} ref={pagerRef} {...pagerProps} />
            ) : (
              <PagedPager
                key={`paged-${chapterIndex}-${read.pageMode}`}
                ref={pagerRef}
                chapterIndex={chapterIndex}
                pagePadding={16}
                clickMode={read.pageMode === 'click'}
                onBoundary={(dir) => {
                  if (dir === 'next') void nextChapter();
                  else void prevChapter();
                }}
                {...pagerProps}
              />
            )}
          </>
        )}

        {/* 加载中 */}
        {loading && (
          <Box sx={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CircularProgress size={32} sx={{ color: palette.text }} />
          </Box>
        )}

        {/* 出错 */}
        {!loading && error && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              px: 4,
              textAlign: 'center',
            }}
          >
            <Typography sx={{ color: palette.text }}>加载失败</Typography>
            <Typography variant="body2" sx={{ color: palette.text, opacity: 0.7, wordBreak: 'break-all' }}>
              {error}
            </Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button variant="contained" onClick={retry}>重试</Button>
              <Button variant="outlined" onClick={() => navigate(-1)} sx={{ color: palette.text }}>
                返回
              </Button>
            </Box>
          </Box>
        )}

        {/* 空内容（如全书未缓存且目录缺失） */}
        {!loading && !error && !content && (
          <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
            <Typography sx={{ color: palette.text }}>本章暂无内容</Typography>
            <Button variant="contained" onClick={retry}>重新加载</Button>
          </Box>
        )}

        {/* 亮度遮罩（不拦截点击） */}
        {dim > 0 && (
          <Box
            sx={{
              position: 'fixed',
              inset: 0,
              bgcolor: '#000',
              opacity: dim * 0.7,
              pointerEvents: 'none',
              zIndex: (theme) => theme.zIndex.appBar + 20,
            }}
          />
        )}

        {/* 菜单层 */}
        {menuVisible && (
          <Box sx={{ position: 'fixed', inset: 0, zIndex: (theme) => theme.zIndex.appBar + 10 }}>
            <ReaderMenu
              bookName={shelfItem?.info.name ?? '阅读'}
              chapterTitle={chapterList[chapterIndex]?.title ?? ''}
              chapterIndex={chapterIndex}
              totalChapters={total}
              percent={total > 0 ? ((chapterIndex + chapPct / 100) / total) * 100 : 0}
              proxyName={useReaderStore.getState().currentProxyName}
              onClose={() => {
                finalSave();
                navigate(-1);
              }}
              onOpenToc={() => {
                bumpMenu();
                setTocVisible(true);
              }}
              onOpenSettings={() => {
                bumpMenu();
                setSettingsVisible(!settingsVisible);
              }}
              onSeekPercent={seekBookPercent}
              onPrevChapter={() => {
                finalSave();
                void prevChapter();
              }}
              onNextChapter={() => {
                finalSave();
                void nextChapter();
              }}
            />
          </Box>
        )}

        {/* 设置面板（挂在菜单层之上） */}
        <ReaderSettings open={settingsVisible} />

        {/* 目录抽屉 */}
        <TocDrawer
          open={tocVisible}
          onClose={() => setTocVisible(false)}
          chapterIndex={chapterIndex}
          onJump={jumpToChapter}
        />
      </Box>
    </Box>
  );
}
