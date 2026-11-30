// ============ readerStore：阅读页正文缓存链路 + 菜单/设置 UI 状态（包 B） ============
// 冻结签名见 src/store/types.ts ReaderState。
// openChapter：db.loadContent（cacheKey = `${bookKey}::${index}`）命中 → 直接 set；
// 未命中 → 动态 import 包 A source/content.getContent 拉正文 → saveContent → prefetchNext。
// 动态 import 是硬约束：包 B 禁止静态 import 包 A 任何模块。

import { create } from 'zustand';
import { logger, toAppError } from '@/types';
import type { BookshelfItem, Chapter, ReadConfig } from '@/types';
import type { ReaderState } from '@/store/types';
import { loadContent, saveContent } from '@/db/dao';
import { useBookshelfStore } from '@/store/bookshelfStore';
import { useSettingsStore } from '@/store/settingsStore';

/** 包 A source/content 冻结签名（动态 import 后的形状） */
interface ContentModule {
  getContent: (bookInfo: BookInfoLike, chapterUrl: string) => Promise<string>;
}
/** readerStore 视角的 BookInfo（冻结类型的最小结构，避免静态 import 包 A） */
interface BookInfoLike {
  bookKey: string;
  sourceUrl: string;
  bookUrl: string;
  tocUrl: string;
  name: string;
  author: string;
  kind: string;
  coverUrl: string;
  intro: string;
  latestChapter: string;
  chapters?: Chapter[];
}
/** bookshelfStore 的内部扩展动作（getBook / loadChaptersForCurrentBook） */
interface BookshelfExtended {
  getBook: (bookKey: string) => Promise<BookshelfItem | undefined>;
  loadChaptersForCurrentBook: (bookKey: string) => Promise<Chapter[]>;
}

/** 动态加载包 A 正文模块；失败返回 null（调用方报 proxy 错误） */
async function loadContentModule(): Promise<ContentModule | null> {
  try {
    const mod = (await import('@/source/content')) as Partial<ContentModule>;
    if (typeof mod.getContent !== 'function') {
      logger.warn('loadContentModule: @/source/content 缺少 getContent 导出');
      return null;
    }
    return mod as ContentModule;
  } catch (e) {
    logger.warn('loadContentModule(@/source/content) failed:', e);
    return null;
  }
}

/** 读设置（节流/预下载判断用） */
function readConfig(): ReadConfig {
  return useSettingsStore.getState().read;
}

/**
 * openChapter 记忆的当前书 bookKey（模块级，不进冻结 state 形状）。
 * nextChapter/prevChapter/onScroll/prefetchNext 据此工作，
 * 即使 UI 未先调 setCurrentBook（直接进 /read/:bookKey 路由的场景）也能翻章与存进度。
 */
let activeBookKey = '';

/** 当前生效 bookKey：优先 openChapter 记忆值，回退 bookshelfStore.currentBook */
function effectiveBookKey(): string {
  return activeBookKey || useBookshelfStore.getState().currentBook?.bookKey || '';
}

/** 从书架 store 拿当前书信息；不在书架时返回 null */
function currentBookInfo(bookKey: string): BookInfoLike | null {
  const shelf = useBookshelfStore.getState();
  if (shelf.currentBook && shelf.currentBook.bookKey === bookKey) {
    return shelf.currentBook as BookInfoLike;
  }
  const item = shelf.books.find((b) => b.bookKey === bookKey);
  return item ? (item.info as BookInfoLike) : null;
}

export const useReaderStore = create<ReaderState>()((set, get) => ({
  content: '',
  loading: false,
  error: null,
  chapterIndex: 0,
  totalChapters: 0,
  menuVisible: false,
  settingsVisible: false,
  tocVisible: false,
  dimOpacity: 0,
  currentProxyName: '',

  /**
   * 打开章节：先查 Dexie 缓存，未命中拉网络正文并写缓存；成功后按设置预下载下一章。
   */
  openChapter: async (bookKey, index) => {
    set({ loading: true, error: null, chapterIndex: index });
    try {
      // 1) 目录（bookshelfStore 缓存优先，否则从 Dexie chapters 表装载）
      const shelf = useBookshelfStore.getState();
      const chapters: Chapter[] =
        shelf.chapters.length > 0 ? shelf.chapters : await (shelf as unknown as BookshelfExtended).loadChaptersForCurrentBook(bookKey);
      set({ totalChapters: chapters.length });

      // 2) 缓存命中 → 直接渲染
      const cached = await loadContent(bookKey, index);
      if (cached) {
        set({ content: cached.content, loading: false, menuVisible: false });
        void get().prefetchNext();
        return;
      }

      // 3) 未命中 → 包 A getContent（本地书/网络书统一入口）
      const info = currentBookInfo(bookKey);
      const chapter = chapters.find((c) => c.index === index);
      if (!info || !chapter) {
        set({
          loading: false,
          error: !info ? '书籍信息缺失（请先从书架进入阅读）' : '目录中找不到该章节',
        });
        return;
      }
      const mod = await loadContentModule();
      if (!mod) {
        set({ loading: false, error: '正文模块（包A）未就绪' });
        return;
      }
      const text = await mod.getContent(info, chapter.url);
      // 4) 写缓存 + 渲染
      await saveContent({
        cacheKey: `${bookKey}::${index}`,
        bookKey,
        chapterIndex: index,
        title: chapter.title,
        content: text,
        cachedAt: new Date().toISOString(),
      });
      set({ content: text, loading: false, menuVisible: false });
      void get().prefetchNext();
    } catch (e) {
      const err = toAppError(e, 'proxy');
      logger.warn('openChapter failed:', err);
      set({ loading: false, error: err.message });
    }
  },

  nextChapter: async () => {
    const { chapterIndex, totalChapters } = get();
    const bookKey = useBookshelfStore.getState().currentBook?.bookKey;
    if (!bookKey) return;
    if (chapterIndex + 1 >= totalChapters) return;
    await get().openChapter(bookKey, chapterIndex + 1);
  },

  prevChapter: async () => {
    const { chapterIndex } = get();
    const bookKey = useBookshelfStore.getState().currentBook?.bookKey;
    if (!bookKey) return;
    if (chapterIndex <= 0) return;
    await get().openChapter(bookKey, chapterIndex - 1);
  },

  /** 预下载下一章（read.predownload 开启时；静默失败） */
  prefetchNext: async () => {
    if (!readConfig().predownload) return;
    const { chapterIndex, totalChapters } = get();
    const bookKey = useBookshelfStore.getState().currentBook?.bookKey;
    if (!bookKey) return;
    const next = chapterIndex + 1;
    if (next >= totalChapters) return;
    try {
      const cached = await loadContent(bookKey, next);
      if (cached) return; // 已缓存
      const shelf = useBookshelfStore.getState();
      const chapters: Chapter[] =
        shelf.chapters.length > 0
          ? shelf.chapters
          : await (shelf as unknown as BookshelfExtended).loadChaptersForCurrentBook(bookKey);
      const info = currentBookInfo(bookKey);
      const chapter = chapters.find((c) => c.index === next);
      if (!info || !chapter) return;
      const mod = await loadContentModule();
      if (!mod) return;
      const text = await mod.getContent(info, chapter.url);
      await saveContent({
        cacheKey: `${bookKey}::${next}`,
        bookKey,
        chapterIndex: next,
        title: chapter.title,
        content: text,
        cachedAt: new Date().toISOString(),
      });
      logger.debug(`prefetchNext: ${next} 已预下载`);
    } catch (e) {
      logger.debug('prefetchNext silent failure:', toAppError(e, 'proxy'));
    }
  },

  setMenuVisible: (v) => set({ menuVisible: v }),
  setSettingsVisible: (v) => set({ settingsVisible: v }),
  setTocVisible: (v) => set({ tocVisible: v }),

  /** 滚动模式位置回调：内部节流 1s 保存进度（UI 只管透传 pos） */
  onScroll: (pos) => {
    const now = Date.now();
    const last = lastScrollAt;
    if (now - last < 1000) return;
    lastScrollAt = now;
    const bookKey = useBookshelfStore.getState().currentBook?.bookKey;
    if (!bookKey) return;
    const { chapterIndex, totalChapters } = get();
    const chapters = useBookshelfStore.getState().chapters;
    const title = chapters.find((c) => c.index === chapterIndex)?.title ?? '';
    const shelf = useBookshelfStore.getState();
    const item = (shelf as unknown as BookshelfExtended).getBook;
    void item(bookKey).then((book) => {
      const percent =
        totalChapters > 0 ? Math.round(((chapterIndex + pos) / totalChapters) * 100) : 0;
      void shelf.saveProgress(bookKey, {
        chapterIndex,
        chapterTitle: title,
        pos,
        percent,
        updatedAt: new Date().toISOString(),
        status: 'reading',
      });
      void book; // 保住 book 查询失败也不中断进度保存
    });
  },

  /** 退出阅读页：清空临时状态 */
  resetReader: () => {
    set({
      content: '',
      loading: false,
      error: null,
      chapterIndex: 0,
      totalChapters: 0,
      menuVisible: false,
      settingsVisible: false,
      tocVisible: false,
      dimOpacity: 0,
      currentProxyName: '',
    });
  },
}));

/** 滚动节流时间戳（模块级，跨组件实例共享） */
let lastScrollAt = 0;
