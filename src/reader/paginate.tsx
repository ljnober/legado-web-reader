// ============ 分页/滚动引擎：scroll 文档流整章 / slide+click CSS columns + scroll-snap ============
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { Box } from '@mui/material';

/** 滚动/翻页位置回调（节流 1s，与 readerStore.onScroll 对接） */
export type OnPosition = (pos: number, percent: number) => void;

/** 立即上报位置（切章/卸载时兜底用） */
export type FlushPosition = () => void;

/** 点按分区翻页的触达面积占比（与架构文档 §3.8 一致） */
export const TAP_ZONES = { left: 0.3, center: 0.4, right: 0.3 } as const;

export type TapZone = 'left' | 'center' | 'right';

/** 把点击坐标换算为左/中/右分区 */
export function tapZoneOf(clientX: number, width: number): TapZone {
  const ratio = clientX / Math.max(1, width);
  if (ratio < TAP_ZONES.left) return 'left';
  if (ratio > 1 - TAP_ZONES.right) return 'right';
  return 'center';
}

function throttle1s(fn: (...args: number[]) => void): (...args: number[]) => void {
  let last = 0;
  let pending: number[] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = (): void => {
    last = Date.now();
    if (pending) {
      fn(...pending);
      pending = null;
    }
  };
  return (...args: number[]) => {
    const now = Date.now();
    const rest = 1000 - (now - last);
    if (rest <= 0) {
      run();
    } else {
      pending = args;
      if (!timer) timer = setTimeout(() => { timer = null; run(); }, rest);
    }
  };
}

// ================= scroll 模式：整章文档流，容器 = 视口 =================

export interface ScrollPagerProps {
  content: string;
  typography: CSSProperties;
  onPosition: OnPosition;
  /** 挂载/内容就绪后恢复到的像素位置 */
  initialPos?: number;
  /** 点击中央区域回调（呼出/收起菜单） */
  onCenterTap?: () => void;
  children?: ReactNode;
}

export interface PagerHandle {
  flush: FlushPosition;
  /** 供进度滑块跳转：ratio 0..1（滚动=可滚动比例；分页=页内归一化） */
  seekPos: (ratio: number) => void;
  /** 翻到上一/下一逻辑页（滚动模式=整屏滚动）；返回 false 表示已到章边界（应切章） */
  prevPage: () => boolean;
  nextPage: () => boolean;
  /** 当前 pos（滚动 = px；分页 = 0..1） */
  currentPos: () => number;
}

export const ScrollPager = forwardRef<PagerHandle, ScrollPagerProps>(function ScrollPager(
  { content, typography, onPosition, initialPos = 0, onCenterTap, children },
  ref,
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pendingPosRef = useRef(0);

  const throttled = useRef(throttle1s((pos: number, pct: number) => onPosition(pos, pct)));
  useEffect(() => {
    throttled.current = throttle1s((pos: number, pct: number) => onPosition(pos, pct));
  }, [onPosition]);

  const report = (): void => {
    const el = boxRef.current;
    if (!el) return;
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    const pos = el.scrollTop;
    pendingPosRef.current = pos;
    throttled.current(pos, Math.min(100, (pos / max) * 100));
  };

  const pageBy = (dir: 1 | -1): boolean => {
    const el = boxRef.current;
    if (!el) return false;
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    const target = el.scrollTop + dir * el.clientHeight * 0.9;
    if (dir === 1 && el.scrollTop >= max - 2) return false;
    if (dir === -1 && el.scrollTop <= 2) return false;
    el.scrollTo({ top: Math.max(0, Math.min(max, target)), behavior: 'smooth' });
    return true;
  };

  useImperativeHandle(ref, () => ({
    flush: () => {
      const el = boxRef.current;
      if (!el) return;
      const max = Math.max(1, el.scrollHeight - el.clientHeight);
      onPosition(el.scrollTop, Math.min(100, (el.scrollTop / max) * 100));
    },
    seekPos: (ratio: number) => {
      const el = boxRef.current;
      if (!el) return;
      const max = Math.max(1, el.scrollHeight - el.clientHeight);
      el.scrollTop = Math.max(0, Math.min(max, ratio * max));
      report();
    },
    prevPage: () => pageBy(-1),
    nextPage: () => pageBy(1),
    currentPos: () => pendingPosRef.current,
  }));

  // 内容变化（含首挂载）：恢复/回零 initialPos 并上报初始位置
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.scrollTop = initialPos;
      pendingPosRef.current = initialPos;
      report();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  return (
    <Box
      ref={boxRef}
      className="reader-scroll-hidden"
      onClick={(e) => {
        const zone = tapZoneOf(e.clientX, window.innerWidth);
        if (zone === 'center' && onCenterTap) onCenterTap();
      }}
      sx={{
        position: 'absolute',
        inset: 0,
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        px: 2,
        py: 2,
      }}
    >
      <Box className="reader-content" style={typography}>
        {content}
      </Box>
      {children}
    </Box>
  );
});

// ================= slide / click 模式：CSS columns 横向分页 + scroll-snap =================

export interface PagedPagerProps {
  /** 章节索引：变化时回第一页（跨章恢复只发生在书重新打开时） */
  chapterIndex: number;
  content: string;
  typography: CSSProperties;
  /** 页面水平内边距（px），参与列宽计算 */
  pagePadding: number;
  /** 点击翻页（click 模式）：左右分区翻页、中央回调；slide 模式拖拽翻页 */
  clickMode: boolean;
  onPosition: OnPosition;
  /** 恢复到的页内比例 0..1（书重开时） */
  initialPos?: number;
  onCenterTap?: () => void;
  /** 到章边界（无法再翻页）时回调：'prev' | 'next'，由外层切章 */
  onBoundary?: (dir: 'prev' | 'next') => void;
}

export const PagedPager = forwardRef<PagerHandle, PagedPagerProps>(function PagedPager(
  { chapterIndex, content, typography, pagePadding, clickMode, onPosition, initialPos = 0, onCenterTap, onBoundary },
  ref,
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** 实测的页宽（= 容器 clientWidth），列宽按此设定，保证滚动步长与页宽一致 */
  const [pageWidth, setPageWidth] = useState(0);
  const pageCountRef = useRef(1);
  const pendingPosRef = useRef(0);
  const dragRef = useRef<{ startX: number; lastX: number; t0: number } | null>(null);

  const throttled = useRef(throttle1s((pos: number, pct: number) => onPosition(pos, pct)));
  useEffect(() => {
    throttled.current = throttle1s((pos: number, pct: number) => onPosition(pos, pct));
  }, [onPosition]);

  /** 章内容被切成的横向页数（列数）
   *  注意：CSS columns 下多列内容溢出在滚动容器（box）上，
   *  内层元素 scrollWidth 恒为单列宽，必须读 box.scrollWidth 才能拿到总列宽。 */
  const measure = (): number => {
    const box = boxRef.current;
    if (!box) return 1;
    const viewWidth = Math.max(1, box.clientWidth);
    const total = Math.max(viewWidth, box.scrollWidth);
    const cols = Math.max(1, Math.ceil(total / viewWidth));
    pageCountRef.current = cols;
    return cols;
  };

  const scrollToPage = (page: number, smooth = true): void => {
    const box = boxRef.current;
    if (!box) return;
    const step = box.clientWidth;
    const maxScroll = step * Math.max(0, pageCountRef.current - 1);
    const x = Math.max(0, Math.min(maxScroll, page * step));
    box.scrollTo({ left: x, behavior: smooth ? 'smooth' : 'auto' });
    pendingPosRef.current = pageCountRef.current > 1 ? x / maxScroll : 0;
    throttled.current(
      pendingPosRef.current,
      pageCountRef.current > 1 ? (page / pageCountRef.current) * 100 : 0,
    );
  };

  const currentPage = (): number => {
    const box = boxRef.current;
    if (!box) return 0;
    return Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
  };

  const pageBy = (dir: 1 | -1): boolean => {
    const box = boxRef.current;
    if (!box) return false;
    const cur = currentPage();
    const target = cur + dir;
    if (target < 0 || target > pageCountRef.current - 1) return false;
    scrollToPage(target);
    return true;
  };

  const reportFromScroll = (): void => {
    const box = boxRef.current;
    if (!box) return;
    const pages = Math.max(1, pageCountRef.current);
    const maxScroll = box.clientWidth * (pages - 1);
    const x = Math.min(maxScroll, box.scrollLeft);
    pendingPosRef.current = pages > 1 ? x / maxScroll : 0;
    throttled.current(pendingPosRef.current, (x / Math.max(1, maxScroll)) * 100);
  };

  useImperativeHandle(ref, () => ({
    flush: () => {
      const box = boxRef.current;
      if (!box) return;
      const pages = Math.max(1, pageCountRef.current);
      const maxScroll = box.clientWidth * (pages - 1);
      const x = Math.min(maxScroll, box.scrollLeft);
      onPosition(pages > 1 ? x / maxScroll : 0, (x / Math.max(1, maxScroll)) * 100);
    },
    seekPos: (ratio: number) => scrollToPage(Math.round(ratio * (pageCountRef.current - 1))),
    prevPage: () => pageBy(-1),
    nextPage: () => pageBy(1),
    currentPos: () => pendingPosRef.current,
  }));

  // 章节内容/模式变化：重测页数并恢复到 initialPos（0 = 第一页）
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const raf = requestAnimationFrame(() => {
      setPageWidth(box.clientWidth);
      measure();
      const step = box.clientWidth;
      const maxScroll = step * Math.max(0, pageCountRef.current - 1);
      box.scrollLeft = Math.max(0, Math.min(maxScroll, initialPos * maxScroll));
      pendingPosRef.current = pageCountRef.current > 1 ? initialPos : 0;
      reportFromScroll();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, chapterIndex, clickMode, pagePadding]);

  // 窗口尺寸变化：重测并回到当前页
  useEffect(() => {
    const onResize = (): void => {
      measure();
      scrollToPage(currentPage(), false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** click 模式点按分区；slide 模式拖拽（跟手由 scroll-snap 实现，位移超阈值翻页） */
  const handlePointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    dragRef.current = { startX: e.clientX, lastX: e.clientX, t0: Date.now() };
  };

  /** 分区翻页；到章边界（pageBy 返回 false）时通知外层切章 */
  const turn = (dir: 1 | -1): void => {
    if (!pageBy(dir)) onBoundary?.(dir === 1 ? 'next' : 'prev');
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    const zone = tapZoneOf(e.clientX, window.innerWidth);
    if (clickMode) {
      if (zone === 'left') turn(-1);
      else if (zone === 'right') turn(1);
      else if (onCenterTap) onCenterTap();
      return;
    }
    // slide 模式：短按（位移小）视作点按；无 pointerDown 记录时忽略
    if (!drag) return;
    const moved = Math.abs(e.clientX - drag.startX);
    const quick = Date.now() - drag.t0 < 300;
    if (moved < 40 && quick) {
      if (zone === 'left') turn(-1);
      else if (zone === 'right') turn(1);
      else if (onCenterTap) onCenterTap();
    }
  };

  return (
    <Box
      ref={boxRef}
      className="reader-scroll-hidden"
      onScroll={reportFromScroll}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      sx={{
        position: 'absolute',
        inset: 0,
        overflowX: 'auto',
        overflowY: 'hidden',
        display: 'flex',
        overscrollBehaviorX: 'contain',
        scrollSnapType: 'x mandatory',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-x',
        py: 2,
      }}
    >
      <Box
        ref={contentRef}
        className="reader-content"
        style={{
          ...typography,
          // 宽度 = 页宽（= 容器 clientWidth），CSS columns 按此宽度切列
          width: pageWidth ? `${pageWidth}px` : '100%',
          flexShrink: 0,
          // CSS columns：整章切成横向页。
          // 列宽取页宽、列间距为 0 → 滚动步长恰为 clientWidth，翻页不错位。
          columnWidth: pageWidth ? `${pageWidth}px` : '100vw',
          columnGap: '0px',
          height: '100%',
        }}
      >
        {content}
      </Box>
    </Box>
  );
});
